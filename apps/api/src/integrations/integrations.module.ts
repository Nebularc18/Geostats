import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CollectorModule } from "../collector/collector.module";
import { PrismaService } from "../common/prisma.service";
import { WorldTravelerController } from "./world-traveler.controller";
import { WorldTravelerService } from "./world-traveler.service";

@Module({
  imports: [AuthModule, CollectorModule],
  controllers: [WorldTravelerController],
  providers: [PrismaService, WorldTravelerService],
  exports: [WorldTravelerService],
})
export class IntegrationsModule {}
