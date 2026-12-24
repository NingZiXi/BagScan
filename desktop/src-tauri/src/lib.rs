//! BagScan 桌面版：给用其他 EDA 的人。窗口里是和插件同一套 BagScan 网页（打包在程序里），
//! 另外在本机起手机中转（bagscan-relay，接口和插件用的 BagScan 助手一样），手机扫码就能连。
use std::sync::Arc;
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager,
};
use tauri_plugin_dialog::DialogExt;

/// 手机中转监听的端口：先试 5191（插件的助手用 5190），被占了往后找
const PORTS: &[u16] = &[5191, 5192, 5193, 5194, 5195, 5196, 5197, 5198, 5199];
/// 安装时加的防火墙规则名（windows/hooks.nsh）
const FIREWALL_RULE: &str = "BagScan Desktop";

struct RelayPort(u16);

/// 页面问中转在哪个端口（0 = 没起来）
#[tauri::command]
fn relay_port(p: tauri::State<RelayPort>) -> u16 {
    p.0
}

/// 保存文件：弹系统的“另存为”，请求体是文件字节，文件名在 x-name 头里（encodeURIComponent 过）。
/// 用户取消返回 false
#[tauri::command(async)]
fn save_file(app: AppHandle, request: Request<'_>) -> Result<bool, String> {
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_encoding::percent_decode_str(v).decode_utf8_lossy().to_string())
        .unwrap_or_else(|| "bagscan".into());
    let InvokeBody::Raw(data) = request.body() else {
        return Err("没有文件内容".into());
    };
    let mut dlg = app.dialog().file().set_file_name(&name);
    if let Some((_, ext)) = name.rsplit_once('.') {
        dlg = dlg.add_filter(ext.to_uppercase(), &[ext]);
    }
    let Some(path) = dlg.blocking_save_file() else { return Ok(false) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| format!("{}：{e}", path.display()))?;
    Ok(true)
}

/// 选文件（多选，系统对话框）：生产文件、压缩包、.kicad_pcb；取消返回空
#[tauri::command(async)]
fn pick_files(app: AppHandle, filter: String, exts: Vec<String>) -> Vec<String> {
    let exts: Vec<&str> = exts.iter().map(String::as_str).collect();
    let picked = app.dialog().file().add_filter(filter, &exts).add_filter("*", &["*"]).blocking_pick_files();
    picked.unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().to_string()).collect()
}

/// 生产文件不会放在这些文件里：3D 模型、图片、文档、工程源文件；读出来只是浪费时间
const SKIP_EXT: &[&str] = &[
    "step", "stp", "wrl", "igs", "iges", "stl", "pdf", "png", "jpg", "jpeg", "bmp", "gif", "svg", "exe", "dll", "lib", "bak", "kicad_sch",
    "kicad_pro", "kicad_prl", "kicad_dru", "kicad_sym", "kicad_mod", "schdoc", "pcbdoc", "prjpcb", "sch", "brd", "md", "html", "log",
];
const MAX_FILE: u64 = 30 << 20;
const MAX_FILES: usize = 400;

