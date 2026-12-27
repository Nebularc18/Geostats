import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { GLOBAL_MODULE_METADATA, MODULE_METADATA } from "@nestjs/common/constants";
import { PrismaModule } from "./prisma.module";
import { PrismaService } from "./prisma.service";

test("PrismaModule is a global singleton module and no app/feature module re-provides PrismaService", async () => {
  const previousJwtSecret = process.env.JWT_SECRET;
  if (!process.env.JWT_SECRET) process.env.JWT_SECRET = "test-jwt-secret";
  try {
    assert.equal(Reflect.getMetadata(GLOBAL_MODULE_METADATA, PrismaModule), true);
    assert.deepEqual(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PrismaModule), [PrismaService]);
    assert.deepEqual(Reflect.getMetadata(MODULE_METADATA.EXPORTS, PrismaModule), [PrismaService]);

    const { AppModule } = await import("../app.module");
    const appImports = (Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule) as unknown[] | undefined) ?? [];
    const appProviders = (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AppModule) as unknown[] | undefined) ?? [];
    assert.equal(appImports.includes(PrismaModule), true, "AppModule must import PrismaModule");
    assert.equal(appProviders.includes(PrismaService), false, "AppModule must not directly provide PrismaService");

    const featureModules = [
      (await import("../admin/admin.module")).AdminModule,
      (await import("../auth/auth.module")).AuthModule,
      (await import("../challenge-checkers/challenge-checkers.module")).ChallengeCheckersModule,
      (await import("../collector/collector.module")).CollectorModule,
      (await import("../goals/goals.module")).GoalsModule,
      (await import("../imports/imports.module")).ImportsModule,
      (await import("../integrations/integrations.module")).IntegrationsModule,
      (await import("../map/map.module")).MapModule,
      (await import("../mysteries/mysteries.module")).MysteriesModule,
      (await import("../portability/portability.module")).PortabilityModule,
      (await import("../profile/profile.module")).ProfileModule,
      (await import("../stats/stats.module")).StatsModule,
      (await import("../trackables/trackables.module")).TrackablesModule,
    ];
    for (const mod of featureModules) {
      const providers = (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, mod) as unknown[] | undefined) ?? [];
      assert.equal(
        providers.includes(PrismaService),
        false,
        `${mod.name} must not re-provide PrismaService`
      );
    }
  } finally {
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  }
});
