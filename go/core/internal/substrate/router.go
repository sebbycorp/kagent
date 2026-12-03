package substrate

import (
	"bufio"
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"

	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"

	configv1 "github.com/kagent-dev/kagent/go/api/gen/kagent/config/v1"
)

// RouterTransport uses the same trust bundle and rotating client certificate as
// ate-api for actor ingress, including A2A and sandbox guest calls.
func RouterTransport(cfg *configv1.SubstrateConfig) (string, credentials.TransportCredentials, error) {
	router, err := url.Parse(cfg.GetRouterUrl())
	if err != nil || router.Host == "" {
		return "", nil, fmt.Errorf("invalid Substrate router URL %q", cfg.GetRouterUrl())
	}
	switch router.Scheme {
	case "http":
		return router.Host, insecure.NewCredentials(), nil
	case "https":
		tlsConfig, err := clientTLSConfig(cfg.GetCaFile(), cfg.GetClientCertFile())
		if err != nil {
			return "", nil, err
		}
		tlsConfig.ServerName = router.Hostname()
		return router.Host, credentials.NewTLS(tlsConfig), nil
	default:
		return "", nil, fmt.Errorf("substrate router URL must use http or https")
	}
}

// routerConnectPort is the Atenet router's CONNECT-TLS Service port. A caller
// reaches an Actor port other than its default by naming it in a CONNECT
// authority there; the router accepts only HTTP inside the tunnel.
const routerConnectPort = "8444"

// ActorPortDialer opens tunnels to Actor ports through the router's CONNECT
// listener, with the same trust bundle and client certificate as RouterTransport.
type ActorPortDialer struct {
	address string
	tls     *tls.Config
}

func NewActorPortDialer(cfg *configv1.SubstrateConfig) (*ActorPortDialer, error) {
	router, err := url.Parse(cfg.GetRouterUrl())
	if err != nil || router.Hostname() == "" {
		return nil, fmt.Errorf("invalid Substrate router URL %q", cfg.GetRouterUrl())
	}
	// The CONNECT listener has no plaintext equivalent of the https port.
	if router.Scheme != "https" {
		return nil, fmt.Errorf("actor port tunnels require an https Substrate router URL")
	}
	tlsConfig, err := clientTLSConfig(cfg.GetCaFile(), cfg.GetClientCertFile())
	if err != nil {
		return nil, err
	}
	tlsConfig.ServerName = router.Hostname()
	return &ActorPortDialer{address: net.JoinHostPort(router.Hostname(), routerConnectPort), tls: tlsConfig}, nil
}

// Dial returns a connection whose bytes reach port on the Actor that the
// ate-target-actor value in header selects. The router reads only the port
// from the authority; actorName, without its atespace, makes it a valid host.
func (d *ActorPortDialer) Dial(ctx context.Context, actorName string, port int, header http.Header) (net.Conn, error) {
	conn, err := (&tls.Dialer{Config: d.tls}).DialContext(ctx, "tcp", d.address)
	if err != nil {
		return nil, fmt.Errorf("dial Substrate router CONNECT listener: %w", err)
	}
	tunnel, err := connectTunnel(ctx, conn, net.JoinHostPort(actorName, strconv.Itoa(port)), header)
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	return tunnel, nil
}

// connectTunnel performs the CONNECT handshake on conn. Bytes the router sent
// after its response stay readable through the returned connection.
func connectTunnel(ctx context.Context, conn net.Conn, authority string, header http.Header) (net.Conn, error) {
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	request := &http.Request{Method: http.MethodConnect, URL: &url.URL{Host: authority}, Host: authority, Header: header}
	if err := request.Write(conn); err != nil {
		return nil, fmt.Errorf("write CONNECT request: %w", err)
	}
	reader := bufio.NewReader(conn)
	response, err := http.ReadResponse(reader, request)
	if err != nil {
		return nil, fmt.Errorf("read CONNECT response: %w", err)
	}
	if response.StatusCode != http.StatusOK {
		_ = response.Body.Close()
		return nil, fmt.Errorf("substrate router rejected CONNECT to %s: %s", authority, response.Status)
	}
	return &tunnelConn{Conn: conn, reader: reader}, nil
}

type tunnelConn struct {
	net.Conn
	reader *bufio.Reader
}

func (c *tunnelConn) Read(p []byte) (int, error) { return c.reader.Read(p) }
