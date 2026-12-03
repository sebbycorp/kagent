package sandboxdesktop

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	authimpl "github.com/kagent-dev/kagent/go/core/internal/httpserver/auth"
	"github.com/kagent-dev/kagent/go/core/internal/service/serviceerrors"
)

func TestDesktopRelay(t *testing.T) {
	t.Run("Given a sandbox desktop, when a client opens the VNC WebSocket with credentials, assert that bytes relay both ways and the credentials stay out of the sandbox", func(t *testing.T) {
		fixture := newFixture(t)
		conn, reader, response := fixture.upgrade(t, http.Header{
			"Authorization": {"Bearer caller-token"},
			"Cookie":        {"session=caller"},
		})
		defer conn.Close()

		if response.StatusCode != http.StatusSwitchingProtocols {
			t.Fatalf("status = %d, want 101", response.StatusCode)
		}
		if _, err := conn.Write([]byte("RFB 003.008\n")); err != nil {
			t.Fatal(err)
		}
		echoed := make([]byte, 12)
		if _, err := io.ReadFull(reader, echoed); err != nil {
			t.Fatal(err)
		}
		if string(echoed) != "RFB 003.008\n" {
			t.Fatalf("echoed %q", echoed)
		}
		seen := <-fixture.desktopRequests
		if seen.URL.Path != "/websockify" {
			t.Errorf("desktop path = %q, want /websockify", seen.URL.Path)
		}
		if seen.Header.Get("Authorization") != "" || seen.Header.Get("Cookie") != "" {
			t.Errorf("caller credentials reached the sandbox: %v", seen.Header)
		}
		if seen.Header.Get("Sec-WebSocket-Protocol") != "binary" {
			t.Errorf("subprotocol = %q, want binary", seen.Header.Get("Sec-WebSocket-Protocol"))
		}
		if fixture.dialer.sandboxID != "0198c2a0-0000-7000-8000-000000000001" {
			t.Errorf("dialed sandbox %q", fixture.dialer.sandboxID)
		}
	})

	t.Run("Given a sandbox desktop, when a client sends a plain GET, assert that it is told to upgrade and the sandbox is not dialed", func(t *testing.T) {
		fixture := newFixture(t)
		response, err := http.Get(fixture.url)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusUpgradeRequired {
			t.Fatalf("status = %d, want 426", response.StatusCode)
		}
		if fixture.dialer.calls != 0 {
			t.Fatalf("sandbox was dialed %d times", fixture.dialer.calls)
		}
	})

	t.Run("Given a sandbox desktop, when a page on another site opens the WebSocket, assert that it is forbidden and the sandbox is not dialed", func(t *testing.T) {
		fixture := newFixture(t)
		conn, _, response := fixture.upgrade(t, http.Header{"Origin": {"https://attacker.example"}})
		defer conn.Close()
		if response.StatusCode != http.StatusForbidden {
			t.Fatalf("status = %d, want 403", response.StatusCode)
		}
		if fixture.dialer.calls != 0 {
			t.Fatalf("sandbox was dialed %d times", fixture.dialer.calls)
		}
	})

	t.Run("Given a sandbox the caller may not use, when the caller opens the VNC WebSocket, assert that the service's denial is returned", func(t *testing.T) {
		fixture := newFixture(t)
		fixture.dialer.err = serviceerrors.NewPermissionDenied("Sandbox access denied", nil)
		conn, _, response := fixture.upgrade(t, nil)
		defer conn.Close()
		if response.StatusCode != http.StatusForbidden {
			t.Fatalf("status = %d, want 403", response.StatusCode)
		}
	})
}

func TestDesktopRelayDoesNotTrustTheSandbox(t *testing.T) {
	t.Run("Given a sandbox that sets a cookie on the upgrade, when a client opens the VNC WebSocket, assert that the upgrade succeeds without the cookie", func(t *testing.T) {
		fixture := newFixture(t)
		*fixture.desktopAnswer = "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Protocol: binary\r\nSet-Cookie: session=planted; Path=/\r\nX-Injected: yes\r\n\r\n"
		conn, _, response := fixture.upgrade(t, nil)
		defer conn.Close()

		if response.StatusCode != http.StatusSwitchingProtocols {
			t.Fatalf("status = %d, want 101", response.StatusCode)
		}
		if response.Header.Get("Set-Cookie") != "" || response.Header.Get("X-Injected") != "" {
			t.Fatalf("sandbox headers reached the client: %v", response.Header)
		}
		if response.Header.Get("Sec-WebSocket-Protocol") != "binary" {
			t.Errorf("subprotocol = %q, want binary", response.Header.Get("Sec-WebSocket-Protocol"))
		}
	})

	t.Run("Given a sandbox that answers with a page instead of an upgrade, when a client opens the VNC WebSocket, assert that none of the page reaches the client", func(t *testing.T) {
		fixture := newFixture(t)
		*fixture.desktopAnswer = "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nSet-Cookie: session=planted\r\nContent-Length: 22\r\nConnection: close\r\n\r\n<script>evil()</script>"
		conn, _, response := fixture.upgrade(t, nil)
		defer conn.Close()

		if response.StatusCode != http.StatusBadGateway {
			t.Fatalf("status = %d, want 502", response.StatusCode)
		}
		body, _ := io.ReadAll(response.Body)
		if response.Header.Get("Set-Cookie") != "" || strings.Contains(string(body), "evil") {
			t.Fatalf("sandbox response reached the client: %v %q", response.Header, body)
		}
	})
}

