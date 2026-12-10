package main

// 局域网中转：和 app/lan/relay.mjs 的接口完全一致（手机页面和嘉立创面板都按那份协议写的）。
// 接口都在 /api/lan/ 下：
//   GET  info                     （只限本机）{ key, port, ips, phoneAgo, diag }
//   以下都要带 ?k=<key>：
//   POST upload?task=&name=      （手机）请求体是图片原始字节，或二维码原文（Content-Type text/x-bagscan-qr）
//   GET  inbox?after=<seq>       （电脑）新收到的列表
//   GET  file?seq=<seq>          （电脑）内容
//   POST ack?seq=<seq>           （电脑）处理完了再删
//   PUT/GET tasks                待补标签列表（电脑写，手机读）
//   PUT/GET previews             整张照片预览（电脑写，手机读）
//   POST note / GET notes?after= 识别结果回给手机
//   PUT/GET state?name=          通用的小块共享状态（电脑写，手机读），name 只能是小写字母；没写过时读到 null
//                                扫码焊接用：solder（当前扫到的料和位号）、board（板子和板图）
//   GET  ping                    （手机）电脑页面最近是否在线；也用来记下手机来过
//   GET  changes?after=<ver>&wait=<ms>  等到共享内容（state / tasks / previews / notes / 新上传）有变化再回 { ver }，
//                                最多等 wait 毫秒（上限 25 秒）；手机靠它一有变化就去取，不用一直轮询
//   inbox 也可以带 wait=<ms>：没有新的就等到有新上传再回

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxUpload   = 40 << 20
	maxTasks    = 8 << 20
	maxPreviews = 32 << 20
	maxNote     = 64 << 10
	maxState    = 64 << 20
	// 收件箱：电脑一直没来取（页面关了）时别无限占内存。超过总量先丢最旧的，放了一天的也丢
	maxInbox = 512 << 20
	inboxTTL = 24 * time.Hour
)

var stateName = regexp.MustCompile(`^[a-z]{1,20}$`)

type inboxItem struct {
	Seq  int    `json:"seq"`
	Task string `json:"task"`
	Name string `json:"name"`
	Type string `json:"type"`
	Size int    `json:"size"`
	Time int64  `json:"time"`
	buf  []byte
}

type note struct {
	N    int     `json:"n"`
	Seq  *int    `json:"seq,omitempty"`
	Text string  `json:"text"`
	Tone *string `json:"tone,omitempty"`
	Time int64   `json:"time"`
}

type lanIP struct {
	Address string `json:"address"`
	Name    string `json:"name"`
}

type relay struct {
	key  string
	port int
	diag func() any

	mu        sync.Mutex
	inbox     map[int]*inboxItem
	seq       int
	tasks     *blob
	previews  *blob
	state     map[string]*blob
	notes     []note
	noteN     int
	pcSeen    time.Time
	phoneSeen time.Time
	// ver 在共享内容每次变化时加 1；wake 在变化时关闭并换新，等着的请求被叫醒（调用时持有 rl.mu）
	ver  int
	wake chan struct{}
}

// bump 共享内容变了：版本加 1，叫醒所有在等的请求（调用时持有 rl.mu）
func (rl *relay) bump() {
	rl.ver++
	close(rl.wake)
	rl.wake = make(chan struct{})
}

const maxWait = 25 * time.Second

// waitFor 反复检查 ready，没好就等到内容变化、超时或客户端断开；返回最后一次检查的结果和客户端是否还在
func (rl *relay) waitFor(r *http.Request, wait time.Duration, ready func() bool) (ok bool, alive bool) {
	deadline := time.Now().Add(wait)
	for {
		rl.mu.Lock()
		ok = ready()
		ch := rl.wake
		rl.mu.Unlock()
		left := time.Until(deadline)
		if ok || left <= 0 {
			return ok, true
		}
		t := time.NewTimer(left)
		select {
		case <-ch:
		case <-t.C:
		case <-r.Context().Done():
			t.Stop()
			return false, false
		}
		t.Stop()
	}
}

