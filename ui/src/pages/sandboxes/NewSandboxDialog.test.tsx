import { ThemeProvider } from "@emotion/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConfigProvider } from "antd";
import { SWRConfig } from "swr";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, type Sandbox } from "@/api";
import { setApiTransport } from "@/api/transport";
import { mockTransport } from "@/mocks/transport";
import { themeFor } from "@/theme/theme";
import { NewSandboxDialog } from "./NewSandboxDialog";

// The templates and agents come from the fixture backend; only the create is watched.
beforeAll(() => setApiTransport(mockTransport));
afterAll(() => setApiTransport(undefined));

const CREATED: Sandbox = {
  id: "11111111-2222-4333-8444-555555555555",
  name: "",
  creator: "alice@example.com",
  template: "kagent/desktop-sandbox",
  state: "ready",
  operation: "unspecified",
  createdAt: "",
  expiresAt: "",
  agentAccess: { restricted: false, agents: [] },
};

let create: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  window.history.replaceState({}, "", "/?mock=ok");
  create = vi.spyOn(apiClient.sandboxes, "create").mockResolvedValue(CREATED);
});
afterEach(() => vi.restoreAllMocks());

function open() {
  const onClose = vi.fn();
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <ThemeProvider theme={themeFor("dark")}>
          <NewSandboxDialog onClose={onClose} />
        </ThemeProvider>
      </ConfigProvider>
    </SWRConfig>,
  );
  return onClose;
}

/** Picks an option of the select with this test id, by the text the option shows. */
async function choose(testId: string, option: string) {
  const select = screen.getByTestId(testId);
  fireEvent.mouseDown(select.querySelector(".ant-select-selector, .ant-select-content") ?? select);
  const options = await screen.findAllByText(option, { selector: ".ant-select-item-option *, .ant-select-item-option-content" });
  fireEvent.click(options[options.length - 1]);
}

const submit = () => fireEvent.click(screen.getByTestId("sandbox-create-submit"));
const lastInput = () => create.mock.calls.at(-1)?.[0] as Parameters<typeof apiClient.sandboxes.create>[0];

describe("NewSandboxDialog agent access", () => {
  it("shares with every agent by default, by sending no access at all", async () => {
    const onClose = open();
    await choose("sandbox-template-select", "kagent/desktop-sandbox");
    submit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(lastInput().template).toEqual({ namespace: "kagent", name: "desktop-sandbox" });
    expect(lastInput().agentAccess).toBeUndefined();
    expect(screen.queryByTestId("sandbox-access-agents")).not.toBeInTheDocument();
  });

  it("sends a restricted access with nobody in it when chosen agents is left empty", async () => {
    const onClose = open();
    await choose("sandbox-template-select", "kagent/desktop-sandbox");
    fireEvent.click(screen.getByTestId("sandbox-access-chosen"));
    expect(await screen.findByTestId("sandbox-access-agents")).toBeInTheDocument();
    submit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(lastInput().agentAccess).toEqual({ restricted: true, agents: [] });
  });

  it("sends the chosen agents as namespace and name", async () => {
    const onClose = open();
    await choose("sandbox-template-select", "kagent/desktop-sandbox");
    fireEvent.click(screen.getByTestId("sandbox-access-chosen"));
    await screen.findByTestId("sandbox-access-agents");
    await choose("sandbox-access-agents", "kagent/k8s-agent-7f3a91c");
    submit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(lastInput().agentAccess).toEqual({
      restricted: true,
      agents: [{ namespace: "kagent", name: "k8s-agent-7f3a91c" }],
    });
  });

  it("keeps the request id for a retry of the same input and replaces it when the access changes", async () => {
    create.mockRejectedValue(new Error("deadline exceeded"));
    open();
    await choose("sandbox-template-select", "kagent/desktop-sandbox");
    submit();
    await screen.findByTestId("sandbox-create-error");
    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId("sandbox-access-chosen"));
    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(3));

    const ids = create.mock.calls.map((call: unknown[]) => (call[0] as { requestId: string }).requestId);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("says the choice is permanent", () => {
    open();
    expect(screen.getByText("This cannot be changed after the sandbox is created.")).toBeInTheDocument();
  });
});
