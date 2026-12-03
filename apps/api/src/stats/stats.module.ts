import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PrismaService } from "../common/prisma.service";
import { CountryBadgesService } from "./country-badges.service";
import { PublicStatsController } from "./public-stats.controller";
import { StatsController } from "./stats.controller";
import { StatsService } from "./stats.service";

@Module({
  imports: [AuthModule],
  controllers: [StatsController, PublicStatsController],
  providers: [StatsService, CountryBadgesService, PrismaService],
  exports: [StatsService]
})
export class StatsModule {}