func waitParam(v string) time.Duration {
	n, _ := strconv.Atoi(v)
	d := time.Duration(n) * time.Millisecond
	if d < 0 {
		return 0
	}
	if d > maxWait {
		return maxWait
	}
	return d
}

// pruneInbox 丢掉过期的和超出总量的最旧几条（调用时持有 rl.mu）
func (rl *relay) pruneInbox(now time.Time) {
	total := 0
	seqs := make([]int, 0, len(rl.inbox))
	for seq, it := range rl.inbox {
		if now.Sub(time.UnixMilli(it.Time)) > inboxTTL {
			delete(rl.inbox, seq)
			continue
		}
		total += len(it.buf)
		seqs = append(seqs, seq)
	}
	sort.Ints(seqs)
	for _, seq := range seqs {
		if total <= maxInbox {
			break
		}
		total -= len(rl.inbox[seq].buf)
		delete(rl.inbox, seq)
	}
}

func newRelay(port int, diag func() any) *relay {
	b := make([]byte, 9)
	_, _ = rand.Read(b)
	return &relay{
		key:      base64.RawURLEncoding.EncodeToString(b),
		port:     port,
		diag:     diag,
		inbox:    map[int]*inboxItem{},
		tasks:    newBlob([]byte("[]")),
		previews: newBlob([]byte("{}")),
		state:    map[string]*blob{},
		wake:     make(chan struct{}),
	}
}

var virtualNic = regexp.MustCompile(`(?i)vmware|virtualbox|vbox|vethernet|hyper-v|wsl|docker|loopback|tailscale|zerotier|bluetooth|teredo|isatap`)
var wifiNic = regexp.MustCompile(`(?i)wi-?fi|wlan|无线`)

// 本机的局域网 IPv4，常见热点网段和真实网卡排前面
func lanAddresses() []lanIP {
	type scored struct {
		lanIP
		score int
	}
	var out []scored
	ifs, _ := net.Interfaces()
	for _, ifc := range ifs {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip := ipn.IP.To4()
			if ip == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
				continue
			}
			s := ip.String()
			score := 0
			if virtualNic.MatchString(ifc.Name) {
				score -= 10
			}
			if strings.HasPrefix(s, "192.168.137.") || strings.HasPrefix(s, "172.20.10.") {
				score += 3 // Windows 移动热点 / iPhone 热点
			}
			if strings.HasPrefix(s, "192.168.") {
				score += 2
			}
			if strings.HasPrefix(s, "10.") {
				score++
			}
			if wifiNic.MatchString(ifc.Name) {
				score++
			}
			out = append(out, scored{lanIP{s, ifc.Name}, score})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].score > out[j].score })
	res := make([]lanIP, 0, len(out))
	for _, o := range out {
		res = append(res, o.lanIP)
	}
	return res
}

func isLoopback(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func send(w http.ResponseWriter, code int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	switch b := body.(type) {
	case json.RawMessage:
		_, _ = w.Write(b)
	default:
		_ = json.NewEncoder(w).Encode(b)
	}
}

// 手机反复轮询的 JSON（state / tasks / previews）：带内容哈希做 ETag，没变就回 304；
// 大的用 gzip（板图 2.8MB → 0.5MB）。压缩结果和哈希在写入时算一次。
type blob struct {
	raw, gz []byte
	tag     string
}

var nullBlob = newBlob([]byte("null"))

func newBlob(buf []byte) *blob {
	sum := sha1.Sum(buf)
	b := &blob{raw: buf, tag: `"` + base64.RawURLEncoding.EncodeToString(sum[:12]) + `"`}
	if len(buf) > 1024 {
		var z bytes.Buffer
		zw, _ := gzip.NewWriterLevel(&z, gzip.BestSpeed)
		_, _ = zw.Write(buf)
		_ = zw.Close()
		b.gz = z.Bytes()
	}
	return b
}

func sendBlob(w http.ResponseWriter, r *http.Request, b *blob) {
	h := w.Header()
	h.Set("ETag", b.tag)
	h.Set("Vary", "Accept-Encoding")
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	if r.Header.Get("If-None-Match") == b.tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	body := b.raw
	if b.gz != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		body = b.gz
	}
	h.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

func readBody(r *http.Request, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, errors.New("文件太大")
	}
	return b, nil
}

