import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import RFB from "@novnc/novnc";
import type { ViewerEvent } from "./desktopStatus";

/**
 * How long the handshake may take before it is called a failure.
 *
 * noVNC has no connect timeout of its own, and a proxy that accepts the request but
 * never upgrades it leaves the socket open and silent: without this the page would
 * say "Connecting" for as long as the tab stayed open.
 */
const CONNECT_TIMEOUT_MS = 20_000;

/** What the session can ask of a live connection, without holding the RFB object. */
export interface DesktopViewerHandle {
  /**
   * Puts text on the desktop's clipboard. It is not typed anywhere: the person
   * pastes it inside the desktop themselves.
   *
   * @returns false when there is no connection to send it over.
   */
  pasteText(text: string): boolean;
}

/**
 * One RFB connection, drawn into a box that fills its parent.
 *
 * The only module that imports noVNC, and loaded lazily for that reason (see
 * `DesktopSession`): the client is a few hundred kilobytes nobody needs until they
 * open a desktop, and its entry module uses top-level await, which is fine in a
 * chunk of its own.
 *
 * One mount is one connection. There is no reconnect in here — the parent remounts
 * this with a new `key` — so the cleanup below is the whole lifecycle: whatever
 * removes this component disconnects it.
 */
export default function DesktopViewer({
  url,
  viewOnly,
  onEvent,
  onClipboard,
  ref,
}: {
  /** Absolute `ws:`/`wss:` address of the controller's VNC relay. */
  url: string;
  /** Show the screen without sending this person's mouse or keyboard. */
  viewOnly: boolean;
  onEvent: (event: ViewerEvent) => void;
  /** Text was copied inside the desktop. */
  onClipboard: (text: string) => void;
  ref?: Ref<DesktopViewerHandle>;
}) {
  const screen = useRef<HTMLDivElement>(null);
  // Read through a ref so a parent re-rendering with a new callback does not tear
  // the connection down and open another.
  const report = useRef(onEvent);
  const reportClipboard = useRef(onClipboard);
  // The same, for the mode: changing it must flip a flag on the connection there
  // is, not open a new one.
  const wantsViewOnly = useRef(viewOnly);
  const connection = useRef<RFB | null>(null);
  const isConnected = useRef(false);
  useImperativeHandle(
    ref,
    () => ({
      pasteText(text) {
        if (!connection.current || !isConnected.current) return false;
        connection.current.clipboardPasteFrom(text);
        return true;
      },
    }),
    [],
  );
  useEffect(() => {
    report.current = onEvent;
    reportClipboard.current = onClipboard;
  }, [onEvent, onClipboard]);
  useEffect(() => {
    wantsViewOnly.current = viewOnly;
    if (connection.current) connection.current.viewOnly = viewOnly;
  }, [viewOnly]);

  useEffect(() => {
    const target = screen.current;
    if (!target) return;

    // Events from a connection this effect has already given up on are dropped:
    // `disconnect()` is asynchronous, and under StrictMode the first mount's
    // "disconnected" would otherwise land on the second mount's status.
    let current = true;
    const emit = (event: ViewerEvent) => {
      if (current) report.current(event);
    };

    let rfb: RFB;
    try {
      // `binary` is the subprotocol websockify speaks, and the relay with it. No
      // credentials: the desktop has no VNC password, the controller is the gate.
      rfb = new RFB(target, url, { wsProtocols: ["binary"] });
    } catch (cause) {
      emit({ type: "refused", reason: cause instanceof Error ? cause.message : String(cause) });
      return;
    }

    // Fit the remote screen to this box. noVNC watches the box itself with a
    // ResizeObserver, so a window resize or entering fullscreen re-fits with no
    // help from here.
    rfb.scaleViewport = true;
    // Never ask the server to change resolution: x11vnc does not resize the X
    // display, and asking only produces a session that ignores the request.
    rfb.resizeSession = false;
    rfb.background = "transparent";
    rfb.viewOnly = wantsViewOnly.current;
    connection.current = rfb;

    // Reported as the socket closing before it connected, which is what it amounts
    // to; the parent then unmounts this, and the cleanup below closes the socket.
    const timeout = window.setTimeout(() => emit({ type: "disconnected", clean: false }), CONNECT_TIMEOUT_MS);

    rfb.addEventListener("connect", () => {
      window.clearTimeout(timeout);
      isConnected.current = true;
      emit({ type: "connected" });
      rfb.focus();
    });
    // The VNC server mirrors the X clipboard, so this fires when something is
    // copied inside the desktop.
    rfb.addEventListener("clipboard", (event) => {
      if (current) reportClipboard.current(event.detail.text);
    });
    rfb.addEventListener("disconnect", (event) => {
      window.clearTimeout(timeout);
      isConnected.current = false;
      emit({ type: "disconnected", clean: event.detail.clean });
    });
    rfb.addEventListener("securityfailure", (event) => {
      emit({
        type: "refused",
        reason: `The desktop refused the connection${event.detail.reason ? `: ${event.detail.reason}` : "."}`,
      });
    });
    rfb.addEventListener("credentialsrequired", () => {
      emit({
        type: "refused",
        reason: "The desktop asked for a password. Sandbox desktops are expected to have none, so this page cannot supply one.",
      });
      rfb.disconnect();
    });

    return () => {
      current = false;
      isConnected.current = false;
      connection.current = null;
      window.clearTimeout(timeout);
      try {
        rfb.disconnect();
      } catch {
        // Already disconnected, which is the state this was after.
      }
    };
  }, [url]);

  return (
    <div
      ref={screen}
      data-testid="sandbox-desktop-screen"
      css={{ position: "absolute", inset: 0, overflow: "hidden" }}
    />
  );
}
