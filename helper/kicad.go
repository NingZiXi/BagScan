package main

// KiCad 转接：KiCad 插件不能嵌网页，BagScan 页面在浏览器里打开（就是助手托管的这份网页，地址带 ?host=kicad）。
// 插件在 KiCad 里常驻一个小进程（plugins/kicad/bagscan_bridge.py，下面叫“桥”），页面要读板子、选中器件时，
// 把请求交给助手排队，桥取走、在 KiCad 里做完再把结果交回来。
//
// 接口都在 /api/kicad/ 下，只限本机访问，也不给跨域页面用（不回 CORS 头，Host 只认 127.0.0.1 / localhost）：
//   页面：
//     POST call?op=<op>        请求体 JSON 参数；等桥回复（最多 5 分钟），原样返回桥给的内容和类型。
//                              桥没连上时 503 { error, code: "offline" }
//     GET  status              { bridge: 桥在不在, info: 桥报上来的信息, page: 页面最近有没有来过 }
//   桥：
//     POST hello               请求体 JSON（版本、KiCad 版本、进程号）；回 { token }。新桥上线时旧桥被顶掉
//     GET  next?token=&wait=   等页面的请求（最多 25 秒），回 [{ id, op, args }]；token 不是最新的回 409（旧桥退出）
//     POST reply?token=&id=&status=   回复内容和 Content-Type 原样转给页面；status 默认 200
//     GET  page?token=         页面最近有没有来过（插件按按钮时，页面还开着就不再开新标签页）

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxKicadReply = 128 << 20 // Gerber zip、整块板的 .kicad_pcb
	maxKicadArgs  = 1 << 20
	kicadCallWait = 5 * time.Minute // 大板导出 3D 要几十秒
	// 桥长轮询最多 25 秒一次，超过这么久没来取就算断了
	kicadBridgeTTL = 35 * time.Second
	kicadPageTTL   = 8 * time.Second
)

type kicadReply struct {
	status int
	ctype  string
	body   []byte
}

type kicadCall struct {
	ID   int             `json:"id"`
	Op   string          `json:"op"`
	Args json.RawMessage `json:"args"`
	done chan kicadReply
}

type kicadHub struct {
	mu       sync.Mutex
	seq      int
	token    string
	info     json.RawMessage
	seen     time.Time // 桥最近一次来取请求
	pageSeen time.Time
	queue    []*kicadCall
	inflight map[int]*kicadCall
	wake     chan struct{} // 有新请求、或桥被顶掉时关闭再换一个
}

func newKicadHub() *kicadHub {
	return &kicadHub{inflight: map[int]*kicadCall{}, wake: make(chan struct{})}
}

func (h *kicadHub) bumpLocked() {
	close(h.wake)
	h.wake = make(chan struct{})
}

func (h *kicadHub) bridgeAlive(now time.Time) bool {
	return h.token != "" && now.Sub(h.seen) < kicadBridgeTTL
}