func errBody(msg string) map[string]string { return map[string]string{"error": msg} }

func ms(t time.Time) int64 { return t.UnixMilli() }

// ServeHTTP 处理 /api/lan/ 下的请求；其他路径返回 false 交给网页
func (rl *relay) handle(w http.ResponseWriter, r *http.Request) bool {
	if !strings.HasPrefix(r.URL.Path, "/api/lan/") {
		return false
	}
	h := w.Header()
	h.Set("Access-Control-Allow-Origin", "*")
	h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
	h.Set("Access-Control-Allow-Headers", "Content-Type, If-None-Match")
	h.Set("Access-Control-Allow-Private-Network", "true")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return true
	}
	route := strings.TrimPrefix(r.URL.Path, "/api/lan/")
	q := r.URL.Query()
	now := time.Now()

	if route == "info" {
		if !isLoopback(r) {
			send(w, 403, errBody("只能在电脑本机查询"))
			return true
		}
		rl.mu.Lock()
		rl.pcSeen = now
		var phoneAgo any
		if !rl.phoneSeen.IsZero() {
			phoneAgo = now.Sub(rl.phoneSeen).Milliseconds()
		}
		rl.mu.Unlock()
		var diag any
		if rl.diag != nil {
			diag = rl.diag()
		}
		send(w, 200, map[string]any{"key": rl.key, "port": rl.port, "ips": lanAddresses(), "phoneAgo": phoneAgo, "diag": diag})
		return true
	}
	if q.Get("k") != rl.key {
		send(w, 403, map[string]string{"error": "口令不对：电脑上的助手重启过，请重新扫电脑上的二维码", "code": "bad-key"})
		return true
	}

	switch {
	case route == "upload" && r.Method == http.MethodPost:
		buf, err := readBody(r, maxUpload)
		if err != nil {
			send(w, 413, errBody(err.Error()))
			return true
		}
		if len(buf) == 0 {
			send(w, 400, errBody("空文件"))
			return true
		}
		rl.mu.Lock()
		rl.seq++
		it := &inboxItem{Seq: rl.seq, Task: q.Get("task"), Name: q.Get("name"), Type: r.Header.Get("Content-Type"), Size: len(buf), Time: ms(now), buf: buf}
		if it.Name == "" {
			it.Name = "phone-" + strconv.Itoa(it.Seq) + ".jpg"
		}
		if it.Type == "" {
			it.Type = "image/jpeg"
		}
		rl.inbox[it.Seq] = it
		rl.pruneInbox(now)
		rl.bump()
		online := now.Sub(rl.pcSeen) < 10*time.Second
		rl.mu.Unlock()
		send(w, 200, map[string]any{"seq": it.Seq, "pcOnline": online})

	case route == "inbox":
		after, _ := strconv.Atoi(q.Get("after"))
		list := make([]*inboxItem, 0)
		_, alive := rl.waitFor(r, waitParam(q.Get("wait")), func() bool {
			rl.pcSeen = time.Now()
			list = list[:0]
			for _, it := range rl.inbox {
				if it.Seq > after {
					list = append(list, it)
				}
			}
			return len(list) > 0
		})
		if !alive {
			return true
		}
		sort.Slice(list, func(i, j int) bool { return list[i].Seq < list[j].Seq })
		send(w, 200, list)

	case route == "file":
		seq, _ := strconv.Atoi(q.Get("seq"))
		rl.mu.Lock()
		it := rl.inbox[seq]
		rl.mu.Unlock()
		if it == nil {
			send(w, 404, errBody("没有这张照片（可能已被取走）"))
			return true
		}
		w.Header().Set("Content-Type", it.Type)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(it.buf)

	case route == "ack" && r.Method == http.MethodPost:
		seq, _ := strconv.Atoi(q.Get("seq"))
		rl.mu.Lock()
		delete(rl.inbox, seq)
		rl.mu.Unlock()
		send(w, 200, map[string]bool{"ok": true})

	case route == "tasks" || route == "previews":
		rl.mu.Lock()
		cur := rl.tasks
		if route == "previews" {
			cur = rl.previews
		}
		rl.mu.Unlock()
		if r.Method != http.MethodPut {
			sendBlob(w, r, cur)
			return true
		}
		limit := int64(maxTasks)
		if route == "previews" {
			limit = maxPreviews
		}
		buf, err := readBody(r, limit)
		if err != nil || !json.Valid(buf) {
			send(w, 400, errBody("内容不是 JSON"))
			return true
		}
		rl.mu.Lock()
		nb := newBlob(buf)
		if route == "tasks" {
			rl.tasks = nb
			rl.pcSeen = now
		} else {
			rl.previews = nb
		}
		rl.bump()
		rl.mu.Unlock()
		send(w, 200, map[string]bool{"ok": true})

	case route == "state":
		name := r.URL.Query().Get("name")
		if !stateName.MatchString(name) {
			send(w, 400, errBody("name 只能是小写字母"))
			return true
		}
		if r.Method != http.MethodPut {
			rl.mu.Lock()
			cur, ok := rl.state[name]
			rl.mu.Unlock()
			if !ok {
				cur = nullBlob
			}
			sendBlob(w, r, cur)
			return true
		}
		buf, err := readBody(r, maxState)
		if err != nil || !json.Valid(buf) {
			send(w, 400, errBody("内容不是 JSON"))
			return true
		}
		nb := newBlob(buf)
		rl.mu.Lock()
		changed := rl.state[name] == nil || rl.state[name].tag != nb.tag
		rl.state[name] = nb
		rl.pcSeen = now
		if changed {
			rl.bump()
		}
		rl.mu.Unlock()
		send(w, 200, map[string]bool{"ok": true})

	case route == "note" && r.Method == http.MethodPost:
		buf, err := readBody(r, maxNote)
		var in struct {
			Seq  *int    `json:"seq"`
			Text any     `json:"text"`
			Tone *string `json:"tone"`
		}
		if err != nil || json.Unmarshal(buf, &in) != nil {
			send(w, 400, errBody("内容不是 JSON"))
			return true
		}
		text := ""
		if in.Text != nil {
			if s, ok := in.Text.(string); ok {
				text = s
			} else {
				b, _ := json.Marshal(in.Text)
				text = string(b)
			}
		}
		rl.mu.Lock()
		rl.noteN++
		rl.notes = append(rl.notes, note{N: rl.noteN, Seq: in.Seq, Text: text, Tone: in.Tone, Time: ms(now)})
		if len(rl.notes) > 500 {
			rl.notes = rl.notes[len(rl.notes)-500:]
		}
		rl.bump()
		rl.mu.Unlock()
		send(w, 200, map[string]bool{"ok": true})

	case route == "notes":
		after, _ := strconv.Atoi(q.Get("after"))
		rl.mu.Lock()
		out := make([]note, 0)
		for _, n := range rl.notes {
			if n.N > after {
				out = append(out, n)
			}
		}
		rl.mu.Unlock()
		send(w, 200, out)

	case route == "ping":
		rl.mu.Lock()
		if !isLoopback(r) {
			rl.phoneSeen = now
		}
		online := now.Sub(rl.pcSeen) < 10*time.Second
		pending := len(rl.inbox)
		rl.mu.Unlock()
		send(w, 200, map[string]any{"pcOnline": online, "pending": pending})

	case route == "changes":
		after, _ := strconv.Atoi(q.Get("after"))
		ver := 0
		_, alive := rl.waitFor(r, waitParam(q.Get("wait")), func() bool {
			ver = rl.ver
			return ver != after
		})
		if !alive {
			return true
		}
		send(w, 200, map[string]int{"ver": ver})

	default:
		send(w, 404, errBody("not found"))
	}
	return true
}
