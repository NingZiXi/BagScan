//! 手机连电脑的局域网中转：手机扫码打开电脑上的页面拍照上传，电脑上的 BagScan 取走照片去识别，
//! 电脑把待补拍列表、扫码焊接的状态推给手机。
//!
//! 和 BagScan 助手（helper/relay.go）、开发服务器（app/lan/relay.mjs）是同一套接口，见 docs/phone-protocol.md；
//! 三份实现都要过 app/lan/protocol-check.mjs。改接口时三边一起改。
use axum::{
    body::{Body, Bytes},
    extract::{ConnectInfo, DefaultBodyLimit, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::Response,
    Router,
};
use base64::Engine;
use flate2::{write::GzEncoder, Compression};
use serde::Serialize;
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::{
    collections::{BTreeMap, HashMap},
    io::Write,
    net::SocketAddr,
    sync::{
        atomic::{AtomicU16, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{net::TcpListener, sync::watch};

pub mod diag;
pub mod net;

/// 网页文件：收到不带开头斜杠的路径（如 assets/x.js），没有就返回 None
pub type Assets = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;
/// 自检结果（info 里的 diag）
pub type DiagFn = Arc<dyn Fn() -> Value + Send + Sync>;

const MAX_UPLOAD: usize = 40 << 20;
const MAX_INBOX: usize = 512 << 20;
const INBOX_TTL_MS: i64 = 24 * 3600 * 1000;
const MAX_WAIT_MS: i64 = 25_000;
const PC_ONLINE_MS: i64 = 10_000;

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// 手机反复轮询的 JSON：带内容哈希做 ETag，没变就回 304；大的用 gzip。写入时算一次
struct Blob {
    raw: Bytes,
    gz: Option<Bytes>,
    tag: String,
}

fn blob(raw: Vec<u8>) -> Arc<Blob> {
    let hash = Sha1::digest(&raw);
    let tag = format!("\"{}\"", &base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hash)[..16]);
    let gz = (raw.len() > 1024).then(|| {
        let mut e = GzEncoder::new(Vec::new(), Compression::new(1));
        let _ = e.write_all(&raw);
        Bytes::from(e.finish().unwrap_or_default())
    });
    Arc::new(Blob { raw: Bytes::from(raw), gz, tag })
}

struct Item {
    task: String,
    name: String,
    typ: String,
    buf: Bytes,
    time: i64,
}

#[derive(Serialize, Clone)]
struct Note {
    n: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    seq: Option<Value>,
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    tone: Option<Value>,
    time: i64,
}

struct Inner {
    inbox: BTreeMap<u64, Item>,
    seq: u64,
    tasks: Arc<Blob>,
    previews: Arc<Blob>,
    state: HashMap<String, Arc<Blob>>,
    notes: Vec<Note>,
    note_n: u64,
    pc_seen: i64,
    phone_seen: i64,
}

impl Inner {
    /// 丢掉过期的和超出总量的最旧几条
    fn prune(&mut self, now: i64) {
        self.inbox.retain(|_, it| now - it.time <= INBOX_TTL_MS);
        let mut total: usize = self.inbox.values().map(|it| it.buf.len()).sum();
        while total > MAX_INBOX {
            let Some((_, it)) = self.inbox.pop_first() else { break };
            total -= it.buf.len();
        }
    }
}

pub struct Relay {
    key: String,
    port: AtomicU16,
    inner: Mutex<Inner>,
    /// 共享内容（state / tasks / previews / notes / 新上传）每变一次加 1，叫醒在等的请求
    ver: watch::Sender<u64>,
    diag: Option<DiagFn>,
    assets: Option<Assets>,
}

impl Relay {
    pub fn new(diag: Option<DiagFn>, assets: Option<Assets>) -> Arc<Self> {
        let key = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(rand::random::<[u8; 9]>());
        let empty = blob(b"[]".to_vec());
        Arc::new(Relay {
            key,
            port: AtomicU16::new(0),
            inner: Mutex::new(Inner {
                inbox: BTreeMap::new(),
                seq: 0,
                tasks: empty,
                previews: blob(b"{}".to_vec()),
                state: HashMap::new(),
                notes: Vec::new(),
                note_n: 0,
                pc_seen: 0,
                phone_seen: 0,
            }),
            ver: watch::channel(0).0,
            diag,
            assets,
        })
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    fn bump(&self) {
        self.ver.send_modify(|v| *v += 1);
    }

    /// 反复检查 ready，没好就等到内容变化或超时（最多 25 秒）
    async fn wait_for(&self, wait: Option<&str>, mut ready: impl FnMut() -> bool) {
        let ms = wait.and_then(|v| v.parse::<i64>().ok()).unwrap_or(0).clamp(0, MAX_WAIT_MS) as u64;
        let deadline = Instant::now() + Duration::from_millis(ms);
        let mut rx = self.ver.subscribe();
        loop {
            if ready() {
                return;
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() || tokio::time::timeout(left, rx.changed()).await.is_err() {
                return;
            }
        }
    }
}

/// 先试 prefer 里的端口，都被占了就让系统挑一个；只监听 IPv4（手机走局域网 IPv4）。
/// Windows 上别的程序只占了 127.0.0.1:端口 时，0.0.0.0:端口 照样绑得上，但本机发往 127.0.0.1 的请求会被它接走，
/// 所以先确认 127.0.0.1 上这个端口也空着
pub async fn bind(prefer: &[u16]) -> std::io::Result<TcpListener> {
    for p in prefer {
        if std::net::TcpListener::bind(("127.0.0.1", *p)).is_err() {
            continue;
        }
        if let Ok(l) = TcpListener::bind(("0.0.0.0", *p)).await {
            return Ok(l);
        }
    }
    TcpListener::bind(("0.0.0.0", 0)).await
}

/// 在 listener 上提供中转 + 网页，一直运行
pub async fn serve(rl: Arc<Relay>, listener: TcpListener) -> std::io::Result<()> {
    rl.port.store(listener.local_addr()?.port(), Ordering::Relaxed);
    let app = Router::new().fallback(handle).with_state(rl).layer(DefaultBodyLimit::disable());
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await
}

fn json_res(code: StatusCode, body: &Value) -> Response {
    raw_res(code, Bytes::from(body.to_string()), "application/json; charset=utf-8")
}

fn raw_res(code: StatusCode, body: Bytes, typ: &str) -> Response {
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = code;
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_str(typ).unwrap_or(HeaderValue::from_static("application/octet-stream")));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}

fn err(code: StatusCode, msg: &str) -> Response {
    json_res(code, &json!({ "error": msg }))
}

fn send_blob(headers: &HeaderMap, b: &Blob) -> Response {
    let mut r = if headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(b.tag.as_str()) {
        let mut r = Response::new(Body::empty());
        *r.status_mut() = StatusCode::NOT_MODIFIED;
        r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
        r
    } else {
        let gzip = headers.get(header::ACCEPT_ENCODING).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains("gzip"));
        match (&b.gz, gzip) {
            (Some(gz), true) => {
                let mut r = raw_res(StatusCode::OK, gz.clone(), "application/json; charset=utf-8");
                r.headers_mut().insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
                r
            }
            _ => raw_res(StatusCode::OK, b.raw.clone(), "application/json; charset=utf-8"),
        }
    };
    let h = r.headers_mut();
    h.insert(header::ETAG, HeaderValue::from_str(&b.tag).unwrap());
    h.insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
    r
}

async fn read_body(req: Request, limit: usize) -> Result<Bytes, Response> {
    axum::body::to_bytes(req.into_body(), limit).await.map_err(|_| err(StatusCode::PAYLOAD_TOO_LARGE, "文件太大"))
}

fn parse_json(buf: &[u8]) -> Result<Value, Response> {
    serde_json::from_slice(buf).map_err(|_| err(StatusCode::BAD_REQUEST, "内容不是 JSON"))
}

async fn handle(State(rl): State<Arc<Relay>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, req: Request) -> Response {
    let path = req.uri().path().to_string();
    match path.strip_prefix("/api/lan/") {
        Some(route) => {
            let route = route.to_string();
            let mut r = lan(&rl, addr, &route, req).await.unwrap_or_else(|e| e);
            let h = r.headers_mut();
            // 其他来源的页面（嘉立创面板、桌面版窗口）也要能访问本机中转
            h.insert("Access-Control-Allow-Origin", HeaderValue::from_static("*"));
            h.insert("Access-Control-Allow-Methods", HeaderValue::from_static("GET, POST, PUT, OPTIONS"));
            h.insert("Access-Control-Allow-Headers", HeaderValue::from_static("Content-Type, If-None-Match"));
            h.insert("Access-Control-Allow-Private-Network", HeaderValue::from_static("true"));
            r
        }
        None => web(&rl, &path),
    }
}

async fn lan(rl: &Relay, addr: SocketAddr, route: &str, req: Request) -> Result<Response, Response> {
    if req.method() == Method::OPTIONS {
        let mut r = Response::new(Body::empty());
        *r.status_mut() = StatusCode::NO_CONTENT;
        return Ok(r);
    }
    let q: HashMap<String, String> = serde_urlencoded::from_str(req.uri().query().unwrap_or("")).unwrap_or_default();
    let num = |k: &str| q.get(k).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) as u64;
    let loopback = addr.ip().is_loopback() || matches!(addr.ip(), std::net::IpAddr::V6(v6) if v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()));
    let method = req.method().clone();
    let now = now_ms();

    if route == "info" {
        if !loopback {
            return Err(err(StatusCode::FORBIDDEN, "只能在电脑本机查询"));
        }
        let phone_ago = {
            let mut s = rl.inner.lock().unwrap();
            s.pc_seen = now;
            (s.phone_seen > 0).then(|| now - s.phone_seen)
        };
        let diag = rl.diag.as_ref().map(|d| d()).unwrap_or(Value::Null);
        return Ok(json_res(
            StatusCode::OK,
            &json!({ "key": rl.key, "port": rl.port(), "ips": net::lan_addresses(), "phoneAgo": phone_ago, "diag": diag }),
        ));
    }
    if q.get("k") != Some(&rl.key) {
        return Err(json_res(
            StatusCode::FORBIDDEN,
            &json!({ "error": "口令不对：电脑上的助手重启过，请重新扫电脑上的二维码", "code": "bad-key" }),
        ));
    }

    match (route, &method) {
        ("upload", &Method::POST) => {
            let typ = req.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).filter(|v| !v.is_empty()).unwrap_or("image/jpeg").to_string();
            let buf = read_body(req, MAX_UPLOAD).await?;
            if buf.is_empty() {
                return Err(err(StatusCode::BAD_REQUEST, "空文件"));
            }
            let (seq, pc) = {
                let mut s = rl.inner.lock().unwrap();
                s.seq += 1;
                let seq = s.seq;
                let name = q.get("name").filter(|v| !v.is_empty()).cloned().unwrap_or_else(|| format!("phone-{seq}.jpg"));
                s.inbox.insert(seq, Item { task: q.get("task").cloned().unwrap_or_default(), name, typ, buf, time: now });
                s.prune(now);
                (seq, now - s.pc_seen < PC_ONLINE_MS)
            };
            rl.bump();
            Ok(json_res(StatusCode::OK, &json!({ "seq": seq, "pcOnline": pc })))
        }
        ("inbox", _) => {
            let after = num("after");
            rl.wait_for(q.get("wait").map(|s| s.as_str()), || {
                let mut s = rl.inner.lock().unwrap();
                s.pc_seen = now_ms();
                s.inbox.range(after + 1..).next().is_some()
            })
            .await;
            let s = rl.inner.lock().unwrap();
            let list: Vec<Value> = s
                .inbox
                .range(after + 1..)
                .map(|(seq, it)| json!({ "seq": seq, "task": it.task, "name": it.name, "type": it.typ, "size": it.buf.len(), "time": it.time }))
                .collect();
            Ok(json_res(StatusCode::OK, &Value::Array(list)))
        }
        ("file", _) => {
            let s = rl.inner.lock().unwrap();
            match s.inbox.get(&num("seq")) {
                Some(it) => Ok(raw_res(StatusCode::OK, it.buf.clone(), &it.typ)),
                None => Err(err(StatusCode::NOT_FOUND, "没有这张照片（可能已被取走）")),
            }
        }
        ("ack", &Method::POST) => {
            rl.inner.lock().unwrap().inbox.remove(&num("seq"));
            Ok(json_res(StatusCode::OK, &json!({ "ok": true })))
        }
        ("tasks", &Method::PUT) => {
            let buf = read_body(req, 8 << 20).await?;
            let n = parse_json(&buf)?.as_array().map(|a| a.len());
            {
                let mut s = rl.inner.lock().unwrap();
                s.tasks = blob(buf.to_vec());
                s.pc_seen = now;
            }
            rl.bump();
            Ok(json_res(StatusCode::OK, &json!({ "ok": true, "n": n })))
        }
        ("tasks", _) => {
            let b = rl.inner.lock().unwrap().tasks.clone();
            Ok(send_blob(req.headers(), &b))
        }
        ("previews", &Method::PUT) => {
            let buf = read_body(req, 32 << 20).await?;
            parse_json(&buf)?;
            rl.inner.lock().unwrap().previews = blob(buf.to_vec());
            rl.bump();
            Ok(json_res(StatusCode::OK, &json!({ "ok": true })))
        }
        ("previews", _) => {
            let b = rl.inner.lock().unwrap().previews.clone();
            Ok(send_blob(req.headers(), &b))
        }
        ("state", _) => {
            let name = q.get("name").cloned().unwrap_or_default();
            if name.is_empty() || name.len() > 20 || !name.bytes().all(|c| c.is_ascii_lowercase()) {
                return Err(err(StatusCode::BAD_REQUEST, "name 只能是小写字母"));
            }
            if method == Method::PUT {
                let buf = read_body(req, 64 << 20).await?;
                parse_json(&buf)?;
                let nb = blob(buf.to_vec());
                let changed = {
                    let mut s = rl.inner.lock().unwrap();
                    s.pc_seen = now;
                    let changed = s.state.get(&name).map(|b| b.tag != nb.tag).unwrap_or(true);
                    s.state.insert(name, nb);
                    changed
                };
                if changed {
                    rl.bump();
                }
                return Ok(json_res(StatusCode::OK, &json!({ "ok": true })));
            }
            let b = rl.inner.lock().unwrap().state.get(&name).cloned().unwrap_or_else(|| blob(b"null".to_vec()));
            Ok(send_blob(req.headers(), &b))
        }
        ("note", &Method::POST) => {
            let buf = read_body(req, 64 << 10).await?;
            let v = parse_json(&buf)?;
            let some = |k: &str| v.get(k).filter(|x| !x.is_null()).cloned();
            let text = match v.get("text") {
                Some(Value::String(s)) => s.clone(),
                None | Some(Value::Null) => String::new(),
                Some(x) => x.to_string(),
            };
            {
                let mut s = rl.inner.lock().unwrap();
                s.note_n += 1;
                let n = s.note_n;
                s.notes.push(Note { n, seq: some("seq"), text, tone: some("tone"), time: now });
                let extra = s.notes.len().saturating_sub(500);
                s.notes.drain(..extra);
            }
            rl.bump();
            Ok(json_res(StatusCode::OK, &json!({ "ok": true })))
        }
        ("notes", _) => {
            let after = num("after");
            let s = rl.inner.lock().unwrap();
            let list: Vec<&Note> = s.notes.iter().filter(|x| x.n > after).collect();
            Ok(json_res(StatusCode::OK, &serde_json::to_value(list).unwrap_or_default()))
        }
        ("changes", _) => {
            let after = num("after");
            rl.wait_for(q.get("wait").map(|s| s.as_str()), || *rl.ver.borrow() != after).await;
            Ok(json_res(StatusCode::OK, &json!({ "ver": *rl.ver.borrow() })))
        }
        ("ping", _) => {
            let mut s = rl.inner.lock().unwrap();
            if !loopback {
                s.phone_seen = now;
            }
            Ok(json_res(StatusCode::OK, &json!({ "pcOnline": now - s.pc_seen < PC_ONLINE_MS, "pending": s.inbox.len() })))
        }
        _ => Err(err(StatusCode::NOT_FOUND, "not found")),
    }
}

fn mime(path: &str) -> &'static str {
    let ext = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        "webmanifest" => "application/manifest+json",
        _ => "application/octet-stream",
    }
}

/// 网页（手机打开的就是它）：单页应用，找不到的路径都回首页
fn web(rl: &Relay, path: &str) -> Response {
    let Some(assets) = &rl.assets else { return err(StatusCode::NOT_FOUND, "not found") };
    if path.contains("..") {
        return raw_res(StatusCode::FORBIDDEN, Bytes::new(), "text/plain");
    }
    let name = path.trim_start_matches('/');
    let (name, data) = match (!name.is_empty()).then(|| assets(name)).flatten() {
        Some(d) => (name, d),
        None => match assets("index.html") {
            Some(d) => ("index.html", d),
            None => return raw_res(StatusCode::NOT_FOUND, Bytes::from("BagScan 网页没打包进来"), "text/plain; charset=utf-8"),
        },
    };
    let mut r = raw_res(StatusCode::OK, Bytes::from(data), mime(name));
    let cache = if name.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    r
}
