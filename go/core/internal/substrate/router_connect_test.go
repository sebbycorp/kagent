package substrate

import (
	"bufio"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
)

func TestConnectTunnel(t *testing.T) {
	t.Run("Given a router that accepts the tunnel, when a caller connects to an actor port, assert that the route is sent and later bytes reach the actor", func(t *testing.T) {
		client, router := net.Pipe()
		defer client.Close()
		requests := make(chan *http.Request, 1)
		go func() {
			defer router.Close()
			reader := bufio.NewReader(router)
			request, err := http.ReadRequest(reader)
			if err != nil {
				return
			}
			requests <- request
			// The first actor bytes share a write with the response, as a proxy may send them.
			_, _ = io.WriteString(router, "HTTP/1.1 200 Connection established\r\n\r\nhello")
			_, _ = io.Copy(router, reader)
		}()

		tunnel, err := connectTunnel(t.Context(), client, "session-abc:6080", http.Header{"Ate-Target-Actor": {"team/session-abc"}})
		if err != nil {
			t.Fatal(err)
		}
		request := <-requests
		if request.Method != http.MethodConnect || request.Host != "session-abc:6080" {
			t.Errorf("router saw %s %s", request.Method, request.Host)
		}
		if request.Header.Get("ate-target-actor") != "team/session-abc" {
			t.Errorf("actor route = %q", request.Header.Get("ate-target-actor"))
		}
		greeting := make([]byte, 5)
		if _, err := io.ReadFull(tunnel, greeting); err != nil || string(greeting) != "hello" {
			t.Fatalf("read %q, %v", greeting, err)
		}
		if _, err := tunnel.Write([]byte("ping")); err != nil {
			t.Fatal(err)
		}
		echoed := make([]byte, 4)
		if _, err := io.ReadFull(tunnel, echoed); err != nil || string(echoed) != "ping" {
			t.Fatalf("echo %q, %v", echoed, err)
		}
	})

	t.Run("Given a router that refuses the tunnel, when a caller connects to an actor port, assert that the refusal is returned as an error", func(t *testing.T) {
		client, router := net.Pipe()
		defer client.Close()
		go func() {
			defer router.Close()
			if _, err := http.ReadRequest(bufio.NewReader(router)); err != nil {
				return
			}
			_, _ = io.WriteString(router, "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
		}()

		_, err := connectTunnel(t.Context(), client, "session-abc:6080", http.Header{})
		if err == nil || !strings.Contains(err.Error(), "403") {
			t.Fatalf("error = %v, want the router's 403", err)
		}
	})
}
