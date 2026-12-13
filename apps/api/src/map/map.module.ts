import { LibraryController } from "./library.controller";
import {FieldController} from "./field.controller";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PrismaService } from "../common/prisma.service";
import { StatsModule } from "../stats/stats.module";
import { TravelPlansController } from "./travel-plans.controller";
import { MapController } from "./map.controller";
import { TravelSearchService } from "./travel-search.service";

@Module({
  imports: [AuthModule, StatsModule],
  controllers: [LibraryController, FieldController, MapController, TravelPlansController],
  providers: [PrismaService, TravelSearchService]
})
export class MapModule {}
