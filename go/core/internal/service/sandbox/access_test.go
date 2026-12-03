package sandbox

import (
	"testing"

	apiv1 "github.com/kagent-dev/kagent/go/api/gen/kagent/api/v1"
)

func agentRef(name string) *apiv1.ResourceReference {
	return &apiv1.ResourceReference{Namespace: "team", Name: name}
}

func TestAgentMayUse(t *testing.T) {
	restrictedTo := func(agents ...*apiv1.ResourceReference) *apiv1.SandboxAgentAccess {
		return &apiv1.SandboxAgentAccess{Restricted: true, Agents: agents}
	}
	scenarios := []struct {
		name   string
		access *apiv1.SandboxAgentAccess
		agent  *apiv1.ResourceReference
		want   bool
	}{
		{"Given a sandbox with no access setting, when any agent uses it, assert that it is admitted", nil, agentRef("helper"), true},
		{"Given an unrestricted sandbox, when any agent uses it, assert that it is admitted", &apiv1.SandboxAgentAccess{}, agentRef("helper"), true},
		{"Given a sandbox restricted to one agent, when that agent uses it, assert that it is admitted", restrictedTo(agentRef("operator")), agentRef("operator"), true},
		{"Given a sandbox restricted to one agent, when another agent uses it, assert that it is refused", restrictedTo(agentRef("operator")), agentRef("helper"), false},
		{"Given a sandbox restricted to an agent, when a same-named agent in another namespace uses it, assert that it is refused", restrictedTo(agentRef("operator")), &apiv1.ResourceReference{Namespace: "other", Name: "operator"}, false},
		{"Given a sandbox restricted to no agents, when an agent uses it, assert that it is refused", restrictedTo(), agentRef("operator"), false},
		{"Given a sandbox restricted to no agents, when its owner uses it directly, assert that the owner is admitted", restrictedTo(), nil, true},
		{"Given a sandbox restricted to one agent, when its owner uses it directly, assert that the owner is admitted", restrictedTo(agentRef("operator")), nil, true},
	}
	for _, scenario := range scenarios {
		t.Run(scenario.name, func(t *testing.T) {
			if got := agentMayUse(scenario.access, scenario.agent); got != scenario.want {
				t.Fatalf("agentMayUse = %v, want %v", got, scenario.want)
			}
		})
	}
}

func TestAccessFor(t *testing.T) {
	t.Run("Given a person, when they create an unrestricted sandbox, assert that no restriction is stored", func(t *testing.T) {
		if got := accessFor(&apiv1.SandboxAgentAccess{}, nil); got != nil {
			t.Fatalf("access = %v, want none", got)
		}
	})
	t.Run("Given a person, when they create a sandbox restricted to two agents, assert that exactly those agents are stored", func(t *testing.T) {
		got := accessFor(&apiv1.SandboxAgentAccess{Restricted: true, Agents: []*apiv1.ResourceReference{agentRef("a"), agentRef("b")}}, nil)
		if !got.GetRestricted() || len(got.GetAgents()) != 2 || got.GetAgents()[0].GetName() != "a" || got.GetAgents()[1].GetName() != "b" {
			t.Fatalf("access = %v", got)
		}
	})
	t.Run("Given an agent, when it creates a restricted sandbox naming other agents, assert that only the creating agent is admitted", func(t *testing.T) {
		got := accessFor(&apiv1.SandboxAgentAccess{Restricted: true, Agents: []*apiv1.ResourceReference{agentRef("someone-else")}}, agentRef("operator"))
		if !got.GetRestricted() || len(got.GetAgents()) != 1 || got.GetAgents()[0].GetName() != "operator" {
			t.Fatalf("access = %v, want only operator", got)
		}
	})
}
