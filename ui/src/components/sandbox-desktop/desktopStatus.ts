/** Where a desktop session is, in the terms the page shows. */
export type DesktopStatus =
  /** The start script is running inside the sandbox. */
  | { phase: "starting" }
  /** The WebSocket is opening, or the RFB handshake is under way. */
  | { phase: "connecting" }
  | { phase: "connected" }
  /** Ended, by the reader or by the far side. `message` says which when it matters. */
  | { phase: "disconnected"; message?: string }
  /** Never got as far as a picture. */
  | { phase: "failed"; message: string };

/** What the viewer reports back about its one connection. */
export type ViewerEvent =
  | { type: "connected" }
  /** `clean` is noVNC's: false when the socket dropped rather than closed. */
  | { type: "disconnected"; clean: boolean }
  | { type: "refused"; reason: string };

/**
 * A browser hides the HTTP status of a failed WebSocket upgrade, so 409 (sandbox not
 * ready), 502 (desktop not listening) and 403/404 all arrive as the same closed
 * socket. This says what can be said without knowing which.
 */
export const CONNECT_FAILED_MESSAGE =
  "Could not connect to the desktop. Is the desktop started? The sandbox may also have " +
  "been suspended or expired, or you may not have access to it. Reconnect starts the desktop again and retries.";

/**
 * The status after a viewer event.
 *
 * The one judgement in here: a socket that closes before it ever connected is a
 * failure to connect, while the same event after a picture was showing is a
 * disconnection. noVNC reports both as `disconnect`.
 */
export function statusAfter(current: DesktopStatus, event: ViewerEvent): DesktopStatus {
  switch (event.type) {
    case "connected":
      return { phase: "connected" };
    case "refused":
      return { phase: "failed", message: event.reason };
    case "disconnected":
      // A refusal is followed by the socket closing; the reason already on screen
      // is the more useful of the two.
      if (current.phase === "failed") return current;
      if (current.phase !== "connected") return { phase: "failed", message: CONNECT_FAILED_MESSAGE };
      return event.clean
        ? { phase: "disconnected" }
        : { phase: "disconnected", message: "The connection to the desktop was lost." };
  }
}
