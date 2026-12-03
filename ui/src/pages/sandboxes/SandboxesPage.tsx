import { useMemo, useState } from "react";
import { Button, Space, Table, Tag, Tooltip, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Monitor, Plus } from "lucide-react";
import { useTheme } from "@emotion/react";
import { Link } from "react-router-dom";
import { PageFrame } from "@/components/Structure/PageFrame";
import { ReadError } from "@/components/common/ReadError";
import { DeleteResourceButton } from "@/components/table/DeleteResourceButton";
import { RefreshButton } from "@/components/table/RefreshButton";
import { OperationTag, StateTag } from "@/components/agent-instances/InstanceTags";
import { NOT_REPORTED, operationAppearance } from "@/components/agent-instances/instanceLabels";
import { buildPath, paths } from "@/router/routes";
import {
  agentAccessDescription,
  agentAccessLabel,
  apiClient,
  canOpenDesktop,
  expiresIn,
  sandboxLabel,
  useInvalidateSandboxes,
  useSandboxTemplates,
  useSandboxes,
  type Sandbox,
} from "@/api";
import { NewSandboxDialog } from "./NewSandboxDialog";

const { Text } = Typography;

/** Whether the operation in flight is the one the state is already named after. */
function restatesState(sandbox: Sandbox): boolean {
  return (
    (sandbox.operation === "create" && sandbox.state === "creating") ||
    (sandbox.operation === "delete" && sandbox.state === "deleting")
  );
}

/**
 * The caller's own sandboxes.
 *
 * `ListSandboxes` is scoped to whoever is asking — there is no "everyone's" to
 * toggle — and the client follows its pages to the end, so the table is the whole
 * of what the reader has and sorting it in the browser is truthful.
 *
 * ## Where the desktop button comes from
 *
 * A sandbox does not say whether it has a desktop; its template does, by
 * annotation. So the button needs a second read — the templates — and is withheld
 * until that read has answered: if the templates fail to load there are no buttons,
 * and the page says why rather than leaving the reader to wonder where they went.
 */
export function SandboxesPage() {
  const theme = useTheme();
  const sandboxes = useSandboxes();
  const templates = useSandboxTemplates();
  const invalidateSandboxes = useInvalidateSandboxes();
  const [isCreating, setCreating] = useState(false);

  const { data, isLoading, error, isEmpty } = sandboxes;

  const columns: ColumnsType<Sandbox> = useMemo(
    () => [
      {
        title: "Name",
        key: "name",
        render: (_, row) => (
          <Space orientation="vertical" size={0}>
            <Text data-testid={`sandbox-name-${row.id}`}>{sandboxLabel(row)}</Text>
            <Text css={{ color: theme.color.textMuted, fontFamily: theme.font.mono, fontSize: 12 }}>
              {row.id}
            </Text>
          </Space>
        ),
      },
      {
        title: "Template",
        key: "template",
        render: (_, row) => (
          <Text css={{ fontFamily: theme.font.mono, fontSize: 13 }}>{row.template ?? NOT_REPORTED}</Text>
        ),
      },
      {
        title: "State",
        key: "state",
        render: (_, row) => (
          <Space size={4} wrap>
            <StateTag state={row.state} testId={`sandbox-state-${row.id}`} />
            {/* Only what is in flight, and only when the state does not already say
                it: "none in progress" on every row is noise, and so is "Creating"
                twice. */}
            {operationAppearance(row.operation).inProgress && !restatesState(row) ? (
              <OperationTag operation={row.operation} testId={`sandbox-operation-${row.id}`} />
            ) : null}
            {row.failure ? (
              <Text
                css={{ color: theme.color.dangerText, fontSize: 12 }}
                data-testid={`sandbox-failure-${row.id}`}
              >
                {[row.failure.reason, row.failure.message].filter(Boolean).join(": ") ||
                  "The controller recorded a failure without a reason."}
              </Text>
            ) : null}
          </Space>
        ),
      },
      {
        // Text tags, like the state beside it: no cell in this table carries an icon.
        title: "Agent access",
        key: "agentAccess",
        render: (_, row) => (
          <Tooltip title={agentAccessDescription(row.agentAccess)}>
            <Tag
              data-testid={`sandbox-access-${row.id}`}
              data-restricted={String(row.agentAccess.restricted)}
              css={{ marginInlineEnd: 0 }}
            >
              {agentAccessLabel(row.agentAccess)}
            </Tag>
          </Tooltip>
        ),
      },
      {
        title: "Expires",
        key: "expires",
        render: (_, row) => (
          <Tooltip title={row.expiresAt || undefined}>
            <span>{expiresIn(row.expiresAt, new Date()) ?? NOT_REPORTED}</span>
          </Tooltip>
        ),
      },
      {
        title: "",
        key: "actions",
        align: "right",
        render: (_, row) => (
          <Space size={4}>
            {canOpenDesktop(row, templates.data) ? (
              <Link to={buildPath(paths.sandboxDesktop, { id: row.id })}>
                <Button
                  icon={<Monitor size={14} aria-hidden />}
                  data-testid={`sandbox-open-desktop-${row.id}`}
                >
                  Open desktop
                </Button>
              </Link>
            ) : null}
            <DeleteResourceButton
              kind="sandbox"
              name={sandboxLabel(row)}
              description="Everything in the sandbox is discarded, including files and running processes. This cannot be undone."
              onDelete={() => apiClient.sandboxes.remove(row.id)}
              onDeleted={invalidateSandboxes}
            />
          </Space>
        ),
      },
    ],
    [theme, templates.data, invalidateSandboxes],
  );

  return (
    <PageFrame
      title="Sandboxes"
      description="Scratch environments you started from a sandbox template. Each one expires on its own."
      actions={
        <Space size={8}>
          <Button
            type="primary"
            icon={<Plus size={14} />}
            onClick={() => setCreating(true)}
            data-testid="sandboxes-new"
          >
            New sandbox
          </Button>
          <RefreshButton onRefresh={invalidateSandboxes} what="Sandboxes" loading={isLoading} iconOnly />
        </Space>
      }
    >
      <Space orientation="vertical" size="middle" css={{ display: "flex" }}>
        {error ? (
          <ReadError
            resource="sandboxes"
            error={error}
            testId="sandboxes-error"
            onRetry={sandboxes.refresh}
          />
        ) : null}
        {templates.error && !error ? (
          <ReadError
            resource="sandbox templates"
            error={templates.error}
            type="warning"
            title="Could not tell which sandboxes have a desktop"
            description={`That is recorded on the sandbox template, and the templates could not be read: ${templates.error.message}`}
            testId="sandbox-templates-error"
            onRetry={templates.refresh}
          />
        ) : null}

        <Table<Sandbox>
          data-testid="sandboxes-table"
          rowKey="id"
          columns={columns}
          // A failure has its own message above; an empty table beside it would
          // claim "there are none", which is not what a failed read found.
          dataSource={error ? [] : (data ?? [])}
          loading={isLoading}
          pagination={false}
          locale={{ emptyText: isEmpty ? "No sandboxes yet. Start one from a sandbox template." : " " }}
        />
      </Space>

      {isCreating ? <NewSandboxDialog onClose={() => setCreating(false)} /> : null}
    </PageFrame>
  );
}