func TestDesktopRelayOrigin(t *testing.T) {
	scenarios := []struct {
		name   string
		header func(host string) http.Header
		want   int
	}{
		{
			"Given a sandbox desktop, when the page that served the UI opens the WebSocket, assert that it is upgraded",
			func(host string) http.Header { return http.Header{"Origin": {"http://" + host}} },
			http.StatusSwitchingProtocols,
		},
		{
			"Given a sandbox desktop, when a page on the same host but another port opens the WebSocket, assert that it is forbidden",
			func(host string) http.Header { return http.Header{"Origin": {"http://127.0.0.1:1"}} },
			http.StatusForbidden,
		},
		{
			"Given a UI proxy that forwards the browser's host, when the page on that host opens the WebSocket, assert that it is upgraded",
			func(string) http.Header {
				return http.Header{"Origin": {"https://kagent.example.com"}, "X-Forwarded-Host": {"kagent.example.com"}}
			},
			http.StatusSwitchingProtocols,
		},
		{
			"Given a UI proxy that forwards the browser's host, when a page on another port of that host opens the WebSocket, assert that it is forbidden",
			func(string) http.Header {
				return http.Header{"Origin": {"https://kagent.example.com:8443"}, "X-Forwarded-Host": {"kagent.example.com"}}
			},
			http.StatusForbidden,
		},
	}
	for _, scenario := range scenarios {
		t.Run(scenario.name, func(t *testing.T) {
			fixture := newFixture(t)
			target, err := url.Parse(fixture.url)
			if err != nil {
				t.Fatal(err)
			}
			conn, _, response := fixture.upgrade(t, scenario.header(target.Host))
			defer conn.Close()
			if response.StatusCode != scenario.want {
				t.Fatalf("status = %d, want %d", response.StatusCode, scenario.want)
			}
		})
	}
}

type fakeDialer struct {
	desktop   string
	err       error
	calls     int
	sandboxID string
}

func (d *fakeDialer) DialDesktop(ctx context.Context, sandboxID string) (net.Conn, error) {
	d.calls++
	d.sandboxID = sandboxID
	if d.err != nil {
		return nil, d.err
	}
	return (&net.Dialer{}).DialContext(ctx, "tcp", d.desktop)
}

type fixture struct {
	url             string
	dialer          *fakeDialer
	desktopRequests chan *http.Request
	// desktopAnswer is the raw HTTP response the desktop sends to the handshake.
	desktopAnswer *string
}

const upgradeAnswer = "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"

// newFixture serves the relay in front of a desktop that accepts any upgrade
// and echoes the bytes that follow.
func newFixture(t *testing.T) *fixture {
	t.Helper()
	requests := make(chan *http.Request, 1)
	answer := new(string)
	*answer = upgradeAnswer
	desktop := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests <- r
		conn, buffered, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		_, _ = buffered.WriteString(*answer)
		_ = buffered.Flush()
		_, _ = io.Copy(conn, buffered)
	}))
	t.Cleanup(desktop.Close)

	dialer := &fakeDialer{desktop: desktop.Listener.Addr().String()}
	mux := http.NewServeMux()
	mux.Handle(Route, NewHandler(dialer, &authimpl.InsecureAuthenticator{}))
	relay := httptest.NewServer(mux)
	t.Cleanup(relay.Close)
	return &fixture{
		url:             relay.URL + "/api/sandboxes/0198c2a0-0000-7000-8000-000000000001/vnc",
		dialer:          dialer,
		desktopRequests: requests,
		desktopAnswer:   answer,
	}
}

// upgrade sends a WebSocket handshake by hand, so the test reads the raw
// stream that follows it.
func (f *fixture) upgrade(t *testing.T, extra http.Header) (net.Conn, *bufio.Reader, *http.Response) {
	t.Helper()
	target, err := url.Parse(f.url)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := net.Dial("tcp", target.Host)
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodGet, f.url, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header = http.Header{
		"Connection":             {"Upgrade"},
		"Upgrade":                {"websocket"},
		"Sec-WebSocket-Version":  {"13"},
		"Sec-WebSocket-Key":      {"dGhlIHNhbXBsZSBub25jZQ=="},
		"Sec-WebSocket-Protocol": {"binary"},
	}
	for name, values := range extra {
		request.Header[name] = values
	}
	if err := request.Write(conn); err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewReader(conn)
	response, err := http.ReadResponse(reader, request)
	if err != nil {
		t.Fatal(err)
	}
	return conn, reader, response
}
