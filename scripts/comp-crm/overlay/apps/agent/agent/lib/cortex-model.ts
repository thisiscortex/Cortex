import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { AgentModelDefinition } from "eve";

const PREFIX = "cortex-crm/";
export type CortexStaticModel = Exclude<AgentModelDefinition, { readonly kind: "eve:dynamic" }>;

let provider: ReturnType<typeof createOpenAICompatible> | null = null;

function cortexProvider() {
	if (provider) return provider;
	const baseURL = process.env.CORTEX_LLM_BASE_URL?.trim();
	const apiKey = process.env.CORTEX_LLM_TOKEN?.trim();
	if (!baseURL || !apiKey) return null;
	provider = createOpenAICompatible({
		name: "cortex-crm",
		baseURL,
		apiKey,
		supportsStructuredOutputs: true,
	});
	return provider;
}

export function resolveCortexModel(modelId: string): CortexStaticModel {
	if (!modelId.startsWith(PREFIX)) return modelId;
	const current = cortexProvider();
	if (!current) throw new Error("Cortex CRM model bridge is not configured.");
	return current.chatModel(modelId);
}

export function configuredCortexModelId(): string | null {
	const id = process.env.CORTEX_LLM_MODEL_ID?.trim();
	return id?.startsWith(PREFIX) ? id : null;
}

export function configuredCortexContextWindow(): number {
	const value = Number(process.env.CORTEX_LLM_CONTEXT_WINDOW);
	return Number.isInteger(value) && value >= 16_000 ? value : 200_000;
}
