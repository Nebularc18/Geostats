import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CollectorModule } from "../collector/collector.module";
import { WorldTravelerController } from "./world-traveler.controller";
import { WorldTravelerService } from "./world-traveler.service";

@Module({
  imports: [AuthModule, CollectorModule],
  controllers: [WorldTravelerController],
  providers: [WorldTravelerService],
  exports: [WorldTravelerService],
})
export class IntegrationsModule {}
