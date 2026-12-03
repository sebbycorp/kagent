import { Alert, Button, Space, Spin } from "antd";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { PageFrame } from "@/components/Structure/PageFrame";
import { ReadError } from "@/components/common/ReadError";
import { DesktopSession } from "@/components/sandbox-desktop/DesktopSession";
import { stateAppearance } from "@/components/agent-instances/instanceLabels";
import { paths } from "@/router/routes";
import {
  DESKTOP_ANNOTATION,
  canOpenDesktop,
  isMockMode,
  sandboxLabel,
  useSandbox,
  useSandboxTemplates,
  type Sandbox,
  type SandboxTemplate,
} from "@/api";

/**
 * Why this sandbox has no desktop to open, or undefined when it has one.
 *
 * The same gate the list applies before showing the button, restated here because a
 * URL can be typed: arriving by address must not open what the list would not offer.
 */
function unavailableReason(sandbox: Sandbox, templates: readonly SandboxTemplate[]): string | undefined {
  if (canOpenDesktop(sandbox, templates)) return undefined;
  if (sandbox.state !== "ready") {
    return `This sandbox is not running (${stateAppearance(sandbox.state).label.toLowerCase()}). A desktop can only be opened in a ready sandbox.`;
  }
  return `This sandbox's template${sandbox.template ? `, ${sandbox.template},` : ""} is not marked as having a desktop (annotation ${DESKTOP_ANNOTATION}: "true"), so there is none to open.`;
}

/** One sandbox's desktop, in the browser. */
export function SandboxDesktopPage() {
  const { id } = useParams();
  const sandbox = useSandbox(id);
  const templates = useSandboxTemplates();

  const back = (
    <Link to={paths.sandboxes}>
      <Button icon={<ArrowLeft size={14} aria-hidden />} data-testid="sandbox-desktop-back">
        Sandboxes
      </Button>
    </Link>
  );

  const error = sandbox.error ?? templates.error;
  const title = sandbox.data ? `Desktop · ${sandboxLabel(sandbox.data)}` : "Desktop";

  let body: React.ReactNode;
  if (sandbox.error) {
    body = <ReadError resource="this sandbox" error={sandbox.error} testId="sandbox-desktop-read-error" onRetry={sandbox.refresh} />;
  } else if (templates.error) {
    body = (
      <ReadError
        resource="sandbox templates"
        error={templates.error}
        title="Could not tell whether this sandbox has a desktop"
        testId="sandbox-desktop-read-error"
        onRetry={templates.refresh}
      />
    );
  } else if (!sandbox.data || !templates.data) {
    body = <Spin data-testid="sandbox-desktop-loading" />;
  } else if (isMockMode) {
    /*
     * Said outright rather than left to fail. The fixtures would happily "start" the
     * desktop — that is two faked RPCs — and the page would then sit on Connecting
     * against a WebSocket nothing serves, which reads as a broken desktop rather than
     * as no desktop.
     */
    body = (
      <Alert
        type="info"
        showIcon
        title="There is no desktop in mock mode"
        description="This page is showing fixtures. A desktop is a live VNC session relayed from a real sandbox, and the mock backend has neither, so nothing is started and nothing is connected. Run against a cluster to use it."
        data-testid="sandbox-desktop-mock"
      />
    );
  } else {
    const reason = unavailableReason(sandbox.data, templates.data);
    body = reason ? (
      <Alert type="warning" showIcon title="No desktop for this sandbox" description={reason} data-testid="sandbox-desktop-unavailable" />
    ) : (
      // Keyed by sandbox, so following a link to another one starts from scratch.
      // Driving from the start: somebody who opened this page came to use the desktop.
      <DesktopSession key={sandbox.data.id} sandboxId={sandbox.data.id} initialMode="driving" />
    );
  }

  return (
    <PageFrame
      title={title}
      description={error ? undefined : "The sandbox's screen, relayed through the controller. It is scaled to fit this window."}
      actions={<Space size={8}>{back}</Space>}
    >
      {body}
    </PageFrame>
  );
}
