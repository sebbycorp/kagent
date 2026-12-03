import { useMemo, useRef, useState } from "react";
import { Input, Modal, Radio, Select, Tag, Typography } from "antd";
import { useTheme } from "@emotion/react";
import { SubmitError } from "@/components/common/SubmitError";
import { ReadError } from "@/components/common/ReadError";
import { FormField } from "@/components/form/FormField";
import { toastSuccess } from "@/components/form/saveToast";
import { useSubmitValidation } from "@/components/form/useSubmitValidation";
import {
  apiClient,
  isDesktopCapable,
  isSandboxTemplateReady,
  parseRef,
  sandboxLabel,
  useAgentsAcrossNamespaces,
  useInvalidateSandboxes,
  useSandboxTemplates,
  type SandboxAgentAccess,
} from "@/api";
import { randomId } from "@/api/randomId";

const { Text } = Typography;

/** `CreateSandboxRequest.name` is capped at 200 by the proto's own validation. */
const MAX_SANDBOX_NAME_LENGTH = 200;

/** `SandboxAgentAccess.agents` is capped at 32 by the proto's own validation. */
const MAX_ACCESS_AGENTS = 32;

/**
 * Creates a sandbox from a prepared template.
 *
 * ## The request id
 *
 * The controller treats `request_id` as the identity of a create: a retry with the
 * same id and the same input answers with the sandbox the first attempt made, and
 * the same id with different input is refused. So the id is kept for as long as
 * what is being asked for stays the same — "Try again" after a timeout cannot make a
 * second sandbox — and replaced the moment the template, the name or the agent access
 * changes.
 *
 * ## Agent access
 *
 * Chosen here and nowhere else: the API has no update for it, so the dialog says so
 * rather than letting the choice look like a setting that can be revisited. "Only
 * chosen agents" with nobody chosen is a real answer — a sandbox no agent can use —
 * and is sent as such, not folded back into the default.
 */
