import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Alert, Button, Input, Modal, Segmented, Space, Spin, Tag, Tooltip } from "antd";
import { ClipboardCopy, ClipboardPaste, Eye, Maximize2, Minimize2, MousePointer2, RotateCw, Unplug } from "lucide-react";
import { useTheme } from "@emotion/react";
import { apiClient, sandboxDesktopUrl, type DesktopControlOwner } from "@/api";
import { iconControlStyles } from "@/components/agent/controlStyles";
import { copyText } from "@/components/common/copyText";
import { readClipboardText } from "@/components/common/readClipboardText";
import { statusAfter, type DesktopStatus, type ViewerEvent } from "./desktopStatus";
import {
  DESKTOP_MODES,
  clipboardPreview,
  hintFor,
  mustHandBack,
  ownerFor,
  viewOnlyFor,
  type DesktopMode,
} from "./desktopControl";
import type { DesktopViewerHandle } from "./DesktopViewer";

// Its own chunk: noVNC is only fetched by someone who opens a desktop.
const DesktopViewer = lazy(() => import("./DesktopViewer"));

const STATUS_TAG: Record<DesktopStatus["phase"], { label: string; color: string }> = {
  starting: { label: "Starting desktop", color: "processing" },
  connecting: { label: "Connecting", color: "processing" },
  connected: { label: "Connected", color: "success" },
  disconnected: { label: "Disconnected", color: "default" },
  failed: { label: "Failed", color: "error" },
};

const PASTE_SENT =
  "Sent to the desktop's clipboard. Press Ctrl+V inside the desktop to paste it (Shift+Insert in the terminal).";
/** How long a confirmation stays up. Long enough to read the key to press. */
const NOTICE_MS = 8_000;

const MODE_ICON: Record<DesktopMode, ReactNode> = {
  watching: <Eye size={14} aria-hidden />,
  driving: <MousePointer2 size={14} aria-hidden />,
};
/** Sits the icon on the label's baseline; an inline svg otherwise rides a few pixels high. */
const MODE_ICON_BOX = { display: "inline-flex", verticalAlign: "-2px" } as const;

/**
 * One icon action in the toolbar.
 *
 * The idiom the conversation page's gutter uses for Share and Details — a small
 * `type="text"` button, a 16px lucide icon, `iconControlStyles`, a tooltip — so the
 * desktop's controls are the same controls as the ones a few pixels from them.
 *
 * The tooltip carries the action's name, since there is no visible label, and when
 * the action is disabled it says why. The name is also the accessible label.
 */
