// Origin: 2026-12-04, api/internal/netobservations had no tests (local 4090
// trial, 11-station/I43). Everything below stays on httptest servers and one
// loopback listener: no real network.
package netobservations

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"strings"
	"testing"
	"time"
)

// GetJSON sends a GET and decodes a 200 JSON body into the caller's value.
func TestGetJSONDecodesTheOKBodyIntoTheCallerValue(t *testing.T) {
	var method, path string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method, path = r.Method, r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"name":"api","ok":true,"latency_ms":12}`)
	}))
	defer srv.Close()

	var v struct {
		Name      string `json:"name"`
		OK        bool   `json:"ok"`
		LatencyMS int    `json:"latency_ms"`
	}
	if err := GetJSON(context.Background(), srv.Client(), srv.URL+"/health", &v); err != nil {
		t.Fatal(err)
	}
	if method != http.MethodGet {
		t.Errorf("method is %s, GetJSON must GET", method)
	}
	if path != "/health" {
		t.Errorf("path is %q, the URL path was not used", path)
	}
	if v.Name != "api" || !v.OK || v.LatencyMS != 12 {
		t.Errorf("decoded %+v from the JSON body", v)
	}
}

// Every non-200 status errors as "HTTP <code>" and never fills the target.
func TestGetJSONRefusesEveryNonOKStatus(t *testing.T) {
	tests := []struct {
		code     int
		noFollow bool
	}{
		{http.StatusNoContent, false},
		{http.StatusMovedPermanently, true},
		{http.StatusBadRequest, false},
		{http.StatusUnauthorized, false},
		{http.StatusNotFound, false},
		{http.StatusInternalServerError, false},
		{http.StatusServiceUnavailable, false},
	}
	for _, tt := range tests {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if tt.code == http.StatusMovedPermanently {
				w.Header().Set("Location", r.URL.Path)
			}
			w.WriteHeader(tt.code)
			if tt.code != http.StatusNoContent {
				fmt.Fprint(w, `{"ok":true}`)
			}
		}))
		client := srv.Client()
		if tt.noFollow {
			client = &http.Client{
				Transport:     srv.Client().Transport,
				CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
			}
		}
		var v struct {
			OK bool `json:"ok"`
		}
		err := GetJSON(context.Background(), client, srv.URL, &v)
		want := fmt.Sprintf("HTTP %d", tt.code)
		if err == nil || err.Error() != want {
			t.Errorf("status %d: error is %v, want %q", tt.code, err, want)
		}
		if v.OK {
			t.Errorf("status %d: the target was filled from a non-200 body", tt.code)
		}
		srv.Close()
	}
}

// A 200 whose body is not valid JSON fails in the decoder, not the status gate.
func TestGetJSONSurfacesDecoderErrorsOnABadBody(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{"plain text", "not json at all"},
		{"truncated", `{"ok":`},
		{"empty", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprint(w, tt.body)
			}))
			defer srv.Close()
			var v struct {
				OK bool `json:"ok"`
			}
			err := GetJSON(context.Background(), srv.Client(), srv.URL, &v)
			if err == nil {
				t.Fatal("a bad body was accepted")
			}
			if strings.HasPrefix(err.Error(), "HTTP ") {
				t.Errorf("error %q came from the status gate, not the decoder", err)
			}
		})
	}
}

// A canceled context aborts the request; a URL that fails to parse errors before any request.
func TestGetJSONHonoursContextAndRejectsUnparseableURL(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{}`)
	}))
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var v struct {
		OK bool `json:"ok"`
	}
	if err := GetJSON(ctx, srv.Client(), srv.URL, &v); !errors.Is(err, context.Canceled) {
		t.Errorf("canceled context: error is %v, want context.Canceled", err)
	}
	if err := GetJSON(context.Background(), srv.Client(), "http://exa mple.invalid/x", &v); err == nil {
		t.Error("a URL with a space in the host was accepted")
	}
}

