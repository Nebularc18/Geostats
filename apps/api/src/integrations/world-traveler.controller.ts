import {
  Controller,
  Delete,
  Get,
  Headers,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import type { AuthUser } from "@geostats/shared";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import { CollectorTokenAuthService } from "../collector/collector-token-auth.service";
import { trustedBaseUrl } from "../collector/collector.controller";
import {
  matchesRevision,
  WORLD_TRAVELER_READ_SCOPE,
  WorldTravelerService,
} from "./world-traveler.service";

@Controller("integrations/world-traveler")
export class WorldTravelerController {
  constructor(
    private readonly worldTraveler: WorldTravelerService,
    private readonly collectorTokenAuth: CollectorTokenAuthService,
  ) {}

  @Get("status")
  @UseGuards(AuthGuard)
  async status(@CurrentUser() user: AuthUser, @Req() request: any) {
    return this.worldTraveler.getStatus(user.id, trustedBaseUrl(request));
  }

  @Post("token")
  @UseGuards(AuthGuard)
  async rotateToken(@CurrentUser() user: AuthUser, @Req() request: any) {
    return this.worldTraveler.rotateToken(user.id, trustedBaseUrl(request));
  }

  @Delete("token")
  @UseGuards(AuthGuard)
  async revokeToken(@CurrentUser() user: AuthUser) {
    return this.worldTraveler.revokeToken(user.id);
  }

  @Get("visited-countries")
  async visitedCountries(
    @Headers("authorization") authorization: string | undefined,
    @Headers("if-none-match") ifNoneMatch: string | undefined,
    @Query("sinceRevision") sinceRevision: string | undefined,
    @Res() response: Response,
    @Query("excludeVisitDatesFor") excludeVisitDatesFor?: string,
    @Query("includeVisitDates") includeVisitDates?: string,
  ) {
    const userId = await this.collectorTokenAuth.userId(
      authorization,
      WORLD_TRAVELER_READ_SCOPE,
    );
    const excludedCountry =
      typeof excludeVisitDatesFor === "string" && /^[A-Z]{2}$/.test(excludeVisitDatesFor)
        ? excludeVisitDatesFor
        : undefined;
    const feed = await this.worldTraveler.getVisitedCountriesFeed(userId, {
      includeVisitDates: includeVisitDates === "1",
      excludeVisitDatesFor: excludedCountry,
    });
    const etag = `"${feed.revision}"`;

    response.setHeader("ETag", etag);
    response.setHeader("Cache-Control", "no-cache, private");
    response.setHeader("Vary", "Authorization");

    if (matchesRevision(feed.revision, ifNoneMatch, sinceRevision)) {
      response.status(304).end();
      return;
    }

    response.status(200).json(feed);
  }
}
