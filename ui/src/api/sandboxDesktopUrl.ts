/**
 * Where a sandbox's desktop is reached.
 *
 * Not an operation, and not gRPC: the controller relays the sandbox's VNC server as
 * a WebSocket carrying RFB in binary frames — what websockify does — so a stock
 * noVNC client connects to it directly. It hangs off the same root as every other
 * call, which is why this reads `grpcBaseUrl()` rather than rebuilding it: a
 * deployment that re-points the API moves the desktop with it.
 *
 * A browser cannot put headers on a WebSocket handshake, so this endpoint is
 * authenticated by the same-origin session cookie and by nothing a
 * `registerAuthTokenSource` supplies.
 */

import { grpcBaseUrl } from "./transport";

/**
 * The absolute `ws:`/`wss:` address of one sandbox's desktop.
 *
 * `WebSocket` accepts neither a relative URL (in every browser) nor an `http:`
 * one, and the API root is `/api` by default — so it is resolved against the page
 * and its scheme swapped, keeping TLS when the page has it.
 *
 * @param apiBase the API root: absolute, or relative to the page.
 * @param pageUrl what a relative root is relative to; the document's base URL.
 */
export function buildSandboxDesktopUrl(apiBase: string, sandboxId: string, pageUrl: string): string {
  const root = apiBase.endsWith("/") ? apiBase.slice(0, -1) : apiBase;
  const url = new URL(`${root}/sandboxes/${encodeURIComponent(sandboxId)}/vnc`, pageUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

/** The desktop of one sandbox, on the backend this app is talking to. */
export function sandboxDesktopUrl(sandboxId: string): string {
  // `location.origin`, not `document.baseURI`: the root already carries the app's
  // base path (`withBasePath` in `config.ts`), and resolving a bare `api` against a
  // deep page URL would land somewhere else entirely.
  return buildSandboxDesktopUrl(grpcBaseUrl(), sandboxId, window.location.origin);
}
