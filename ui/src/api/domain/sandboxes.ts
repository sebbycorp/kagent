/**
 * A standalone scratch environment, as `SandboxService` reports it.
 *
 * Database-backed like an agent instance rather than a custom resource, and it
 * shares that record's lifecycle enums (`RuntimeState`, `RuntimeOperation`), so the
 * two string unions are reused rather than declared twice.
 */
import type {
  AgentInstanceFailure,
  AgentInstanceOperation,
  AgentInstanceState,
} from "./agentInstances";
import { formatDistanceStrict } from "date-fns";
import type { SandboxTemplate } from "./sandboxTemplates";

export type SandboxState = AgentInstanceState;
export type SandboxOperation = AgentInstanceOperation;

export interface Sandbox {
  /** UUID. Also the value of the `kagent-sandbox-id` metadata on guest calls. */
  id: string;
  /** The reader's own title; empty means unnamed. */
  name: string;
  creator: string;
  /** `namespace/name` of the SandboxTemplate, or undefined when the record carried none. */
  template?: string;
  state: SandboxState;
  /** The lifecycle change in flight; `unspecified` when there is none. */
  operation: SandboxOperation;
  failure?: AgentInstanceFailure;
  /** RFC3339, or empty when the record carried no timestamp. */
  createdAt: string;
  /** RFC3339, or empty when the record carried no timestamp. Expiry is automatic. */
  expiresAt: string;
  /** Which of the creator's agents may use it. Chosen at creation; there is no update. */
  agentAccess: SandboxAgentAccess;
}

/**
 * Which agents may use a sandbox when they act for its creator.
 *
 * Not restricted is "shared": every agent the creator talks to may use it, which is
 * what every sandbox was before this existed. Restricted admits only the agents
 * listed, and an empty list admits none. Either way the creator can use it
 * themselves, and it never reaches another user.
 */
export interface SandboxAgentAccess {
  restricted: boolean;
  /** Only meaningful when `restricted`; always empty otherwise. */
  agents: { namespace: string; name: string }[];
}

/**
 * The access as this app holds it, from whatever the wire or a form carried.
 *
 * The message is optional on the wire and absent on every sandbox made before it
 * existed, so absent is read as shared rather than left for each caller to guess.
 * Agents on an unrestricted access are dropped: the controller rejects that
 * combination, and a list nobody consults is not something to carry around.
 */
export function normalizeAgentAccess(
  access:
    | { restricted?: boolean; agents?: readonly { namespace: string; name: string }[] | null }
    | undefined
    | null,
): SandboxAgentAccess {
  if (!access?.restricted) return { restricted: false, agents: [] };
  return {
    restricted: true,
    agents: (access.agents ?? []).map(({ namespace, name }) => ({ namespace, name })),
  };
}

/** The access in a couple of words, for a table cell or a picker. */
export function agentAccessLabel(access: SandboxAgentAccess): string {
  if (!access.restricted) return "All agents";
  if (access.agents.length === 0) return "Private";
  return access.agents.length === 1 ? "1 agent" : `${access.agents.length} agents`;
}

/** The access as a sentence, naming the agents when there are any to name. */
export function agentAccessDescription(access: SandboxAgentAccess): string {
  if (!access.restricted) return "Any agent you talk to can use this sandbox.";
  if (access.agents.length === 0) return "No agent can use this sandbox. Only you can.";
  const names = access.agents.map((agent) => `${agent.namespace}/${agent.name}`).join(", ");
  return `Only ${access.agents.length === 1 ? "this agent" : "these agents"} can use this sandbox: ${names}. You can always use it yourself.`;
}

/**
 * The call metadata that tells the upstream guest services (`ateenv.v1alpha`) which
 * sandbox a call is for. They take no sandbox in the request itself.
 */
export const SANDBOX_ID_HEADER = "kagent-sandbox-id";

/** Who has the desktop's mouse and keyboard: a person in a browser, or the agent. */
export type DesktopControlOwner = "human" | "agent";

/**
 * The annotation a SandboxTemplate carries when its image ships the desktop.
 *
 * The feature gate: the controller relays VNC for any sandbox, but only an image
 * built with the desktop has `start-desktop.sh` in it, and the template is the one
 * place that knows which image a sandbox runs.
 */
export const DESKTOP_ANNOTATION = "kagent.dev/desktop";

/** Whether sandboxes made from this template have a desktop to open. */
export function isDesktopCapable(template: SandboxTemplate | undefined): boolean {
  return template?.resource.metadata.annotations?.[DESKTOP_ANNOTATION] === "true";
}

/** Whether the controller reports the template as prepared. A sandbox cannot start from one that is not. */
export function isSandboxTemplateReady(template: SandboxTemplate): boolean {
  return (
    template.resource.status?.conditions?.some(
      (condition) => condition.type === "Ready" && condition.status === "True",
    ) ?? false
  );
}

/**
 * Whether to offer this sandbox's desktop: it is running, and its template has one.
 *
 * A sandbox whose template is not in `templates` — deleted since, or in a namespace
 * the caller cannot read — gets no desktop: the annotation is the only evidence
 * there is one, and absent evidence is not a yes.
 */
export function canOpenDesktop(
  sandbox: Sandbox,
  templates: readonly SandboxTemplate[] | undefined,
): boolean {
  if (sandbox.state !== "ready" || !sandbox.template) return false;
  return isDesktopCapable(templates?.find((template) => template.ref === sandbox.template));
}

/** The name a reader gave it, or enough of the id to tell two apart. */
export function sandboxLabel(sandbox: Pick<Sandbox, "id" | "name">): string {
  return sandbox.name.trim() || sandbox.id.slice(0, 8);
}

/**
 * How long a sandbox has left: "in 35 minutes", "Expired", or nothing to say.
 *
 * Expiry is automatic and is not pushed back by activity, so this is a countdown
 * and not a suggestion. A sandbox can be listed for a moment after its time is up,
 * which reads as "Expired" rather than as a negative duration.
 *
 * @returns undefined when the record carried no usable expiry.
 */
export function expiresIn(expiresAt: string, now: Date): string | undefined {
  if (!expiresAt) return undefined;
  const expiry = new Date(expiresAt);
  if (Number.isNaN(expiry.getTime())) return undefined;
  if (expiry.getTime() <= now.getTime()) return "Expired";
  return `in ${formatDistanceStrict(expiry, now)}`;
}
