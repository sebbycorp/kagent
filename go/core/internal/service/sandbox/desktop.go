package sandbox

import (
	"context"
	"net"
	"time"

	"github.com/kagent-dev/kagent/go/core/internal/service/serviceerrors"
	"github.com/kagent-dev/kagent/go/core/internal/substrate"
	"github.com/kagent-dev/kagent/go/core/pkg/auth"
)

// DesktopPort is where a desktop-capable tools image serves its VNC WebSocket
// endpoint. The port is fixed so a caller cannot use the desktop route to reach
// other listeners in the sandbox.
const DesktopPort = 6080

// DialDesktop returns a connection to the sandbox's desktop port that speaks
// HTTP, for one WebSocket session. The caller needs the access that starting a
// process needs, because a desktop session controls the sandbox interactively.
// The connection stops carrying data when the sandbox expires.
func (s *Service) DialDesktop(ctx context.Context, sandboxID string) (net.Conn, error) {
	instance, revision, err := s.guestTarget(ctx, sandboxID, auth.VerbUpdate)
	if err != nil {
		return nil, err
	}
	guests := s.config.Guests
	if guests.ports == nil {
		return nil, serviceerrors.NewUnavailable("Sandbox desktop access is not available on this installation", guests.portsErr)
	}
	header, err := guests.headers(ctx, instance, revision)
	if err != nil {
		return nil, err
	}
	dialCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	conn, err := guests.ports.Dial(dialCtx, substrate.ActorName(instance.Id), DesktopPort, header)
	if err != nil {
		return nil, serviceerrors.NewUnavailable("Cannot reach the sandbox desktop", err)
	}
	if err := conn.SetDeadline(instance.ExpiresAt.AsTime()); err != nil {
		_ = conn.Close()
		return nil, serviceerrors.NewUnavailable("Cannot reach the sandbox desktop", err)
	}
	return conn, nil
}
