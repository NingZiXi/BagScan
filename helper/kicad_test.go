package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func kicadServer(t *testing.T) (*httptest.Server, *kicadHub) {
	h := newKicadHub()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !h.handle(w, r) {
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, h
}

func call(t *testing.T, srv *httptest.Server, op, body string, hdr map[string]string) (*http.Response, string) {
	req, _ := http.NewRequest("POST", srv.URL+"/api/kicad/call?op="+op, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(r.Body)
	r.Body.Close()
	return r, string(b)
}

func hello(t *testing.T, srv *httptest.Server) string {
	r, err := http.Post(srv.URL+"/api/kicad/hello", "application/json", strings.NewReader(`{"kicad":"10.0.7"}`))
	if err != nil {
		t.Fatal(err)
	}
	var v struct{ Token string }
	_ = json.NewDecoder(r.Body).Decode(&v)
	r.Body.Close()
	if v.Token == "" {
		t.Fatal("no token")
	}
	return v.Token
}

func TestKicadOfflineWithoutBridge(t *testing.T) {
	srv, _ := kicadServer(t)
	r, body := call(t, srv, "doc", "{}", nil)
	if r.StatusCode != 503 || !strings.Contains(body, `"offline"`) {
		t.Fatalf("want 503 offline, got %d %s", r.StatusCode, body)
	}
}

func TestKicadRoundTrip(t *testing.T) {
	srv, _ := kicadServer(t)
	tok := hello(t, srv)

	// 桥：取一个请求，回复二进制
	go func() {
		r, err := http.Get(srv.URL + "/api/kicad/next?wait=5000&token=" + tok)
		if err != nil {
			return
		}
		var list []struct {
			ID   int
			Op   string
			Args json.RawMessage
		}
		_ = json.NewDecoder(r.Body).Decode(&list)
		r.Body.Close()
		for _, c := range list {
			body := "zip:" + c.Op + ":" + string(c.Args)
			_, _ = http.Post(srv.URL+"/api/kicad/reply?token="+tok+"&id="+itoa(c.ID), "application/zip", strings.NewReader(body))
		}
	}()

	r, body := call(t, srv, "gerber", `{"x":1}`, nil)
	if r.StatusCode != 200 || body != `zip:gerber:{"x":1}` || r.Header.Get("Content-Type") != "application/zip" {
		t.Fatalf("got %d %q %q", r.StatusCode, body, r.Header.Get("Content-Type"))
	}
}

func TestKicadNewBridgeReplacesOld(t *testing.T) {
	srv, _ := kicadServer(t)
	old := hello(t, srv)
	_ = hello(t, srv)
	r, err := http.Get(srv.URL + "/api/kicad/next?wait=0&token=" + old)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 409 {
		t.Fatalf("old bridge should get 409, got %d", r.StatusCode)
	}
}

func TestKicadRejectsCrossOriginAndForeignHost(t *testing.T) {
	srv, _ := kicadServer(t)
	_ = hello(t, srv)
	r, _ := call(t, srv, "read", "{}", map[string]string{"Origin": "https://evil.example"})
	if r.StatusCode != 403 {
		t.Fatalf("cross-origin should be 403, got %d", r.StatusCode)
	}
	req, _ := http.NewRequest("POST", srv.URL+"/api/kicad/call?op=read", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	req.Host = "evil.example:5190" // DNS 重绑定
	r2, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	r2.Body.Close()
	if r2.StatusCode != 403 {
		t.Fatalf("foreign Host should be 403, got %d", r2.StatusCode)
	}
	// 跨域常见的“简单请求”（text/plain）也不行
	r3, err := http.Post(srv.URL+"/api/kicad/call?op=select", "text/plain", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	r3.Body.Close()
	if r3.StatusCode != 403 {
		t.Fatalf("text/plain should be 403, got %d", r3.StatusCode)
	}
}

func TestKicadBridgeActiveExpires(t *testing.T) {
	_, h := kicadServer(t)
	if h.active() {
		t.Fatal("no bridge yet")
	}
	h.token, h.seen = "x", time.Now()
	if !h.active() {
		t.Fatal("bridge just seen")
	}
	h.seen = time.Now().Add(-kicadBridgeTTL - time.Second)
	if h.active() {
		t.Fatal("bridge expired")
	}
}

func itoa(n int) string { return strconv.Itoa(n) }
