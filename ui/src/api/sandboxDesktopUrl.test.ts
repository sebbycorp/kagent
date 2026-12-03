import { describe, expect, it } from "vitest";
import { buildSandboxDesktopUrl } from "./sandboxDesktopUrl";

const ID = "2b0f6f0e-6f5d-4f6e-9a55-0d3c1f1f7a10";

describe("buildSandboxDesktopUrl", () => {
  it.each([
    ["a root-relative base on a plain page", "/api", "http://localhost:8001", `ws://localhost:8001/api/sandboxes/${ID}/vnc`],
    ["a root-relative base on a TLS page", "/api", "https://kagent.example.com", `wss://kagent.example.com/api/sandboxes/${ID}/vnc`],
    ["a base under the app's base path", "/ui/api", "https://kagent.example.com", `wss://kagent.example.com/ui/api/sandboxes/${ID}/vnc`],
    ["a trailing slash on the base", "/api/", "https://kagent.example.com", `wss://kagent.example.com/api/sandboxes/${ID}/vnc`],
    ["an absolute http base", "http://localhost:8083/api", "https://kagent.example.com", `ws://localhost:8083/api/sandboxes/${ID}/vnc`],
    ["an absolute https base", "https://api.example.com/v1", "http://localhost:8001", `wss://api.example.com/v1/sandboxes/${ID}/vnc`],
  ])("builds a WebSocket URL from %s", (_case, base, page, expected) => {
    expect(buildSandboxDesktopUrl(base, ID, page)).toBe(expected);
  });

  it("escapes an id that is not a UUID rather than letting it change the path", () => {
    expect(buildSandboxDesktopUrl("/api", "../admin", "http://localhost:8001")).toBe(
      "ws://localhost:8001/api/sandboxes/..%2Fadmin/vnc",
    );
  });
});
