import { describe, expect, it } from "vitest";
import type { ConversationMessage, ConversationPart, Sandbox } from "@/api";
import { pickSandbox, uuidCandidates } from "./transcriptSandboxes";

const A = "3d5f8a12-7c44-4e0b-9b1a-6f2e0c8d4a01";
const B = "8e1b2c34-5d6f-4a70-8b9c-0d1e2f3a4b02";
const C = "c47a9d50-2e3f-4b61-a7c8-9d0e1f2a3b03";

let next = 0;
function message(...parts: ConversationPart[]): ConversationMessage {
  next += 1;
  return { id: `m${next}`, role: "agent", parts, createdAt: "" };
}
const text = (value: string): ConversationPart => ({ kind: "text", text: value });
const toolCall = (data: Record<string, unknown>): ConversationPart => ({ kind: "data", dataKind: "tool_call", data });
const toolResult = (data: Record<string, unknown>): ConversationPart => ({ kind: "data", dataKind: "tool_result", data });

function sandbox(id: string, createdAt: string): Sandbox {
  return { id, name: "", creator: "me", template: "kagent/desktop", state: "ready", operation: "unspecified", createdAt, expiresAt: "", agentAccess: { restricted: false, agents: [] } };
}

describe("uuidCandidates", () => {
  it("orders ids by how recently they were mentioned, newest first", () => {
    const messages = [message(text(`made ${A}`)), message(text(`then ${B}`)), message(text("no ids here"))];
    expect(uuidCandidates(messages)).toEqual([B, A]);
  });

  it("reads tool-call arguments and tool results, however deeply the id is nested", () => {
    const messages = [
      message(toolResult({ response: { result: { sandbox: { id: A } } } })),
      message(toolCall({ name: "run_command", args: { sandbox_id: B, command: ["ls"] } })),
    ];
    expect(uuidCandidates(messages)).toEqual([B, A]);
  });

  it("takes later parts of one message, and later ids in one part, as more recent", () => {
    expect(uuidCandidates([message(text(`${A} and ${B}`), toolCall({ id: C }))])).toEqual([C, B, A]);
  });

  it("lists an id once, at its most recent mention, whatever its case", () => {
    const messages = [message(text(A)), message(text(B)), message(text(A.toUpperCase()))];
    expect(uuidCandidates(messages)).toEqual([A, B]);
  });

  it("finds nothing in an empty transcript or one without ids", () => {
    expect(uuidCandidates([])).toEqual([]);
    expect(uuidCandidates([message(text("3d5f8a12 is not a whole id"))])).toEqual([]);
  });
});

describe("pickSandbox", () => {
  const older = sandbox(A, "2026-12-03T10:00:00Z");
  const newer = sandbox(B, "2026-12-03T11:00:00Z");

  it("takes the most recently mentioned id that is an eligible sandbox", () => {
    // C is mentioned last but is not a sandbox the caller can open: a task id, say.
    expect(pickSandbox([C, A, B], [older, newer])).toBe(older);
  });

  it("falls back to the newest eligible sandbox when nothing mentioned matches", () => {
    expect(pickSandbox([C], [older, newer])).toBe(newer);
    expect(pickSandbox([], [newer, older])).toBe(newer);
  });

  it("has nothing to offer when no sandbox is eligible", () => {
    expect(pickSandbox([A], [])).toBeUndefined();
  });
});
