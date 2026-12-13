import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { AuthUser } from "@geostats/shared";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import { PrismaService } from "../common/prisma.service";

import { lockImportAccount } from "../imports/import-storage";
import { checkJournalCapacity } from "./journal-capacity";
import { text, codes, entryData } from "./field-data";
const MAX_GROUPS = 20;
const MAX_MEMBERS = 50;

@Controller("field")
@UseGuards(AuthGuard)
export class FieldController {
  constructor(private readonly prisma: PrismaService) {}
  @Get("found-mysteries")
  async foundMysteries(@CurrentUser() user: AuthUser) {
    const workspaces = await this.prisma.mysteryWorkspace.findMany({
      where: { ownerId: user.id },
      select: { gcCode: true },
    });
    const codes = workspaces.flatMap((w) => (w.gcCode ? [w.gcCode] : []));
    const rows = await this.prisma.cache.findMany({
      where: { gcCode: { in: codes }, finds: { some: { userId: user.id } } },
      select: { gcCode: true },
    });
    return rows.map((r) => r.gcCode);
  }
  @Get()
  async entries(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.fieldEntry.findMany({
      where: { userId: user.id },
      orderBy: { day: "desc" },
      select: { id: true, kind: true, title: true, note: true, day: true },
    });
    const photos = await this.prisma.fieldEntry.findMany({
      where: { userId: user.id, photo: { not: null } },
      select: { id: true },
    });
    const ids = new Set(photos.map((p) => p.id));
    return rows.map((row) => ({ ...row, hasPhoto: ids.has(row.id) }));
  }
  @Get("photo/:id")
  async photo(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return (
      (await this.prisma.fieldEntry.findFirst({ where: { id, userId: user.id }, select: { photo: true } })) ?? {
        photo: null,
      }
    );
  }
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>) {
    const { kind, day, title, note, photo } = entryData(body);
    return this.prisma.$transaction(async (tx) => {
      await lockImportAccount(tx, user.id);
      const entry = await tx.fieldEntry.create({
        data: { userId: user.id, kind, day, title, note, photo },
        select: { id: true },
      });
      await checkJournalCapacity(tx, user.id);
      return entry;
    });
  }
  @Delete("entries/:id")
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.prisma.fieldEntry.deleteMany({ where: { id, userId: user.id } });
  }
  @Get("clubs")
  async list(@CurrentUser() user: AuthUser) {
    const clubs = await this.prisma.club.findMany({
      where: { members: { some: { userId: user.id } } },
      take: MAX_GROUPS,
      include: { members: { take: MAX_MEMBERS, include: { user: { select: { username: true } } }, orderBy: { updatedAt: "desc" } } },
    });
    return clubs.map(({ id, title, codes, userId, invite, members }) => ({
      id,
      title,
      codes,
      invite: user.id === userId ? invite : undefined,
      members: members.map((m) => ({
        me: m.userId === user.id,
        name: m.user.username,
        votes: m.votes,
        completed: m.completed,
        message: m.message,
        updatedAt: m.updatedAt,
      })),
    }));
  }
  @Post("clubs")
  async start(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>) {
    const title = text(body?.title, 100),
      list = codes(body.codes);
    if (!list.length) throw new BadRequestException("Add a GC code");
    return this.prisma.$transaction(async tx => {
      await lockImportAccount(tx, user.id);
      if (await tx.clubMember.count({ where: { userId: user.id } }) >= MAX_GROUPS)
        throw new BadRequestException("Leave a group before creating another (limit 20).");
      return tx.club.create({
        data: {
          userId: user.id,
          title,
          codes: list,
          invite: randomBytes(18).toString("hex"),
          members: { create: { userId: user.id, votes: [], completed: [] } },
        },
        select: { id: true },
      });
    });
  }
  @Post("join")
  async join(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>) {
    const invite = text(body?.invite, 36);
    return this.prisma.$transaction(async tx => {
      await lockImportAccount(tx, user.id);
      const [club] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Club" WHERE invite = ${invite} FOR NO KEY UPDATE
      `;
      if (!club) throw new NotFoundException("Invitation unavailable");
      const key = { userId: user.id, clubId: club.id };
      if (await tx.clubMember.findFirst({ where: key })) return { count: 0 };
      if (await tx.clubMember.count({ where: { userId: user.id } }) >= MAX_GROUPS)
        throw new BadRequestException("Leave a group before joining another (limit 20).");
      if (await tx.clubMember.count({ where: { clubId: club.id } }) >= MAX_MEMBERS)
        throw new BadRequestException("This group already has 50 members.");
      return tx.clubMember.createMany({ data: [{ ...key, votes: [], completed: [] }] });
    });
  }
  @Put("clubs/:id")
  async vote(@CurrentUser() user: AuthUser, @Param("id") clubId: string, @Body() body: Record<string, unknown>) {
    const club = await this.prisma.club.findFirst({ where: { id: clubId, members: { some: { userId: user.id } } } });
    if (!club) throw new NotFoundException();
    const data = {
      votes: codes(body?.votes, club.codes),
      completed: codes(body.completed, club.codes),
      message: text(body.message, 500, true),
    };
    return this.prisma.clubMember.updateMany({ where: { clubId, userId: user.id }, data });
  }
  @Delete("clubs/:id")
  async leave(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    const result = await this.prisma.club.deleteMany({ where: { id, userId: user.id } });
    return result.count ? result : this.prisma.clubMember.deleteMany({ where: { clubId: id, userId: user.id } });
  }
}
