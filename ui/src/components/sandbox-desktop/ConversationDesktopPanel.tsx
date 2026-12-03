import { useMemo, useState } from "react";
import { Alert, Button, Select, Tooltip, Typography } from "antd";
import { ExternalLink, Monitor, X } from "lucide-react";
import { useTheme } from "@emotion/react";
import { Link } from "react-router-dom";
import { agentAccessLabel, isMockMode, sandboxLabel, type ConversationMessage } from "@/api";
import { iconControlStyles } from "@/components/agent/controlStyles";
import { buildPath, paths } from "@/router/routes";
import { DesktopSession } from "./DesktopSession";
import { pickSandbox, uuidCandidates } from "./transcriptSandboxes";
import { useDesktopSandboxes } from "./useDesktopSandboxes";

const { Text } = Typography;

/** Below this the conversation has no room to sit beside a desktop, so the panel covers it. */
const OVERLAY_BELOW = "1279px";

/**
 * A sandbox's desktop beside the conversation that is using it.
 *
 * Opens watching, not driving: the reason to have this next to a conversation is to
 * see what the agent is doing, and a panel that took the mouse on opening would stop
 * the agent every time somebody looked.
 *
 * ## Which sandbox
 *
 * Nothing links a conversation to a sandbox, so this guesses and then lets the reader
 * overrule it. The guess is the sandbox most recently mentioned in the transcript —
 * tool-call arguments and results included, which is where the id really is — and
 * failing that the newest one with a desktop. The picker in the header is always
 * there, because the guess is a guess.
 *
 * Once a sandbox is on screen it stays until the reader changes it or it stops being
 * openable: the agent mentioning another id must not pull the desktop out from under
 * somebody who is driving it.
 *
 * Default export so the conversation page can load it — and with it the session's
 * code — only when somebody opens it.
 */
export default function ConversationDesktopPanel({
  messages,
  onClose,
}: {
  /** The transcript, oldest first. */
  messages: readonly ConversationMessage[];
  onClose: () => void;
}) {
  const theme = useTheme();
  const { sandboxes, isKnown, error } = useDesktopSandboxes();

  const guess = useMemo(() => pickSandbox(uuidCandidates(messages), sandboxes), [messages, sandboxes]);
  const [shownId, setShownId] = useState<string>();
  const shown = sandboxes.find((sandbox) => sandbox.id === shownId);
  // Adopts the guess when there is nothing on screen to keep: at first, and when the
  // sandbox that was showing has gone. Set during render, which React allows for
  // exactly this — state derived from props that then has to stick.
  if (!shown && guess && shownId !== guess.id) setShownId(guess.id);
  const sandbox = shown ?? guess;

  let body: React.ReactNode;
  if (isMockMode) {
    body = (
      <Alert
        type="info"
        showIcon
        title="There is no desktop in mock mode"
        description="This page is showing fixtures. A desktop is a live VNC session relayed from a real sandbox, and the mock backend has neither, so nothing is started and nothing is connected."
        data-testid="conversation-desktop-mock"
      />
    );
  } else if (sandbox) {
    // Keyed by sandbox: switching ends one session, handing control back, and starts another.
    body = <DesktopSession key={sandbox.id} sandboxId={sandbox.id} initialMode="watching" fill />;
  } else if (error) {
    body = (
      <Alert
        type="warning"
        showIcon
        title="Could not find out which sandboxes have a desktop"
        description={error.message}
        data-testid="conversation-desktop-error"
      />
    );
  } else if (isKnown) {
    body = (
      <Alert
        type="info"
        showIcon
        title="No desktop to show"
        description="You have no running sandbox whose template has a desktop. One appears here once it is ready."
        data-testid="conversation-desktop-none"
      />
    );
  } else {
    body = null;
  }

  return (
    <aside
      data-testid="conversation-desktop-panel"
      aria-label="Sandbox desktop"
      css={{
        display: "flex",
        flexDirection: "column",
        gap: theme.space(2),
        minWidth: 0,
        // Twice the conversation's share of what the rail leaves (the
        // conversation is `flex: 1`). An even split left a 1280x800 screen too
        // small to read; chat text reflows and a screen does not.
        flex: "2 1 0",
        position: "sticky",
        top: `var(--agent-rail-sticky-top, ${theme.layout.headerHeight + 24}px)`,
        alignSelf: "flex-start",
        height: `calc(100vh - ${theme.layout.headerHeight}px - ${theme.space(12)})`,
        [`@media (max-width: ${OVERLAY_BELOW})`]: {
          position: "fixed",
          inset: `${theme.layout.headerHeight}px 0 0 0`,
          height: "auto",
          zIndex: 20,
          padding: theme.space(3),
          background: theme.color.bg,
        },
      }}
    >
      <div css={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
        <Monitor size={16} aria-hidden css={{ flexShrink: 0, color: theme.color.textMuted }} />
        <Text strong css={{ flexShrink: 0 }}>
          Desktop
        </Text>
        <Select
          size="small"
          css={{ flex: 1, minWidth: 0 }}
          aria-label="Sandbox"
          data-testid="conversation-desktop-sandbox"
          placeholder={isKnown ? "No desktop sandbox" : "Loading sandboxes"}
          disabled={sandboxes.length === 0}
          value={sandbox?.id}
          options={sandboxes.map((row) => ({
            value: row.id,
            // Marked when restricted, because that is why an agent in this
            // conversation may not be able to see a sandbox the reader can.
            label: `${sandboxLabel(row)}${row.template ? ` · ${row.template}` : ""}${
              row.agentAccess.restricted ? ` · restricted (${agentAccessLabel(row.agentAccess).toLowerCase()})` : ""
            }`,
          }))}
          onChange={(value: string) => setShownId(value)}
        />
        {sandbox ? (
          <Tooltip title="Open the full desktop page in a new tab">
            <Link
              to={buildPath(paths.sandboxDesktop, { id: sandbox.id })}
              target="_blank"
              rel="noreferrer"
              aria-label="Open the full desktop page in a new tab"
              data-testid="conversation-desktop-full"
              css={{ display: "inline-flex", flexShrink: 0 }}
            >
              {/* Not focusable itself: the link around it is the control. */}
              <Button
                type="text"
                size="small"
                tabIndex={-1}
                icon={<ExternalLink size={16} aria-hidden />}
                css={iconControlStyles(theme)}
              />
            </Link>
          </Tooltip>
        ) : null}
        <Tooltip title="Close the desktop">
          <Button
            type="text"
            size="small"
            icon={<X size={16} aria-hidden />}
            onClick={onClose}
            aria-label="Close the desktop"
            data-testid="conversation-desktop-close"
            css={iconControlStyles(theme)}
          />
        </Tooltip>
      </div>
      <div css={{ flex: 1, minHeight: 0 }}>{body}</div>
    </aside>
  );
}
