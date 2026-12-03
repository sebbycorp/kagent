/**
 * The text on the person's clipboard, or `undefined` when the browser will not say.
 *
 * The reading counterpart of `copyText`, and guarded for the same reason:
 * `navigator.clipboard` does not exist outside a secure context, so a bare call
 * throws over plain http. A read is refused more often than a write besides — it
 * needs a permission the person can decline, and Firefox only grants it through its
 * own paste prompt — and unlike a write it has no fallback: there is no way to read
 * a clipboard the browser has not offered. So "refused" is an ordinary answer here,
 * and the caller is expected to have another way in (a box to paste into).
 *
 * An empty clipboard answers `""`, which is a different thing from being refused.
 */
export async function readClipboardText(): Promise<string | undefined> {
  try {
    // The one sanctioned use: this is the helper the lint rule points callers at.
    // eslint-disable-next-line no-restricted-syntax
    return await navigator.clipboard.readText();
  } catch {
    return undefined;
  }
}
