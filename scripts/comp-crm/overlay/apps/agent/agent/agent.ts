import "@crm/env/load";

import { DEFAULT_AGENT_MODEL } from "@crm/db/settings";
import { onTelemetryProblem, syncVersion } from "@crm/telemetry";
import { defineAgent, defineDynamic, type AgentDefinition } from "eve";
import { logCapabilities } from "./lib/capabilities";
import { configuredCortexModelId, resolveCortexModel } from "./lib/cortex-model";
import { selectedModel } from "./lib/model";

void logCapabilities();
onTelemetryProblem((message) => console.debug(`[telemetry] ${message}`));
void syncVersion();

const fallback = configuredCortexModelId() ?? DEFAULT_AGENT_MODEL.id;

const agent: AgentDefinition = defineAgent({
	model: defineDynamic({
		fallback: resolveCortexModel(fallback),
		events: { "session.started": () => selectedModel() },
	}),
	limits: {
		maxInputTokensPerSession: 500_000,
		maxOutputTokensPerSession: 50_000,
		sessionTimeoutMs: 30 * 24 * 60 * 60 * 1000,
	},
});

export default agent;