export function NewSandboxDialog({ onClose }: { onClose: () => void }) {
  // Every namespace the caller may read: a sandbox is not namespaced, only its template is.
  const templates = useSandboxTemplates();
  const invalidateSandboxes = useInvalidateSandboxes();

  const theme = useTheme();
  // Every namespace the caller may read, as the Agents page lists them.
  const agents = useAgentsAcrossNamespaces(null);
  const [restricted, setRestricted] = useState(false);
  const [agentRefs, setAgentRefs] = useState<string[]>([]);
  const agentOptions = useMemo(
    () => (agents.data ?? []).map((agent) => ({ value: agent.ref, label: agent.ref })),
    [agents.data],
  );

  const [templateRef, setTemplateRef] = useState<string>();
  const [name, setName] = useState("");
  const [isCreating, setCreating] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const request = useRef<{ input: string; id: string }>(undefined);

  const options = useMemo(
    () =>
      (templates.data ?? []).map((template) => {
        const ready = isSandboxTemplateReady(template);
        return {
          value: template.ref,
          disabled: !ready,
          label: (
            <span data-testid={`sandbox-template-option-${template.name}`}>
              {template.ref}
              {isDesktopCapable(template) ? <Tag css={{ marginInlineStart: 8 }}>Desktop</Tag> : null}
              {ready ? null : <Tag css={{ marginInlineStart: 8 }}>Not ready</Tag>}
            </span>
          ),
        };
      }),
    [templates.data],
  );

  const validation = useSubmitValidation<"template" | "agents">([
    ...(templateRef ? [] : [{ field: "template" as const, message: "Choose a sandbox template." }]),
    ...(restricted && agentRefs.length > MAX_ACCESS_AGENTS
      ? [{ field: "agents" as const, message: `Choose at most ${MAX_ACCESS_AGENTS} agents.` }]
      : []),
  ]);

  async function create() {
    if (isCreating || !validation.attempt() || !templateRef) return;
    const trimmed = name.trim();
    // Left out entirely when shared, which is what an absent access means. Sorted, so
    // the same agents picked in another order are the same request.
    const agentAccess: SandboxAgentAccess | undefined = restricted
      ? { restricted: true, agents: [...agentRefs].sort().map(parseRef) }
      : undefined;
    const input = JSON.stringify([templateRef, trimmed, agentAccess ?? null]);
    if (request.current?.input !== input) request.current = { input, id: randomId() };

    setCreating(true);
    setFailure(undefined);
    try {
      const sandbox = await apiClient.sandboxes.create({
        template: parseRef(templateRef),
        requestId: request.current.id,
        name: trimmed || undefined,
        agentAccess,
      });
      // Swallowed for the reason `useDeleteConfirm` gives: a failed re-read after a
      // successful create must not report the create as failed.
      await invalidateSandboxes().catch(() => {});
      onClose();
      toastSuccess(`Created sandbox ${sandboxLabel(sandbox)}`);
    } catch (cause: unknown) {
      setFailure(cause);
    } finally {
      setCreating(false);
    }
  }

  return (
    <Modal
      open
      title="New sandbox"
      okText="Create"
      okButtonProps={{ loading: isCreating, "data-testid": "sandbox-create-submit" }}
      cancelText="Cancel"
      onOk={() => void create()}
      onCancel={onClose}
      destroyOnHidden
    >
      {templates.error ? (
        <ReadError
          resource="sandbox templates"
          error={templates.error}
          testId="sandbox-templates-error"
          onRetry={templates.refresh}
        />
      ) : null}
      <FormField
        label="Sandbox template"
        required
        extra="Only a template the controller reports as Ready can start a sandbox."
        {...validation.field("template")}
      >
        <Select
          id="sandbox-template-field"
          data-testid="sandbox-template-select"
          css={{ width: "100%" }}
          showSearch
          optionFilterProp="value"
          placeholder={templates.isEmpty ? "No sandbox templates exist" : "Choose a template"}
          loading={templates.isLoading}
          value={templateRef}
          options={options}
          onChange={(value: string) => setTemplateRef(value)}
        />
      </FormField>
      <FormField label="Name" required={false}>
        <Input
          id="sandbox-name-field"
          data-testid="sandbox-name-input"
          value={name}
          maxLength={MAX_SANDBOX_NAME_LENGTH}
          placeholder="Unnamed"
          onChange={(event) => setName(event.target.value)}
          onPressEnter={() => void create()}
        />
      </FormField>
      <FormField
        label="Agent access"
        required
        htmlFor="sandbox-access-field"
        extra="This cannot be changed after the sandbox is created."
      >
        <Radio.Group
          id="sandbox-access-field"
          aria-label="Agent access"
          data-testid="sandbox-access"
          value={restricted ? "chosen" : "all"}
          onChange={(event) => setRestricted(event.target.value === "chosen")}
          css={{ display: "flex", flexDirection: "column", gap: theme.space(2) }}
          options={[
            {
              value: "all",
              label: (
                <span data-testid="sandbox-access-all">
                  All my agents
                  <Text css={{ display: "block", color: theme.color.textMuted, fontSize: 12 }}>
                    Any agent you talk to can use this sandbox.
                  </Text>
                </span>
              ),
            },
            {
              value: "chosen",
              label: (
                <span data-testid="sandbox-access-chosen">
                  Only chosen agents
                  <Text css={{ display: "block", color: theme.color.textMuted, fontSize: 12 }}>
                    Only these agents can see or use it. You can always use it yourself. Leave
                    empty to keep it to yourself.
                  </Text>
                </span>
              ),
            },
          ]}
        />
      </FormField>
      {restricted ? (
        <FormField label="Agents" required={false} {...validation.field("agents")}>
          <Select
            id="sandbox-access-agents-field"
            data-testid="sandbox-access-agents"
            mode="multiple"
            css={{ width: "100%" }}
            showSearch
            optionFilterProp="value"
            placeholder={
              agents.error
                ? "Could not load your agents"
                : agents.isEmpty
                  ? "You have no agents"
                  : "No agents: only you can use it"
            }
            loading={agents.isLoading}
            value={agentRefs}
            options={agentOptions}
            onChange={(value: string[]) => setAgentRefs(value)}
          />
        </FormField>
      ) : null}
      {restricted && agents.error ? (
        <ReadError
          resource="agents"
          error={agents.error}
          type="warning"
          testId="sandbox-access-agents-error"
          onRetry={agents.refresh}
        />
      ) : null}
      {failure !== undefined ? (
        <SubmitError
          error={failure}
          what="sandbox"
          onRetry={() => void create()}
          data-testid="sandbox-create-error"
        />
      ) : null}
    </Modal>
  );
}