/// 文件夹里（最多往下 3 层）可能是生产文件的文件，按相对路径排好
fn folder_files(root: &std::path::Path) -> Vec<(String, std::path::PathBuf, std::fs::Metadata)> {
    let mut out = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let path = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name == "node_modules" {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() {
                if depth < 3 {
                    stack.push((path, depth + 1));
                }
                continue;
            }
            let ext = name.rsplit_once('.').map(|(_, x)| x.to_ascii_lowercase()).unwrap_or_default();
            if meta.len() == 0 || meta.len() > MAX_FILE || SKIP_EXT.contains(&ext.as_str()) {
                continue;
            }
            let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            out.push((rel, path, meta));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out.truncate(MAX_FILES);
    out
}

/// 读出文件夹里的文件，打成一个包（见 pack）
#[tauri::command(async)]
fn read_folder(path: String) -> Result<tauri::ipc::Response, String> {
    let root = std::path::PathBuf::from(&path);
    if !root.is_dir() {
        return Err(format!("找不到文件夹：{path}"));
    }
    Ok(pack(folder_files(&root)))
}

type Found = Vec<(String, std::path::PathBuf, std::fs::Metadata)>;

/// 打包：每个文件 [名字长度 u32][名字 UTF-8][内容长度 u32][内容]，小端
fn pack(files: Found) -> tauri::ipc::Response {
    let mut buf = Vec::new();
    for (rel, p, _) in files {
        let Ok(data) = std::fs::read(&p) else { continue };
        buf.extend_from_slice(&(rel.len() as u32).to_le_bytes());
        buf.extend_from_slice(rel.as_bytes());
        buf.extend_from_slice(&(data.len() as u32).to_le_bytes());
        buf.extend_from_slice(&data);
    }
    tauri::ipc::Response::new(buf)
}

/// 拖进窗口的东西（文件、文件夹混着都行）：文件按名字，文件夹展开成里面的文件
fn dropped(paths: &[String]) -> Found {
    let mut out = Vec::new();
    for p in paths {
        let path = std::path::PathBuf::from(p);
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.is_dir() {
            out.extend(folder_files(&path));
        } else if meta.len() > 0 && meta.len() <= MAX_FILE {
            let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            out.push((name, path, meta));
        }
    }
    out.truncate(MAX_FILES);
    out
}

/// 拖着还没松手：只要文件名，页面先预览有哪几样
#[tauri::command(async)]
fn list_paths(paths: Vec<String>) -> Vec<String> {
    dropped(&paths).into_iter().map(|(n, _, _)| n).collect()
}

/// 松手后读出拖进来的文件
#[tauri::command(async)]
fn read_paths(paths: Vec<String>) -> tauri::ipc::Response {
    pack(dropped(&paths))
}

/// 文件夹内容的“指纹”（文件名、大小、修改时间）：页面隔几秒问一次，变了就提示重新导入
#[tauri::command(async)]
fn folder_stamp(path: String) -> Option<String> {
    use std::hash::{Hash, Hasher};
    let root = std::path::PathBuf::from(&path);
    if !root.is_dir() {
        return None;
    }
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for (rel, _, meta) in folder_files(&root) {
        rel.hash(&mut h);
        meta.len().hash(&mut h);
        meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis()).hash(&mut h);
    }
    Some(format!("{:x}", h.finish()))
}

/// 手机打开的网页：发布版用打包进程序的那份；开发时（网页由 vite 提供）读磁盘上构建好的 dist-desktop
fn assets(app: &AppHandle) -> bagscan_relay::Assets {
    let resolver = app.asset_resolver();
    let disk = std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../app/dist-desktop"));
    Arc::new(move |p: &str| {
        resolver
            .get(format!("/{p}"))
            .map(|a| a.bytes)
            .or_else(|| cfg!(debug_assertions).then(|| std::fs::read(disk.join(p)).ok()).flatten())
    })
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // 已经开着一个：把它的窗口提到前面（两个同时开会抢端口、抢本地数据）
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // 自动更新：查 GitHub Release 上的 latest.json，下载后校验签名再装（公钥在 tauri.conf.json）
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let handle = app.handle().clone();
            // 用程序的版本号（package.json），不用 Cargo.toml 的：网页拿它和 HELPER_MIN 比，旧了会提示升级助手
            let version = app.package_info().version.to_string();
            let diag = bagscan_relay::diag::Diag::start(&version, FIREWALL_RULE, !cfg!(debug_assertions));
            let rl = bagscan_relay::Relay::new(Some(Arc::new(move || diag.get())), Some(assets(&handle)));
            let port = match tauri::async_runtime::block_on(bagscan_relay::bind(PORTS)) {
                Ok(l) => {
                    let port = l.local_addr().map(|a| a.port()).unwrap_or(0);
                    tauri::async_runtime::spawn(async move {
                        if let Err(e) = bagscan_relay::serve(rl, l).await {
                            eprintln!("relay stopped: {e}");
                        }
                    });
                    port
                }
                Err(e) => {
                    eprintln!("relay bind failed: {e}");
                    0
                }
            };
            app.manage(RelayPort(port));
            // 窗口先藏着，页面画好第一帧再显示（不闪白屏）；页面万一出错，3 秒后也显示出来
            if let Some(w) = app.get_webview_window("main") {
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    if !w.is_visible().unwrap_or(true) {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![relay_port, save_file, pick_files, read_folder, folder_stamp, list_paths, read_paths])
        .run(tauri::generate_context!())
        .expect("BagScan 启动失败");
}
