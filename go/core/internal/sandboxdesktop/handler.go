// Package sandboxdesktop relays a browser's VNC WebSocket to the desktop
// running inside a standalone sandbox.
package sandboxdesktop

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/kagent-dev/kagent/go/core/internal/service/serviceerrors"
	"github.com/kagent-dev/kagent/go/core/pkg/auth"
	"github.com/kagent-dev/kagent/go/pkg/logging"
)

// Route is the pattern to register the handler under. The /api prefix is the
// one the UI's nginx already forwards with WebSocket upgrade headers.
const Route = "GET /api/sandboxes/{id}/vnc"

// guestPath is where websockify accepts the VNC WebSocket in the sandbox.
const guestPath = "/websockify"

// Dialer authorizes the caller for one sandbox and connects to its desktop.
type Dialer interface {
	DialDesktop(ctx context.Context, sandboxID string) (net.Conn, error)
}

// returnedHeaders are the only response headers the browser receives from the
// sandbox. The workload is untrusted and answers on this application's origin,
// so it must not be able to set cookies or any other header there.
var returnedHeaders = []string{
	"Connection",
	"Upgrade",
	"Sec-WebSocket-Accept",
	"Sec-WebSocket-Protocol",
	"Sec-WebSocket-Extensions",
}

// errNotUpgraded is a sandbox answer that is not a WebSocket upgrade.
var errNotUpgraded = errors.New("sandbox desktop did not upgrade the connection")

// forwardedHeaders are the only request headers the sandbox receives. The
// workload is untrusted, so the caller's credentials and cookies stop here.
var forwardedHeaders = []string{
	"Connection",
	"Upgrade",
	"Sec-WebSocket-Key",
	"Sec-WebSocket-Version",
	"Sec-WebSocket-Protocol",
	"Sec-WebSocket-Extensions",
}

// NewHandler serves one desktop session per WebSocket. It is not wrapped in a
// request span: a session lasts as long as the sandbox does.
func NewHandler(sandboxes Dialer, authenticator auth.AuthProvider) http.Handler {
	return auth.AuthnMiddleware(authenticator)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isWebSocketUpgrade(r) {
			w.Header().Set("Upgrade", "websocket")
			http.Error(w, "The sandbox desktop is a WebSocket endpoint", http.StatusUpgradeRequired)
			return
		}
		// Browsers attach ambient credentials to cross-site WebSockets, and
		// the same-origin policy does not apply to them.
		if !sameOrigin(r) {
			http.Error(w, http.StatusText(http.StatusForbidden), http.StatusForbidden)
			return
		}
		conn, err := sandboxes.DialDesktop(r.Context(), r.PathValue("id"))
		if err != nil {
			logging.FromContext(r.Context()).WarnContext(r.Context(), "sandbox desktop is unreachable", "sandbox_id", r.PathValue("id"), "error", err)
			http.Error(w, serviceerrors.MessageOf(err), statusOf(err))
			return
		}
		defer conn.Close()
		relay(conn).ServeHTTP(w, r)
	}))
}

// relay proxies exactly one request over conn, then the upgraded byte stream.
func relay(conn net.Conn) *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Rewrite: func(request *httputil.ProxyRequest) {
			request.Out.URL = &url.URL{Scheme: "http", Host: "sandbox-desktop", Path: guestPath}
			request.Out.Host = request.Out.URL.Host
			header := http.Header{}
			for _, name := range forwardedHeaders {
				if values := request.Out.Header.Values(name); len(values) > 0 {
					header[http.CanonicalHeaderKey(name)] = values
				}
			}
			request.Out.Header = header
		},
		Transport: &http.Transport{
			DialContext:       func(context.Context, string, string) (net.Conn, error) { return conn, nil },
			DisableKeepAlives: true,
		},
		// Only an upgrade is passed on, with allowlisted headers. Anything else
		// the sandbox says, body included, is replaced by the error below.
		ModifyResponse: func(response *http.Response) error {
			if response.StatusCode != http.StatusSwitchingProtocols {
				return errNotUpgraded
			}
			header := http.Header{}
			for _, name := range returnedHeaders {
				if values := response.Header.Values(name); len(values) > 0 {
					header[http.CanonicalHeaderKey(name)] = values
				}
			}
			response.Header = header
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			logging.FromContext(r.Context()).WarnContext(r.Context(), "sandbox desktop relay failed", "error", err)
			http.Error(w, "The sandbox desktop did not answer; start it in the sandbox first", http.StatusBadGateway)
		},
	}
}

func isWebSocketUpgrade(r *http.Request) bool {
	return headerHasToken(r.Header, "Connection", "upgrade") && headerHasToken(r.Header, "Upgrade", "websocket")
}

func headerHasToken(header http.Header, name, token string) bool {
	for _, value := range header.Values(name) {
		for part := range strings.SplitSeq(value, ",") {
			if strings.EqualFold(strings.TrimSpace(part), token) {
				return true
			}
		}
	}
	return false
}

// sameOrigin accepts a request with no Origin, which is not a browser, and one
// whose Origin names the host and port the browser sent the request to. Behind
// the UI's nginx that is X-Forwarded-Host, which carries the browser's own Host
// header; reaching the controller directly it is the request's Host. A browser
// cannot set either on a WebSocket, so a page on another origin cannot match.
func sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return false
	}
	target := r.Host
	if forwarded := r.Header.Get("X-Forwarded-Host"); forwarded != "" {
		target = forwarded
	}
	return strings.EqualFold(hostPort(parsed.Host, parsed.Scheme), hostPort(target, parsed.Scheme))
}

// hostPort returns host with an explicit port, using the scheme's default when
// none is given, so "example.com" and "example.com:443" compare equal for https.
func hostPort(host, scheme string) string {
	if _, _, err := net.SplitHostPort(host); err == nil {
		return host
	}
	port := "80"
	if scheme == "https" {
		port = "443"
	}
	return net.JoinHostPort(strings.Trim(host, "[]"), port)
}

func statusOf(err error) int {
	switch serviceerrors.CodeOf(err) {
	case serviceerrors.CodeInvalidArgument:
		return http.StatusBadRequest
	case serviceerrors.CodeUnauthenticated:
		return http.StatusUnauthorized
	case serviceerrors.CodePermissionDenied:
		return http.StatusForbidden
	case serviceerrors.CodeNotFound:
		return http.StatusNotFound
	case serviceerrors.CodeFailedPrecondition, serviceerrors.CodeAborted:
		return http.StatusConflict
	case serviceerrors.CodeUnavailable:
		return http.StatusBadGateway
	default:
		return http.StatusInternalServerError
	}
}