function ToolbarAction({
  label,
  title,
  icon,
  onClick,
  disabled = false,
  pressed,
  testId,
  getPopupContainer,
}: {
  label: string;
  title: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  testId: string;
  getPopupContainer: () => HTMLElement;
}) {
  const theme = useTheme();
  return (
    <Tooltip title={title} getPopupContainer={getPopupContainer}>
      <Button
        type="text"
        size="small"
        icon={icon}
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={pressed}
        data-testid={testId}
        css={{
          ...iconControlStyles(theme),
          // Unmistakably off: the muted colour above is also what "available" looks like.
          "&&:disabled": { opacity: 0.35 },
        }}
      />
    </Tooltip>
  );
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** Which of the two clipboard dialogs is open, and for "copy" the text it is showing. */
type ClipboardDialog = { kind: "paste" } | { kind: "copy"; text: string };

/**
 * A sandbox's desktop: start it, connect to it, and the controls around it.
 *
 * Mounted only for a sandbox that can have a desktop right now, so every mount
 * starts from "starting" and nothing in here has to ask whether it should be running.
 *
 * Each attempt is the same two steps — make sure the desktop is up, then open the
 * relay — and Reconnect runs both again rather than only the second: the start
 * script is idempotent and returns at once when the desktop is already listening,
 * and a desktop that died is the likeliest reason to be reconnecting.
 *
 * ## Who is driving
 *
 * A person and an agent share one mouse. The mode says which of them has it, and two
 * things follow from it together: this viewer stops or starts sending input
 * (`viewOnly`), and the sandbox is told to refuse or accept the agent's
 * (`sandboxes.setDesktopControl`). The first is immediate and local, so it is never
 * held up by the second; if the second fails the page says so and keeps what the
 * person picked, because a toggle that snaps back is worse than one with a warning
 * beside it.
 *
 * Control is handed back when a session that was driving ends — on Disconnect, when
 * the connection drops, and on unmount — so a closed panel does not leave the agent
 * locked out. Best effort: nothing waits on it and it cannot fail the page. A closed
 * *tab* is not covered: nothing runs reliably then.
 */
export function DesktopSession({
  sandboxId,
  initialMode,
  fill = false,
}: {
  sandboxId: string;
  /** What the session starts as, and what it tells the sandbox on first connecting. */
  initialMode: DesktopMode;
  /** Take the parent's height rather than the viewport's. For a panel that sizes itself. */
  fill?: boolean;
}) {
  const theme = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<DesktopStatus>({ phase: "starting" });

  useEffect(() => {
    const controller = new AbortController();
    apiClient.sandboxes.startDesktop(sandboxId, { signal: controller.signal }).then(
      () => {
        if (!controller.signal.aborted) setStatus({ phase: "connecting" });
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setStatus({ phase: "failed", message: messageOf(cause) });
      },
    );
    // Abandons the wait, not the desktop: a start that is under way finishes on
    // its own inside the sandbox.
    return () => controller.abort();
  }, [sandboxId, attempt]);

  // --- Who is driving -----------------------------------------------------

  const [mode, setMode] = useState<DesktopMode>(initialMode);
  const [controlWarning, setControlWarning] = useState<string>();
  // Read by callbacks that outlive a render: the connect handler and the unmount.
  const modeNow = useRef(mode);
  const isConnected = useRef(false);
  /** What the sandbox was last told, so a hand-back is sent only when one is owed. */
  const announced = useRef<DesktopControlOwner | undefined>(undefined);
  /** Counts announcements, so a slow answer to an old one cannot overwrite a newer one's. */
  const announcement = useRef(0);

  const announce = useCallback(
    (owner: DesktopControlOwner) => {
      announced.current = owner;
      announcement.current += 1;
      const mine = announcement.current;
      apiClient.sandboxes.setDesktopControl(sandboxId, owner).then(
        () => {
          if (announcement.current === mine) setControlWarning(undefined);
        },
        (cause: unknown) => {
          if (announcement.current !== mine) return;
          setControlWarning(
            owner === "human"
              ? `The sandbox was not told you are driving, so the agent's input may not be blocked: ${messageOf(cause)}`
              : `The sandbox was not told the agent has control back, so its input may still be blocked: ${messageOf(cause)}`,
          );
        },
      );
    },
    [sandboxId],
  );

  /** Gives the desktop back if this session took it. Fire and forget, by design. */
  const handBack = useCallback(() => {
    if (!mustHandBack(announced.current)) return;
    announced.current = "agent";
    announcement.current += 1;
    void apiClient.sandboxes.setDesktopControl(sandboxId, "agent").catch(() => {
      // Nobody is left to tell, and the sandbox may be gone.
    });
  }, [sandboxId]);

  // On unmount: navigating away, closing the panel, switching sandbox.
  useEffect(() => handBack, [handBack]);

  const changeMode = (next: DesktopMode) => {
    modeNow.current = next;
    setMode(next);
    // Before a connection there is nothing to drive; connecting announces it.
    if (isConnected.current) announce(ownerFor(next));
  };

  const onViewerEvent = useCallback(
    (event: ViewerEvent) => {
      if (event.type === "connected") {
        isConnected.current = true;
        announce(ownerFor(modeNow.current));
      } else {
        isConnected.current = false;
        handBack();
      }
      setStatus((current) => statusAfter(current, event));
    },
    [announce, handBack],
  );

  const reconnect = () => {
    isConnected.current = false;
    setStatus({ phase: "starting" });
    setAttempt((value) => value + 1);
  };
  // Unmounting the viewer is what disconnects it; its late events are dropped.
  const disconnect = () => {
    isConnected.current = false;
    handBack();
    setStatus({ phase: "disconnected" });
  };

  // --- Clipboard ----------------------------------------------------------

  const viewer = useRef<DesktopViewerHandle | null>(null);
  const [notice, setNotice] = useState<string>();
  const noticeTimer = useRef<number | undefined>(undefined);
  const flash = (text: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = window.setTimeout(() => setNotice(undefined), NOTICE_MS);
  };
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  /** The last text copied inside the desktop. Kept so it can be copied out on a click. */
  const [fromDesktop, setFromDesktop] = useState<string>();
  const [dialog, setDialog] = useState<ClipboardDialog>();
  const [draft, setDraft] = useState("");

  const onClipboard = useCallback((text: string) => {
    setFromDesktop(text);
    // Tried, not relied on: a browser refuses a clipboard write that no click asked
    // for, which is most of the time here. The button is the dependable way out.
    void copyText(text);
  }, []);

  const sendToDesktop = (text: string) => {
    if (viewer.current?.pasteText(text)) flash(PASTE_SENT);
    else flash("Not connected, so nothing was sent to the desktop.");
  };

  const openPasteDialog = () => {
    setDraft("");
    setDialog({ kind: "paste" });
  };

  const pasteToDesktop = async () => {
    const text = await readClipboardText();
    // Refused, or not offered: no permission, an insecure context, Firefox. And an
    // empty clipboard, which leaves nothing to send. Either way the person can still
    // paste into a box themselves, which needs no permission.
    if (!text) openPasteDialog();
    else sendToDesktop(text);
  };

  const copyFromDesktop = async () => {
    if (fromDesktop === undefined) return;
    if (await copyText(fromDesktop)) flash("Copied the desktop's clipboard to yours.");
    // Shown instead, so it can be selected and copied by hand.
    else setDialog({ kind: "copy", text: fromDesktop });
  };

  // --- Fullscreen ---------------------------------------------------------

  const frame = useRef<HTMLDivElement>(null);
  const [isFullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFullscreen = () => {
    const request = isFullscreen ? document.exitFullscreen() : frame.current?.requestFullscreen();
    // Refused when the browser or an embedding frame does not allow it; the button
    // simply does nothing then, and the desktop is unaffected.
    void request?.catch(() => {});
  };
  // Fullscreen shows this element and nothing else, so anything antd would hang off
  // `document.body` — a tooltip, a dialog — has to hang off this instead to be seen.
  const popupContainer = () => frame.current ?? document.body;

  const live = status.phase === "connecting" || status.phase === "connected";
  const connected = status.phase === "connected";
  const tag = STATUS_TAG[status.phase];
  const message = status.phase === "failed" || status.phase === "disconnected" ? status.message : undefined;

  return (
    <div
      ref={frame}
      data-testid="sandbox-desktop"
      data-mode={mode}
      css={{
        display: "flex",
        flexDirection: "column",
        gap: theme.space(2),
        // The page's own header and padding sit above; the desktop takes the rest.
        height: fill ? "100%" : "calc(100vh - 230px)",
        minHeight: fill ? 0 : 420,
        "&:fullscreen": { height: "100vh", padding: theme.space(3), background: theme.color.bg },
      }}
    >
      {/* One row, and it stays one: status and who is driving at the leading edge,
          the actions as quiet icons at the trailing one. Words on five buttons were
          what made this wrap to three rows in the conversation's side panel. */}
      <div
        css={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: theme.space(2),
          minWidth: 0,
        }}
      >
        <div css={{ display: "flex", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
          <Tag
            color={tag.color}
            data-testid="sandbox-desktop-status"
            data-phase={status.phase}
            // Announced, because the phases change with nobody touching the page.
            role="status"
            aria-live="polite"
            css={{ marginInlineEnd: 0, flexShrink: 0 }}
          >
            {tag.label}
          </Tag>
          <Segmented<DesktopMode>
            size="small"
            aria-label="Who is driving the desktop"
            data-testid="sandbox-desktop-mode"
            value={mode}
            options={DESKTOP_MODES.map(({ value, label }) => ({
              value,
              label,
              icon: <span css={MODE_ICON_BOX}>{MODE_ICON[value]}</span>,
            }))}
            onChange={changeMode}
            css={{ flexShrink: 0 }}
          />
        </div>
        <div css={{ display: "flex", alignItems: "center", gap: theme.space(1), flexShrink: 0 }}>
          <ToolbarAction
            label="Paste to desktop"
            title={
              !connected
                ? "Paste to desktop: connect to the desktop first"
                : mode === "watching"
                  ? "Paste to desktop: switch to “I'm driving” first"
                  : "Paste to desktop: send your clipboard's text to the desktop's clipboard"
            }
            icon={<ClipboardPaste size={16} aria-hidden />}
            onClick={() => void pasteToDesktop()}
            disabled={!connected || mode === "watching"}
            testId="sandbox-desktop-paste"
            getPopupContainer={popupContainer}
          />
          <ToolbarAction
            label="Copy from desktop"
            title={
              fromDesktop === undefined
                ? "Copy from desktop: nothing has been copied inside the desktop yet"
                : `Copy from desktop: ${clipboardPreview(fromDesktop)}`
            }
            icon={<ClipboardCopy size={16} aria-hidden />}
            onClick={() => void copyFromDesktop()}
            disabled={fromDesktop === undefined}
            testId="sandbox-desktop-copy"
            getPopupContainer={popupContainer}
          />
          <span aria-hidden css={{ width: 1, height: 16, background: theme.color.border, marginInline: theme.space(1) }} />
          <ToolbarAction
            label="Reconnect"
            title={status.phase === "starting" ? "Reconnect: the desktop is already starting" : "Reconnect"}
            icon={<RotateCw size={16} aria-hidden />}
            onClick={reconnect}
            disabled={status.phase === "starting"}
            testId="sandbox-desktop-reconnect"
            getPopupContainer={popupContainer}
          />
          <ToolbarAction
            label="Disconnect"
            title={live ? "Disconnect" : "Disconnect: not connected"}
            icon={<Unplug size={16} aria-hidden />}
            onClick={disconnect}
            disabled={!live}
            testId="sandbox-desktop-disconnect"
            getPopupContainer={popupContainer}
          />
          <ToolbarAction
            label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            icon={isFullscreen ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
            onClick={toggleFullscreen}
            pressed={isFullscreen}
            testId="sandbox-desktop-fullscreen"
            getPopupContainer={popupContainer}
          />
        </div>
      </div>

      {/* One quiet line, always there, so nothing below moves when it changes. */}
      <div
        css={{ color: theme.color.textMuted, fontSize: 12, lineHeight: "16px", minHeight: 16 }}
        data-testid="sandbox-desktop-hint"
        role="status"
        aria-live="polite"
      >
        {notice ?? hintFor(mode)}
      </div>

      {controlWarning ? (
        <Alert
          type="warning"
          showIcon
          closable
          onClose={() => setControlWarning(undefined)}
          title={controlWarning}
          data-testid="sandbox-desktop-control-warning"
        />
      ) : null}

      {status.phase === "failed" ? (
        <Alert
          type="error"
          showIcon
          title="The desktop is not available"
          description={status.message}
          data-testid="sandbox-desktop-error"
          action={
            <Button size="small" onClick={reconnect}>
              Try again
            </Button>
          }
        />
      ) : message ? (
        <Alert type="warning" showIcon title={message} data-testid="sandbox-desktop-notice" />
      ) : null}

      <div
        css={{
          position: "relative",
          flex: 1,
          minHeight: 0,
          border: `1px solid ${theme.color.border}`,
          borderRadius: theme.radius.md,
          // The page's own raised surface rather than black: the remote screen rarely
          // has this box's proportions, and black around it read as a broken picture.
          background: theme.color.bgElevated,
          overflow: "hidden",
          /*
           * The screen sits at the top, not in the middle.
           *
           * noVNC centres its canvas with an inline `margin: auto` inside a flex box,
           * which in a box taller than the screen — the conversation's side panel —
           * puts a dead band above the picture and pushes it away from the controls.
           * Inline, so only `!important` reaches it. Still centred side to side.
           */
          "& canvas": { margin: "0 auto auto !important" },
        }}
      >
        {live ? (
          <Suspense fallback={null}>
            <DesktopViewer
              key={attempt}
              url={sandboxDesktopUrl(sandboxId)}
              viewOnly={viewOnlyFor(mode)}
              onEvent={onViewerEvent}
              onClipboard={onClipboard}
              ref={viewer}
            />
          </Suspense>
        ) : null}
        {status.phase !== "connected" ? (
          <div
            css={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: theme.color.textMuted,
              // Lets a click through to the canvas while the handshake finishes.
              pointerEvents: "none",
            }}
          >
            {status.phase === "starting" || status.phase === "connecting" ? (
              <Space orientation="vertical" align="center">
                <Spin />
                <span>{status.phase === "starting" ? "Starting the desktop in the sandbox…" : "Connecting to the desktop…"}</span>
              </Space>
            ) : (
              <span>{status.phase === "failed" ? "No desktop to show." : "Disconnected."}</span>
            )}
          </div>
        ) : null}
      </div>

      {dialog?.kind === "paste" ? (
        <Modal
          open
          getContainer={popupContainer}
          title="Paste to desktop"
          okText="Send to desktop"
          okButtonProps={{ disabled: draft === "", "data-testid": "sandbox-desktop-paste-send" }}
          onOk={() => {
            sendToDesktop(draft);
            setDialog(undefined);
          }}
          onCancel={() => setDialog(undefined)}
          destroyOnHidden
        >
          <p css={{ color: theme.color.textMuted, fontSize: 13 }}>
            This browser did not hand over your clipboard, or it held no text. Paste the text
            here instead and it will be put on the desktop's clipboard.
          </p>
          <Input.TextArea
            autoFocus
            rows={6}
            value={draft}
            aria-label="Text to send to the desktop"
            data-testid="sandbox-desktop-paste-text"
            onChange={(event) => setDraft(event.target.value)}
          />
        </Modal>
      ) : null}

      {dialog?.kind === "copy" ? (
        <Modal
          open
          getContainer={popupContainer}
          title="Copy from desktop"
          footer={<Button onClick={() => setDialog(undefined)}>Close</Button>}
          onCancel={() => setDialog(undefined)}
          destroyOnHidden
        >
          <p css={{ color: theme.color.textMuted, fontSize: 13 }}>
            This browser would not write to your clipboard. This is what was copied inside the
            desktop; select it and copy it yourself.
          </p>
          <Input.TextArea
            readOnly
            rows={6}
            value={dialog.text}
            aria-label="Text copied inside the desktop"
            data-testid="sandbox-desktop-copy-text"
            onFocus={(event) => event.target.select()}
          />
        </Modal>
      ) : null}
    </div>
  );
}
