import { apiClient } from "../client";
import type { Sandbox } from "../domain/sandboxes";
import { type ApiResource, useApiResource } from "./useApiResource";
import { useInvalidateKeys } from "./useInvalidateKeys";

/**
 * How often the list re-reads itself.
 *
 * A sandbox changes without anyone on this page doing anything: creation finishes,
 * it expires, another tab deletes it. Nothing pushes those, so the list polls.
 */
const SANDBOX_REFRESH_MS = 10_000;

/** The caller's own sandboxes, newest first, re-read on an interval. */
export function useSandboxes(): ApiResource<Sandbox[]> {
  return useApiResource(["sandboxes.list"], () => apiClient.sandboxes.list(), {
    refreshInterval: SANDBOX_REFRESH_MS,
  });
}

/** One sandbox; reads nothing until the id is known. */
export function useSandbox(id: string | undefined): ApiResource<Sandbox> {
  return useApiResource(id ? ["sandboxes.get", id] : null, () => apiClient.sandboxes.get(id ?? ""));
}

const KEYS = ["sandboxes."];

/** Re-reads every sandbox list and detail on screen. */
export function useInvalidateSandboxes(): () => Promise<void> {
  return useInvalidateKeys(KEYS);
}
