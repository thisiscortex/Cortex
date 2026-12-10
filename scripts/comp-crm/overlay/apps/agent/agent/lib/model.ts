import { db } from "@crm/db";
import { readAgentModel } from "@crm/db/settings";
import {
	configuredCortexContextWindow,
	configuredCortexModelId,
	resolveCortexModel,
	type CortexStaticModel,
} from "./cortex-model";

export interface ModelSelection {
	model: CortexStaticModel;
	modelContextWindowTokens: number;
}

export async function selectedModel(): Promise<ModelSelection | null> {
	const managed = configuredCortexModelId();
	if (managed) {
		return {
			model: resolveCortexModel(managed),
			modelContextWindowTokens: configuredCortexContextWindow(),
		};
	}
	try {
		const setting = await readAgentModel(db);
		if (setting.isDefault) return null;
		return {
			model: resolveCortexModel(setting.id),
			modelContextWindowTokens: setting.contextWindowTokens,
		};
	} catch (error) {
		console.error(
			`[agent] could not read the configured model, falling back: ${
				error instanceof Error ? error.message : String(error)
			}`,
		);
		return null;
	}
}
