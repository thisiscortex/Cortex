import { db } from "@crm/db";
import { DEFAULT_AGENT_MODEL } from "@crm/db/settings";
import { defineAgent, defineDynamic, type AgentDefinition } from "eve";
import { z } from "zod";
import { attribute, purposeOf } from "../../lib/session-purpose";
import { configuredCortexModelId, resolveCortexModel } from "../../lib/cortex-model";

const fallback = configuredCortexModelId() ?? DEFAULT_AGENT_MODEL.id;

const agent: AgentDefinition = defineAgent({
	description:
		"Execute one immutable deployed CRM agent version and persist its result and every side effect.",
	model: defineDynamic({
		fallback: resolveCortexModel(fallback),
		events: {
			"session.started": async (_event, ctx) => {
				if (purposeOf(ctx) !== "team-agent") return null;
				const runId = attribute(ctx, "runId");
				if (!runId) return null;
				const run = await db.agentRun.findUnique({
					where: { id: runId },
					select: { version: { select: { modelId: true, modelContextWindowTokens: true } } },
				});
				return run
					? { model: resolveCortexModel(run.version.modelId), modelContextWindowTokens: run.version.modelContextWindowTokens }
					: null;
			},
		},
	}),
	outputSchema: z.object({
		summary: z.string().min(1).max(1000),
		result: z.record(z.string(), z.unknown()).nullable(),
	}),
	limits: {
		maxInputTokensPerSession: 500_000,
		maxOutputTokensPerSession: 40_000,
		sessionTimeoutMs: 24 * 60 * 60 * 1000,
	},
});

export default agent;
