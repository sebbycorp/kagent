import { useMemo } from "react";
import { canOpenDesktop, useSandboxTemplates, useSandboxes, type Sandbox } from "@/api";

/**
 * The caller's sandboxes whose desktop can be opened right now.
 *
 * Two reads — the sandboxes, and the templates that say which have a desktop — and
 * the list re-reads on an interval (`useSandboxes`), so one an agent creates in the
 * middle of a conversation turns up without the reader doing anything.
 *
 * `isKnown` is false until both reads have answered: "none" before then would be a
 * claim about sandboxes nobody has looked at yet.
 */
export function useDesktopSandboxes(): { sandboxes: Sandbox[]; isKnown: boolean; error: Error | undefined } {
  const all = useSandboxes();
  const templates = useSandboxTemplates();

  const sandboxes = useMemo(
    () => (all.data ?? []).filter((sandbox) => canOpenDesktop(sandbox, templates.data)),
    [all.data, templates.data],
  );

  return {
    sandboxes,
    isKnown: all.data !== undefined && templates.data !== undefined,
    error: all.error ?? templates.error,
  };
}
