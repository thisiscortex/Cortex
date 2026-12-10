import { DEFAULT_AGENT_MODEL } from "@crm/db/settings";
import { defineAgent, defineDynamic, type AgentDefinition } from "eve";
import { z } from "zod";
import { configuredCortexModelId, resolveCortexModel } from "../../lib/cortex-model";
import { selectedModel } from "../../lib/model";

const fallback = configuredCortexModelId() ?? DEFAULT_AGENT_MODEL.id;

const agent: AgentDefinition = defineAgent({
	description:
		"Turn one private CRM builder-chat request into a validated, reviewable team-agent version without deploying it.",
	model: defineDynamic({
		fallback: resolveCortexModel(fallback),
		events: { "session.started": () => selectedModel() },
	}),
	outputSchema: z.object({
		status: z.literal("draft_ready"),
		summary: z.string().min(1).max(1000),
		agentId: z.string().min(1),
		versionId: z.string().min(1),
	}),
	limits: {
		maxInputTokensPerSession: 100_000,
		maxOutputTokensPerSession: 10_000,
		sessionTimeoutMs: 24 * 60 * 60 * 1000,
	},
});

export default agent;
