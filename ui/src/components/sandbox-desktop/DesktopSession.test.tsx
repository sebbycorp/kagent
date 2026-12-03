import { ThemeProvider } from "@emotion/react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/api";
import { themeFor } from "@/theme/theme";
import { DesktopSession } from "./DesktopSession";
import type { ViewerEvent } from "./desktopStatus";
import type { DesktopMode } from "./desktopControl";

/*
 * The viewer is the one part that needs a VNC server, so it is replaced by something
 * that records what it was asked to show and lets a test play the connection's events.
 * Everything else — the start call, the mode, what the sandbox is told — is the real
 * session against a spied client.
 */
const viewer = vi.hoisted(() => ({
  props: undefined as { viewOnly: boolean; onEvent: (event: ViewerEvent) => void; onClipboard: (text: string) => void } | undefined,
  pasted: [] as string[],
}));

vi.mock("./DesktopViewer", async () => {
  const { useImperativeHandle } = await import("react");
  function FakeViewer(props: NonNullable<typeof viewer.props> & { ref?: React.Ref<{ pasteText(text: string): boolean }> }) {
    viewer.props = props;
    useImperativeHandle(props.ref, () => ({
      pasteText(text: string) {
        viewer.pasted.push(text);
        return true;
      },
    }));
    return <div data-testid="fake-viewer" data-view-only={String(props.viewOnly)} />;
  }
  return { default: FakeViewer };
});

const SANDBOX = "3d5f8a12-7c44-4e0b-9b1a-6f2e0c8d4a01";

let startDesktop: ReturnType<typeof vi.spyOn>;
let setDesktopControl: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  viewer.props = undefined;
  viewer.pasted = [];
  startDesktop = vi.spyOn(apiClient.sandboxes, "startDesktop").mockResolvedValue(undefined);
  setDesktopControl = vi.spyOn(apiClient.sandboxes, "setDesktopControl").mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

function open(initialMode: DesktopMode) {
  return render(
    <ThemeProvider theme={themeFor("dark")}>
      <DesktopSession sandboxId={SANDBOX} initialMode={initialMode} />
    </ThemeProvider>,
  );
}

/** Opens a session and plays it through to a live connection. */
async function connected(initialMode: DesktopMode) {
  const view = open(initialMode);
  await screen.findByTestId("fake-viewer");
  act(() => viewer.props?.onEvent({ type: "connected" }));
  await waitFor(() => expect(screen.getByTestId("sandbox-desktop-status")).toHaveAttribute("data-phase", "connected"));
  return view;
}

const owners = () => setDesktopControl.mock.calls.map((call: unknown[]) => call[1]);

describe("DesktopSession control", () => {
  it("starts the desktop before connecting, and tells the sandbox nothing until connected", async () => {
    open("driving");
    await screen.findByTestId("fake-viewer");
    expect(startDesktop).toHaveBeenCalledWith(SANDBOX, expect.anything());
    expect(setDesktopControl).not.toHaveBeenCalled();
  });

  it("marks a person as driving once connected, when it opens driving", async () => {
    await connected("driving");
    expect(owners()).toEqual(["human"]);
    expect(screen.getByTestId("fake-viewer")).toHaveAttribute("data-view-only", "false");
    expect(screen.getByTestId("sandbox-desktop-hint")).toHaveTextContent("The agent's input is blocked until you hand back.");
  });

  it("leaves the agent in control and sends no input, when it opens watching", async () => {
    await connected("watching");
    expect(owners()).toEqual(["agent"]);
    expect(screen.getByTestId("fake-viewer")).toHaveAttribute("data-view-only", "true");
    expect(screen.getByTestId("sandbox-desktop-hint")).toHaveTextContent("The agent has the mouse and keyboard.");
    expect(screen.getByTestId("sandbox-desktop-paste")).toBeDisabled();
  });

  it("switches both the viewer and the sandbox when the mode changes", async () => {
    await connected("watching");
    fireEvent.click(screen.getByText("I'm driving"));
    await waitFor(() => expect(owners()).toEqual(["agent", "human"]));
    expect(screen.getByTestId("fake-viewer")).toHaveAttribute("data-view-only", "false");
  });

  it("keeps what the person picked and warns when the sandbox could not be told", async () => {
    await connected("watching");
    setDesktopControl.mockRejectedValueOnce(new Error("desktop-control exited with code 127"));
    fireEvent.click(screen.getByText("I'm driving"));
    expect(await screen.findByTestId("sandbox-desktop-control-warning")).toHaveTextContent("exited with code 127");
    expect(screen.getByTestId("fake-viewer")).toHaveAttribute("data-view-only", "false");
    expect(screen.getByTestId("sandbox-desktop")).toHaveAttribute("data-mode", "driving");
  });

  it("hands control back on Disconnect when a person was driving", async () => {
    await connected("driving");
    fireEvent.click(screen.getByTestId("sandbox-desktop-disconnect"));
    expect(owners()).toEqual(["human", "agent"]);
    expect(screen.queryByTestId("fake-viewer")).not.toBeInTheDocument();
  });

  it("hands control back on unmount when a person was driving, even if that call fails", async () => {
    const view = await connected("driving");
    setDesktopControl.mockRejectedValueOnce(new Error("sandbox is gone"));
    expect(() => view.unmount()).not.toThrow();
    expect(owners()).toEqual(["human", "agent"]);
  });

  it("hands control back when the connection drops", async () => {
    await connected("driving");
    act(() => viewer.props?.onEvent({ type: "disconnected", clean: false }));
    expect(owners()).toEqual(["human", "agent"]);
  });

  it("sends no hand-back when the agent already had control", async () => {
    const view = await connected("watching");
    fireEvent.click(screen.getByTestId("sandbox-desktop-disconnect"));
    view.unmount();
    expect(owners()).toEqual(["agent"]);
  });
});

describe("DesktopSession clipboard", () => {
  it("offers what was copied inside the desktop once something has been", async () => {
    await connected("watching");
    expect(screen.getByTestId("sandbox-desktop-copy")).toBeDisabled();
    act(() => viewer.props?.onClipboard("from the desktop"));
    expect(screen.getByTestId("sandbox-desktop-copy")).toBeEnabled();
  });

  it("falls back to a box to paste into when the browser will not hand over the clipboard", async () => {
    // jsdom has no clipboard API, which is the refusal this is about.
    await connected("driving");
    fireEvent.click(screen.getByTestId("sandbox-desktop-paste"));
    const box = await screen.findByTestId("sandbox-desktop-paste-text");
    fireEvent.change(box, { target: { value: "typed by hand" } });
    fireEvent.click(screen.getByTestId("sandbox-desktop-paste-send"));
    expect(viewer.pasted).toEqual(["typed by hand"]);
    await waitFor(() =>
      expect(screen.getByTestId("sandbox-desktop-hint")).toHaveTextContent("Press Ctrl+V inside the desktop"),
    );
  });
});
