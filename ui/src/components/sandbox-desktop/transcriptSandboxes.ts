import type { ConversationMessage, ConversationPart, Sandbox } from "@/api";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Everything in one transcript part that could carry a sandbox id, as text.
 *
 * Tool calls and their results are structured data, not prose, and that is where a
 * sandbox id most reliably appears: in the arguments of the call that used it and
 * the result of the one that created it. They are serialised whole rather than
 * read by field name, because which tool an agent uses to make a sandbox, and what
 * it calls the id, is the agent's business and changes without this file hearing.
 */
function partText(part: ConversationPart): string {
  switch (part.kind) {
    case "text":
      return part.text;
    case "data":
      return safeJson(part.data);
    case "tool_approval":
      return safeJson(part.approval);
    case "ask_user":
      return safeJson(part.interaction);
    case "file":
      return part.name;
  }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    // A cycle or a BigInt. Nothing to find in what cannot be read.
    return "";
  }
}

/**
 * Every UUID the transcript mentions, most recently mentioned first, without repeats.
 *
 * A conversation has no formal link to a sandbox, so this is a guess from what was
 * said: the last sandbox the agent talked about or acted on is the one a reader most
 * likely wants to look at. Most UUIDs in a transcript are not sandboxes — task ids,
 * request ids — which is why this only orders candidates and `pickSandbox` decides.
 *
 * @param messages oldest first, as the transcript holds them.
 */
export function uuidCandidates(messages: readonly ConversationMessage[]): string[] {
  const seen = new Set<string>();
  for (let m = messages.length - 1; m >= 0; m -= 1) {
    const parts = messages[m].parts;
    for (let p = parts.length - 1; p >= 0; p -= 1) {
      const found = partText(parts[p]).match(UUID) ?? [];
      for (let i = found.length - 1; i >= 0; i -= 1) seen.add(found[i].toLowerCase());
    }
  }
  return [...seen];
}

/**
 * The sandbox to show for a conversation, from those that have a desktop to open.
 *
 * The most recently mentioned one that is eligible; failing that, the newest
 * eligible one, on the reasoning that a sandbox made during this conversation is
 * newer than one left over from another.
 */
export function pickSandbox(
  candidates: readonly string[],
  eligible: readonly Sandbox[],
): Sandbox | undefined {
  for (const id of candidates) {
    const match = eligible.find((sandbox) => sandbox.id.toLowerCase() === id);
    if (match) return match;
  }
  return eligible.reduce<Sandbox | undefined>(
    (newest, sandbox) => (!newest || sandbox.createdAt > newest.createdAt ? sandbox : newest),
    undefined,
  );
}