func newToken() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// 只认本机名字：挡住 DNS 重绑定（别的网站把自己的域名解析到 127.0.0.1 来调这些接口）
func localHost(r *http.Request) bool {
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.Trim(strings.ToLower(host), "[]")
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

// 页面请求只接受同源（或没有 Origin 的本机程序）
func sameOrigin(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	return o == "http://"+r.Host
}

func (h *kicadHub) handle(w http.ResponseWriter, r *http.Request) bool {
	if !strings.HasPrefix(r.URL.Path, "/api/kicad/") {
		return false
	}
	if !isLoopback(r) || !localHost(r) {
		send(w, 403, errBody("只能在电脑本机使用"))
		return true
	}
	route := strings.TrimPrefix(r.URL.Path, "/api/kicad/")
	q := r.URL.Query()
	now := time.Now()

	switch {
	case route == "call" && r.Method == http.MethodPost:
		// 跨域页面发不出 application/json（要先预检，这里不答应），再查一遍 Origin
		if !sameOrigin(r) || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
			send(w, 403, errBody("只接受 BagScan 页面的请求"))
			return true
		}
		args, err := readBody(r, maxKicadArgs)
		if err != nil {
			send(w, 413, errBody(err.Error()))
			return true
		}
		if len(args) == 0 {
			args = []byte("{}")
		}
		if !json.Valid(args) {
			send(w, 400, errBody("参数不是 JSON"))
			return true
		}
		op := q.Get("op")
		if op == "" {
			send(w, 400, errBody("缺少 op"))
			return true
		}
		h.mu.Lock()
		h.pageSeen = now
		if !h.bridgeAlive(now) {
			h.mu.Unlock()
			send(w, 503, map[string]string{"error": "KiCad 插件没连上：在 KiCad 的 PCB 编辑器里点工具栏上的 BagScan 按钮", "code": "offline"})
			return true
		}
		h.seq++
		c := &kicadCall{ID: h.seq, Op: op, Args: args, done: make(chan kicadReply, 1)}
		h.queue = append(h.queue, c)
		h.bumpLocked()
		h.mu.Unlock()

		select {
		case rep := <-c.done:
			ct := rep.ctype
			if ct == "" {
				ct = "application/json; charset=utf-8"
			}
			w.Header().Set("Content-Type", ct)
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(rep.status)
			_, _ = w.Write(rep.body)
		case <-time.After(kicadCallWait):
			h.drop(c.ID)
			send(w, 504, errBody("KiCad 没有回应（可能正忙，或者插件卡住了）"))
		case <-r.Context().Done():
			h.drop(c.ID)
		}

	case route == "status" && r.Method == http.MethodGet:
		h.mu.Lock()
		alive := h.bridgeAlive(now)
		info := h.info
		if !alive {
			info = nil
		}
		h.mu.Unlock()
		send(w, 200, map[string]any{"bridge": alive, "info": info})

	case route == "hello" && r.Method == http.MethodPost:
		body, err := readBody(r, maxKicadArgs)
		if err != nil || (len(body) > 0 && !json.Valid(body)) {
			send(w, 400, errBody("hello 内容不对"))
			return true
		}
		h.mu.Lock()
		// 新桥顶掉旧桥：旧桥还没回的请求告诉页面重试
		for id, c := range h.inflight {
			c.done <- kicadReply{status: 503, body: mustJSON(map[string]string{"error": "KiCad 插件重新连接了，请再试一次", "code": "offline"})}
			delete(h.inflight, id)
		}
		h.token = newToken()
		h.info = json.RawMessage(body)
		h.seen = now
		tok := h.token
		h.bumpLocked()
		h.mu.Unlock()
		send(w, 200, map[string]string{"token": tok})

	case route == "next" && r.Method == http.MethodGet:
		tok := q.Get("token")
		wait := waitParam(q.Get("wait"))
		deadline := time.After(wait)
		for {
			h.mu.Lock()
			if tok == "" || tok != h.token {
				h.mu.Unlock()
				send(w, 409, map[string]string{"error": "已有新的 KiCad 插件连上，这个退出", "code": "replaced"})
				return true
			}
			h.seen = time.Now()
			if len(h.queue) > 0 {
				list := h.queue
				h.queue = nil
				for _, c := range list {
					h.inflight[c.ID] = c
				}
				h.mu.Unlock()
				send(w, 200, list)
				return true
			}
			wake := h.wake
			h.mu.Unlock()
			select {
			case <-wake:
			case <-deadline:
				send(w, 200, []any{})
				return true
			case <-r.Context().Done():
				return true
			}
		}

	case route == "reply" && r.Method == http.MethodPost:
		id, _ := strconv.Atoi(q.Get("id"))
		status, _ := strconv.Atoi(q.Get("status"))
		if status < 200 || status > 599 {
			status = 200
		}
		body, err := readBody(r, maxKicadReply)
		if err != nil {
			body, status = mustJSON(errBody("回复太大")), 502
		}
		h.mu.Lock()
		if q.Get("token") != h.token {
			h.mu.Unlock()
			send(w, 409, map[string]string{"error": "已被新的插件顶掉", "code": "replaced"})
			return true
		}
		c := h.inflight[id]
		delete(h.inflight, id)
		h.mu.Unlock()
		if c != nil {
			c.done <- kicadReply{status: status, ctype: r.Header.Get("Content-Type"), body: body}
		}
		send(w, 200, map[string]bool{"ok": c != nil})

	case route == "page" && r.Method == http.MethodGet:
		h.mu.Lock()
		ok := q.Get("token") == h.token && h.token != ""
		recent := !h.pageSeen.IsZero() && now.Sub(h.pageSeen) < kicadPageTTL
		h.mu.Unlock()
		if !ok {
			send(w, 409, map[string]string{"error": "已被新的插件顶掉", "code": "replaced"})
			return true
		}
		send(w, 200, map[string]bool{"open": recent})

	default:
		send(w, 404, errBody("没有这个接口"))
	}
	return true
}

// 页面等不及走了：请求还没被桥取走就撤掉，取走了的回复到时丢掉
func (h *kicadHub) drop(id int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.inflight, id)
	for i, c := range h.queue {
		if c.ID == id {
			h.queue = append(h.queue[:i], h.queue[i+1:]...)
			break
		}
	}
}

// 桥最近还在：KiCad 开着，助手别自己退出
func (h *kicadHub) active() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.bridgeAlive(time.Now())
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}