// GetJSON streams a JSON body larger than 1 MiB, matching its unbounded-read comment.
func TestGetJSONReadsBodiesLargerThanOneMiB(t *testing.T) {
	nums := make([]int, 300000) // ~2 MB of JSON, over any hypothetical read cap
	for i := range nums {
		nums[i] = i
	}
	payload, err := json.Marshal(nums)
	if err != nil {
		t.Fatal(err)
	}
	if len(payload) <= 1<<20 {
		t.Fatalf("payload is %d bytes, the fixture is not over 1 MiB", len(payload))
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write(payload)
	}))
	defer srv.Close()

	var got []int
	if err := GetJSON(context.Background(), srv.Client(), srv.URL, &got); err != nil {
		t.Fatal(err)
	}
	if len(got) != len(nums) || got[len(got)-1] != nums[len(nums)-1] {
		t.Errorf("decoded %d numbers ending at %v, want all %d", len(got), last(got), len(nums))
	}
}

func last(s []int) int {
	if len(s) == 0 {
		return 0
	}
	return s[len(s)-1]
}

// DoAndClose hands back the response with its status and closes the body without draining it.
func TestDoAndCloseKeepsTheStatusAndClosesTheBodyUnread(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
		io.WriteString(w, strings.Repeat("x", 128*1024))
	}))
	defer srv.Close()

	req, err := http.NewRequest(http.MethodGet, srv.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := DoAndClose(srv.Client(), req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Errorf("status is %d, DoAndClose must pass the response status through", resp.StatusCode)
	}
	if _, err := resp.Body.Read(make([]byte, 1)); err == nil || !strings.Contains(err.Error(), "read on closed response body") {
		t.Errorf("reading after DoAndClose gave %v, the body was left open", err)
	}
}

// When client.Do fails after a response arrived (a refused redirect), both the response and the error come back.
func TestDoAndCloseReturnsResponseAndErrorTogether(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Location", r.URL.Path)
		w.WriteHeader(http.StatusFound)
	}))
	defer srv.Close()

	client := &http.Client{
		Transport: srv.Client().Transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return errors.New("no redirects")
		},
	}
	req, err := http.NewRequest(http.MethodGet, srv.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := DoAndClose(client, req)
	if err == nil {
		t.Fatal("a refused redirect returned no error")
	}
	if resp == nil {
		t.Fatalf("error %v came without the response that was already received", err)
	}
	if resp.StatusCode != http.StatusFound {
		t.Errorf("status is %d, want the 302 that arrived", resp.StatusCode)
	}
	resp.Body.Close()
}

// With no connection at all DoAndClose returns (nil, error).
func TestDoAndCloseSurfacesTransportErrorsWithNoResponse(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	url := srv.URL
	client := srv.Client()
	srv.Close()

	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := DoAndClose(client, req)
	if err == nil {
		t.Fatal("a dead server returned no error")
	}
	if resp != nil {
		t.Errorf("resp is %v, want nil with a transport error", resp)
	}
}

// DrainHTTP returns the status code after reading the body, and (0, err) when the transport fails.
func TestDrainHTTPReturnsStatusCodeOrError(t *testing.T) {
	tests := []struct {
		name    string
		code    int
		deadURL bool
	}{
		{"200", http.StatusOK, false},
		{"404", http.StatusNotFound, false},
		{"503", http.StatusServiceUnavailable, false},
		{"dead server", 0, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tt.code)
				io.WriteString(w, "body")
			}))
			url, client := srv.URL, srv.Client()
			if tt.deadURL {
				client = srv.Client()
				srv.Close()
			} else {
				defer srv.Close()
			}
			req, err := http.NewRequest(http.MethodGet, url, nil)
			if err != nil {
				t.Fatal(err)
			}
			code, err := DrainHTTP(client, req)
			if tt.deadURL {
				if err == nil || code != 0 {
					t.Errorf("dead server gave (%d, %v), want (0, error)", code, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if code != tt.code {
				t.Errorf("code is %d, want %d", code, tt.code)
			}
		})
	}
}

