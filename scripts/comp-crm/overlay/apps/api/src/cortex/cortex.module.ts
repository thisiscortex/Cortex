import { Module } from "@nestjs/common";
import { ActivitiesModule } from "../activities/activities.module";
import { CompaniesModule } from "../companies/companies.module";
import { ContactsModule } from "../contacts/contacts.module";
import { DealsModule } from "../deals/deals.module";
import { SearchModule } from "../search/search.module";
import { SettingsModule } from "../settings/settings.module";
import { UsersModule } from "../users/users.module";
import { CortexController } from "./cortex.controller";
import { CortexService } from "./cortex.service";

@Module({
	imports: [
		ContactsModule,
		CompaniesModule,
		DealsModule,
		ActivitiesModule,
		SearchModule,
		SettingsModule,
		UsersModule,
	],
	controllers: [CortexController],
	providers: [CortexService],
})
export class CortexModule {}
