import type { DesktopControlOwner } from "@/api";

/**
 * Who the person at this page says has the desktop.
 *
 * Two facts move together and must not drift apart: whether this viewer sends input
 * (`viewOnly`, enforced here in the browser) and whether the sandbox accepts the
 * agent's input (`desktop-control`, enforced in the sandbox). The mode is the single
 * thing both are derived from.
 */
export type DesktopMode = "watching" | "driving";

export const DESKTOP_MODES: readonly { value: DesktopMode; label: string; hint: string }[] = [
  { value: "watching", label: "Watching", hint: "The agent has the mouse and keyboard." },
  { value: "driving", label: "I'm driving", hint: "The agent's input is blocked until you hand back." },
];

/** Whether the viewer withholds this person's mouse and keyboard. */
export function viewOnlyFor(mode: DesktopMode): boolean {
  return mode === "watching";
}

/** Who the sandbox should accept input from. */
export function ownerFor(mode: DesktopMode): DesktopControlOwner {
  return mode === "driving" ? "human" : "agent";
}

export function hintFor(mode: DesktopMode): string {
  return DESKTOP_MODES.find((entry) => entry.value === mode)?.hint ?? "";
}

/**
 * Whether control has to be handed back when the session ends.
 *
 * Only when the sandbox was last told a person is driving: otherwise the agent
 * already has it, and a hand-back would be a call to a sandbox that may be gone.
 */
export function mustHandBack(lastAnnounced: DesktopControlOwner | undefined): boolean {
  return lastAnnounced === "human";
}

/** Clipboard text, cut down to something a tooltip can hold. */
export function clipboardPreview(text: string, limit = 240): string {
  const flat = text.trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}