// A second request reuses the first connection only if DrainHTTP read the whole (over-4 KiB) body.
func TestDrainHTTPDrainsTheBodySoTheConnectionIsReused(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, strings.Repeat("y", 128*1024)) // over the transport's reuse buffer
	}))
	defer srv.Close()

	client := srv.Client()
	req, err := http.NewRequest(http.MethodGet, srv.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	if code, err := DrainHTTP(client, req); err != nil || code != http.StatusOK {
		t.Fatalf("first call gave (%d, %v)", code, err)
	}

	reused := false
	trace := &httptrace.ClientTrace{GotConn: func(i httptrace.GotConnInfo) { reused = reused || i.Reused }}
	ctx := httptrace.WithClientTrace(context.Background(), trace)
	for i := 0; i < 20 && !reused; i++ { // the pool returns the connection asynchronously
		req2, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := DrainHTTP(client, req2); err != nil {
			t.Fatal(err)
		}
		if !reused {
			time.Sleep(10 * time.Millisecond)
		}
	}
	if !reused {
		t.Error("the 128 KiB body was not drained: the connection was thrown away")
	}
}

// A successful DialTCP reaches the listener and closes the connection from its side.
func TestDialTCPOpensThenClosesALoopbackConnection(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()

	closed := make(chan error, 1)
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			closed <- err
			return
		}
		defer conn.Close()
		_, err = io.Copy(io.Discard, conn) // returns only when the client half-closes
		closed <- err
	}()

	if err := DialTCP(context.Background(), ln.Addr().String(), 2*time.Second); err != nil {
		t.Fatalf("open port: %v", err)
	}
	select {
	case err := <-closed:
		if err != nil {
			t.Fatalf("server side saw %v, DialTCP must close what it dialled", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the server never saw the connection close")
	}
}

// A closed port and a canceled context both make DialTCP fail.
func TestDialTCPFailsOnClosedPortAndCanceledContext(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	live := ln.Addr().String()
	dead := ln.Addr().String()
	ln.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	tests := []struct {
		name string
		ctx  context.Context
		addr string
		want error
	}{
		{"closed port", context.Background(), dead, nil},
		{"canceled context", ctx, live, context.Canceled},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := DialTCP(tt.ctx, tt.addr, 2*time.Second)
			if err == nil {
				t.Fatal("a failing dial returned no error")
			}
			if tt.want != nil && !errors.Is(err, tt.want) {
				t.Errorf("error is %v, want %v", err, tt.want)
			}
		})
	}
}

// ClassifyHTTP names and describes every status, with the fail boundary at 400 and the special 503.
func TestClassifyHTTPLabelsEveryCodeRange(t *testing.T) {
	tests := []struct {
		code       int
		wantState  string
		wantDetail string
	}{
		{200, "ok", "HTTP 200"},
		{503, "degraded", "HTTP 503 (service starting or degraded)"},
		{400, "fail", "HTTP 400"},
		{401, "fail", "HTTP 401"},
		{404, "fail", "HTTP 404"},
		{429, "fail", "HTTP 429"},
		{499, "fail", "HTTP 499"},
		{500, "fail", "HTTP 500"},
		{502, "fail", "HTTP 502"},
		{504, "fail", "HTTP 504"},
		{599, "fail", "HTTP 599"},
		{0, "unknown", "HTTP 0"},
		{100, "unknown", "HTTP 100"},
		{199, "unknown", "HTTP 199"},
		{201, "unknown", "HTTP 201"},
		{204, "unknown", "HTTP 204"},
		{301, "unknown", "HTTP 301"},
		{399, "unknown", "HTTP 399"},
	}
	for _, tt := range tests {
		state, detail := ClassifyHTTP(tt.code)
		if state != tt.wantState || detail != tt.wantDetail {
			t.Errorf("ClassifyHTTP(%d) = (%q, %q), want (%q, %q)",
				tt.code, state, detail, tt.wantState, tt.wantDetail)
		}
	}
}
