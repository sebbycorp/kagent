import { describe, expect, it } from "vitest";
import { clipboardPreview, hintFor, mustHandBack, ownerFor, viewOnlyFor } from "./desktopControl";

describe("desktop control mode", () => {
  it("withholds this person's input and leaves the agent in control while watching", () => {
    expect(viewOnlyFor("watching")).toBe(true);
    expect(ownerFor("watching")).toBe("agent");
    expect(hintFor("watching")).toBe("The agent has the mouse and keyboard.");
  });

  it("sends this person's input and blocks the agent's while driving", () => {
    expect(viewOnlyFor("driving")).toBe(false);
    expect(ownerFor("driving")).toBe("human");
    expect(hintFor("driving")).toBe("The agent's input is blocked until you hand back.");
  });

  it("hands back only when the sandbox was last told a person is driving", () => {
    expect(mustHandBack("human")).toBe(true);
    expect(mustHandBack("agent")).toBe(false);
    expect(mustHandBack(undefined)).toBe(false);
  });
});

describe("clipboardPreview", () => {
  it("keeps short text whole and cuts long text with an ellipsis", () => {
    expect(clipboardPreview("  hello  ")).toBe("hello");
    expect(clipboardPreview("abcdef", 3)).toBe("abc…");
  });
});
