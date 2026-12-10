package main

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// state 路由要和 app/lan/relay.mjs 一致：没存过返回 null，PUT 后原样读回，名字只能是小写字母
func TestRelayState(t *testing.T) {
	rl := newRelay(0, nil)
	do := func(method, path, body string) (int, string) {
		req := httptest.NewRequest(method, path+"&k="+rl.key, strings.NewReader(body))
		w := httptest.NewRecorder()
		if !rl.handle(w, req) {
			t.Fatalf("%s 没被处理", path)
		}
		return w.Code, strings.TrimSpace(w.Body.String())
	}
	if c, b := do("GET", "/api/lan/state?name=solder", ""); c != 200 || b != "null" {
		t.Fatalf("未设置时: %d %s", c, b)
	}
	if c, _ := do("PUT", "/api/lan/state?name=solder", `{"rev":3}`); c != 200 {
		t.Fatalf("PUT: %d", c)
	}
	if c, b := do("GET", "/api/lan/state?name=solder", ""); c != 200 || b != `{"rev":3}` {
		t.Fatalf("读回: %d %s", c, b)
	}
	if c, _ := do("PUT", "/api/lan/state?name=solder", `{bad`); c != 400 {
		t.Fatalf("非 JSON 应 400: %d", c)
	}
	if c, _ := do("GET", "/api/lan/state?name=Bad1", ""); c != 400 {
		t.Fatalf("非法名字应 400: %d", c)
	}
}

// 手机轮询：同样内容回 304；大内容在手机说支持时用 gzip
func TestRelayStateCache(t *testing.T) {
	rl := newRelay(0, nil)
	big := `{"x":"` + strings.Repeat("ab", 4000) + `"}`
	put := httptest.NewRequest("PUT", "/api/lan/state?name=board&k="+rl.key, strings.NewReader(big))
	rl.handle(httptest.NewRecorder(), put)

	get := func(etag string, gz bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", "/api/lan/state?name=board&k="+rl.key, nil)
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		if gz {
			req.Header.Set("Accept-Encoding", "gzip, deflate")
		}
		w := httptest.NewRecorder()
		rl.handle(w, req)
		return w
	}
	w := get("", true)
	tag := w.Header().Get("ETag")
	if w.Code != 200 || tag == "" || w.Header().Get("Content-Encoding") != "gzip" || w.Body.Len() >= len(big)/4 {
		t.Fatalf("首次: %d tag=%q enc=%q len=%d", w.Code, tag, w.Header().Get("Content-Encoding"), w.Body.Len())
	}
	if w := get(tag, true); w.Code != 304 || w.Body.Len() != 0 {
		t.Fatalf("没变应 304: %d", w.Code)
	}
	if w := get("", false); w.Code != 200 || w.Body.String() != big {
		t.Fatalf("不压缩时原样: %d", w.Code)
	}
	put = httptest.NewRequest("PUT", "/api/lan/state?name=board&k="+rl.key, strings.NewReader(`{"x":1}`))
	rl.handle(httptest.NewRecorder(), put)
	if w := get(tag, true); w.Code != 200 || w.Body.String() != `{"x":1}` {
		t.Fatalf("变了应回新内容: %d %s", w.Code, w.Body.String())
	}
}

// 长轮询：内容一变，等着的 changes / inbox 马上回；没变就等到超时
func TestRelayLongPoll(t *testing.T) {
	rl := newRelay(0, nil)
	get := func(path string) (int, string, time.Duration) {
		req := httptest.NewRequest("GET", path+"&k="+rl.key, nil)
		w := httptest.NewRecorder()
		t0 := time.Now()
		rl.handle(w, req)
		return w.Code, strings.TrimSpace(w.Body.String()), time.Since(t0)
	}
	// 没变：等满 wait
	if c, b, d := get("/api/lan/changes?after=0&wait=150"); c != 200 || b != `{"ver":0}` || d < 140*time.Millisecond {
		t.Fatalf("没变化时: %d %s %v", c, b, d)
	}
	// 等的过程中有人写了 state：马上回
	go func() {
		time.Sleep(50 * time.Millisecond)
		rl.handle(httptest.NewRecorder(), httptest.NewRequest("PUT", "/api/lan/state?name=focus&k="+rl.key, strings.NewReader(`{"n":1}`)))
	}()
	if c, b, d := get("/api/lan/changes?after=0&wait=5000"); c != 200 || b != `{"ver":1}` || d > 2*time.Second {
		t.Fatalf("有变化时: %d %s %v", c, b, d)
	}
	// 同样内容再写一次不算变化
	rl.handle(httptest.NewRecorder(), httptest.NewRequest("PUT", "/api/lan/state?name=focus&k="+rl.key, strings.NewReader(`{"n":1}`)))
	if _, b, _ := get("/api/lan/changes?after=1&wait=0"); b != `{"ver":1}` {
		t.Fatalf("同样内容不该加版本: %s", b)
	}
	// inbox：手机传上来马上回
	go func() {
		time.Sleep(50 * time.Millisecond)
		rl.handle(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/lan/upload?task=pick-focus&k="+rl.key, strings.NewReader(`{}`)))
	}()
	if c, b, d := get("/api/lan/inbox?after=0&wait=5000"); c != 200 || !strings.Contains(b, `"task":"pick-focus"`) || d > 2*time.Second {
		t.Fatalf("inbox: %d %s %v", c, b, d)
	}
	// 不带 wait 和以前一样马上回
	if _, b, d := get("/api/lan/inbox?after=99"); b != "[]" || d > 100*time.Millisecond {
		t.Fatalf("不等: %s %v", b, d)
	}
}
