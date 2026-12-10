import { BadRequestException, Injectable } from "@nestjs/common";
import { z } from "zod";
import { ActivitiesService } from "../activities/activities.service";
import { activityCreateInput, completeInput, timelineInput } from "../activities/activities.contracts";
import { CompaniesService } from "../companies/companies.service";
import { companyCreateInput, companyIdInput, companyUpdateArgs } from "../companies/companies.contracts";
import { ContactsService } from "../contacts/contacts.service";
import { contactCreateInput, contactIdInput, contactUpdateArgs } from "../contacts/contacts.contracts";
import { DealsService } from "../deals/deals.service";
import {
	dealAttachContactInput,
	dealCreateInput,
	dealDetachContactInput,
	dealIdInput,
	dealUpdateArgs,
	setStageInput,
} from "../deals/deals.contracts";
import { SearchService } from "../search/search.service";
import { SettingsService } from "../settings/settings.service";
import { UsersService } from "../users/users.service";

const PRINCIPAL_ID = "cortex-agent-service-principal";
const rpcInput = z.object({
	tool: z.enum([
		"search_records", "get_contact", "get_company", "get_deal", "list_activities",
		"create_contact", "update_contact", "create_company", "update_company",
		"create_deal", "update_deal", "set_deal_stage", "attach_deal_contact",
		"detach_deal_contact", "create_activity", "complete_task",
	]),
	args: z.record(z.string(), z.unknown()).default({}),
});

const modelSyncInput = z.object({
	modelId: z.string().startsWith("cortex-crm/"),
	contextWindowTokens: z.number().int().min(16_000).max(2_000_000),
});

@Injectable()
export class CortexService {
	constructor(
		private readonly contacts: ContactsService,
		private readonly companies: CompaniesService,
		private readonly deals: DealsService,
		private readonly activities: ActivitiesService,
		private readonly search: SearchService,
		private readonly settings: SettingsService,
		private readonly users: UsersService,
	) {}

	private async principal(): Promise<string> {
		return this.users.ensureServicePrincipal({
			id: PRINCIPAL_ID,
			name: "Cortex Agent",
			email: "cortex-agent@local.invalid",
		});
	}

	async modelSync(raw: unknown) {
		const input = modelSyncInput.parse(raw);
		await this.settings.setManagedAgentModel({
			modelId: input.modelId,
			contextWindowTokens: input.contextWindowTokens,
		});
		return { ok: true, modelId: input.modelId };
	}

	async rpc(raw: unknown): Promise<unknown> {
		const { tool, args } = rpcInput.parse(raw);
		switch (tool) {
			case "search_records": {
				const q = z.object({ query: z.string().trim().min(2).max(200) }).parse(args);
				return this.search.quick(q.query);
			}
			case "get_contact": return this.contacts.byId(contactIdInput.parse(args).id);
			case "get_company": return this.companies.byId(companyIdInput.parse(args).id);
			case "get_deal": return this.deals.byId(dealIdInput.parse(args).id);
			case "list_activities": return this.activities.timeline(timelineInput.parse(args));
				case "create_contact": {
					return this.contacts.create(contactCreateInput.parse(args));
			}
			case "update_contact": {
				const input = contactUpdateArgs.parse(args);
				return this.contacts.update(input.id, input.data);
			}
				case "create_company": {
					return this.companies.create(companyCreateInput.parse(args));
			}
			case "update_company": {
				const input = companyUpdateArgs.parse(args);
				return this.companies.update(input.id, input.data);
			}
				case "create_deal": {
					const servicePrincipalId = await this.principal();
					const { companyId } = z.object({ companyId: z.string().min(1) }).parse(args);
					const ownerId = await this.users.resolveAgentDealOwner(companyId, servicePrincipalId);
					return this.deals.create(dealCreateInput.parse({ ...args, ownerId }));
			}
			case "update_deal": {
				const input = dealUpdateArgs.parse(args);
				return this.deals.update(input.id, input.data);
			}
			case "set_deal_stage": return this.deals.setStage(setStageInput.parse(args), await this.principal());
			case "attach_deal_contact": return this.deals.attachContact(dealAttachContactInput.parse(args));
			case "detach_deal_contact": return this.deals.detachContact(dealDetachContactInput.parse(args));
			case "create_activity": return this.activities.create(activityCreateInput.parse(args), await this.principal());
			case "complete_task": {
				const input = completeInput.parse(args);
				return this.activities.complete(input.id, input.completed);
			}
			default: throw new BadRequestException("Unsupported Cortex CRM tool.");
		}
	}
}
