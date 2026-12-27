import { LibraryController } from "./library.controller";
import {FieldController} from "./field.controller";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { StatsModule } from "../stats/stats.module";
import { TravelPlansController } from "./travel-plans.controller";
import { MapController } from "./map.controller";
import { TravelSearchService } from "./travel-search.service";

@Module({
  imports: [AuthModule, StatsModule],
  controllers: [LibraryController, FieldController, MapController, TravelPlansController],
  providers: [TravelSearchService]
})
export class MapModule {}
