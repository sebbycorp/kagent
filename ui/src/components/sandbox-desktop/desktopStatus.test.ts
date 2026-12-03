import { describe, expect, it } from "vitest";
import { CONNECT_FAILED_MESSAGE, statusAfter } from "./desktopStatus";

describe("statusAfter", () => {
  it("reports a socket that closed before connecting as a failure to connect", () => {
    expect(statusAfter({ phase: "connecting" }, { type: "disconnected", clean: false })).toEqual({
      phase: "failed",
      message: CONNECT_FAILED_MESSAGE,
    });
  });

  it("reports a dropped connection as lost and a closed one as plainly disconnected", () => {
    expect(statusAfter({ phase: "connected" }, { type: "disconnected", clean: false })).toEqual({
      phase: "disconnected",
      message: "The connection to the desktop was lost.",
    });
    expect(statusAfter({ phase: "connected" }, { type: "disconnected", clean: true })).toEqual({
      phase: "disconnected",
    });
  });

  it("keeps a refusal's reason when the socket then closes", () => {
    const refused = statusAfter({ phase: "connecting" }, { type: "refused", reason: "Too many attempts" });
    expect(refused).toEqual({ phase: "failed", message: "Too many attempts" });
    expect(statusAfter(refused, { type: "disconnected", clean: true })).toBe(refused);
  });

  it("becomes connected once the handshake completes", () => {
    expect(statusAfter({ phase: "connecting" }, { type: "connected" })).toEqual({ phase: "connected" });
  });
});
