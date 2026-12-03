import { describe, expect, it } from "vitest";
import { agentAccessDescription, agentAccessLabel, canOpenDesktop, expiresIn, normalizeAgentAccess, isDesktopCapable, isSandboxTemplateReady, sandboxLabel, type Sandbox } from "./sandboxes";
import type { SandboxTemplate } from "./sandboxTemplates";

function template(name: string, annotations?: Record<string, string>, ready = "True"): SandboxTemplate {
  return {
    ref: `kagent/${name}`,
    namespace: "kagent",
    name,
    resource: {
      metadata: { name, namespace: "kagent", annotations },
      status: { conditions: [{ type: "Ready", status: ready }] },
    },
  };
}

function sandbox(overrides: Partial<Sandbox> = {}): Sandbox {
  return {
    id: "2b0f6f0e-6f5d-4f6e-9a55-0d3c1f1f7a10",
    name: "",
    creator: "someone",
    template: "kagent/desktop",
    state: "ready",
    operation: "unspecified",
    createdAt: "",
    expiresAt: "",
    agentAccess: { restricted: false, agents: [] },
    ...overrides,
  };
}

const desktop = template("desktop", { "kagent.dev/desktop": "true" });
const plain = template("plain");

describe("isDesktopCapable", () => {
  it.each([
    ["the annotation set to true", desktop, true],
    ["no annotations", plain, false],
    ["the annotation set to false", template("off", { "kagent.dev/desktop": "false" }), false],
    ["a value that is not exactly true", template("loud", { "kagent.dev/desktop": "True" }), false],
    ["another annotation", template("other", { "kagent.dev/other": "true" }), false],
    ["no template", undefined, false],
  ])("reads %s", (_case, input, expected) => {
    expect(isDesktopCapable(input)).toBe(expected);
  });
});

describe("canOpenDesktop", () => {
  const templates = [desktop, plain];

  it("offers the desktop for a ready sandbox of a desktop-capable template", () => {
    expect(canOpenDesktop(sandbox(), templates)).toBe(true);
  });

  it.each([
    ["its template has no desktop", sandbox({ template: "kagent/plain" })],
    ["it is still being created", sandbox({ state: "creating" })],
    ["it is suspended", sandbox({ state: "suspended" })],
    ["its template is not among those the caller can read", sandbox({ template: "elsewhere/desktop" })],
    ["it names no template", sandbox({ template: undefined })],
  ])("does not when %s", (_case, input) => {
    expect(canOpenDesktop(input, templates)).toBe(false);
  });

  it("does not while the templates have not loaded", () => {
    expect(canOpenDesktop(sandbox(), undefined)).toBe(false);
  });
});

describe("isSandboxTemplateReady", () => {
  it("reads the Ready condition and nothing else", () => {
    expect(isSandboxTemplateReady(desktop)).toBe(true);
    expect(isSandboxTemplateReady(template("preparing", undefined, "False"))).toBe(false);
    expect(
      isSandboxTemplateReady({
        ...plain,
        resource: { metadata: plain.resource.metadata, status: { conditions: [{ type: "EgressPoliciesApplied", status: "True" }] } },
      }),
    ).toBe(false);
  });
});

describe("sandboxLabel", () => {
  it("prefers the reader's name and falls back to a short id", () => {
    expect(sandboxLabel({ id: "2b0f6f0e-6f5d-4f6e-9a55-0d3c1f1f7a10", name: "scratch" })).toBe("scratch");
    expect(sandboxLabel({ id: "2b0f6f0e-6f5d-4f6e-9a55-0d3c1f1f7a10", name: " " })).toBe("2b0f6f0e");
  });
});

describe("expiresIn", () => {
  const now = new Date("2026-12-03T12:00:00Z");

  it.each([
    ["a future expiry", "2026-12-03T12:35:00Z", "in 35 minutes"],
    ["an expiry that has passed", "2026-12-03T11:59:00Z", "Expired"],
    ["an expiry of exactly now", "2026-12-03T12:00:00Z", "Expired"],
    ["no expiry", "", undefined],
    ["an unparseable expiry", "soon", undefined],
  ])("reads %s", (_case, expiresAt, expected) => {
    expect(expiresIn(expiresAt, now)).toBe(expected);
  });
});

describe("normalizeAgentAccess", () => {
  const agent = { namespace: "kagent", name: "browser-agent" };

  it.each([
    ["an absent message, as on every sandbox made before access existed", undefined],
    ["an unrestricted message", { restricted: false, agents: [] }],
    ["a null list from a nil slice", { restricted: false, agents: null }],
  ])("reads %s as shared", (_case, input) => {
    expect(normalizeAgentAccess(input)).toEqual({ restricted: false, agents: [] });
  });

  it("keeps the agents of a restricted access, and only their namespace and name", () => {
    const wire = { restricted: true, agents: [{ ...agent, $typeName: "kagent.api.v1.ResourceReference" }] };
    expect(normalizeAgentAccess(wire)).toEqual({ restricted: true, agents: [agent] });
  });

  it("keeps a restricted access with nobody in it, which admits no agent at all", () => {
    expect(normalizeAgentAccess({ restricted: true })).toEqual({ restricted: true, agents: [] });
    expect(normalizeAgentAccess({ restricted: true, agents: null })).toEqual({ restricted: true, agents: [] });
  });

  it("drops agents listed on an unrestricted access, which the controller would reject", () => {
    expect(normalizeAgentAccess({ restricted: false, agents: [agent] })).toEqual({ restricted: false, agents: [] });
  });
});

describe("agent access wording", () => {
  const one = { namespace: "kagent", name: "browser-agent" };
  const two = { namespace: "analytics", name: "reporter" };

  it.each([
    ["shared", { restricted: false, agents: [] }, "All agents", "Any agent you talk to can use this sandbox."],
    ["restricted to nobody", { restricted: true, agents: [] }, "Private", "No agent can use this sandbox. Only you can."],
    [
      "restricted to one agent",
      { restricted: true, agents: [one] },
      "1 agent",
      "Only this agent can use this sandbox: kagent/browser-agent. You can always use it yourself.",
    ],
    [
      "restricted to several",
      { restricted: true, agents: [one, two] },
      "2 agents",
      "Only these agents can use this sandbox: kagent/browser-agent, analytics/reporter. You can always use it yourself.",
    ],
  ])("words %s", (_case, access, label, description) => {
    expect(agentAccessLabel(access)).toBe(label);
    expect(agentAccessDescription(access)).toBe(description);
  });
});
