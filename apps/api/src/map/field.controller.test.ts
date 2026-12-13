import test from "node:test";
import assert from "node:assert/strict";
import { FieldController } from "./field.controller";
import { entryData, codes } from "./field-data";
const user = { id: "me" } as never;
test("journal validates dates, photos and GC codes and drops foreign fields", () => {
  const input = { kind: "DNF", title: "GC123", day: "2024-02-29", note: "visit", photo: null };
  assert.deepEqual(entryData({ ...input, userId: "someone" }), input);
  for (const invalid of [{ day: "2025-02-29" }, { title: "abc" }, { photo: "data:image/svg+xml,test" }])
    assert.throws(() => entryData({ ...input, ...invalid }));
});
test("private photos and deletion are scoped to this user", async () => {
  const query = async ({ where }: { where: object }) => {
    assert.deepEqual(where, { id: "entry", userId: "me" });
    return null;
  };
  const controller = new FieldController({ fieldEntry: { findFirst: query, deleteMany: query } } as never);
  await controller.photo(user, "entry");
  await controller.remove(user, "entry");
});
test("votes require membership and valid stops, duplicates do not inflate scores", async () => {
  const controller = new FieldController({
    club: {
      findFirst: async ({ where }: any) => {
        assert.deepEqual(where.members, { some: { userId: "me" } });
        return null;
      },
    },
  } as never);
  await assert.rejects(controller.vote(user, "group", { votes: [] }));
  assert.throws(() => codes(["GC2"], ["GC1"]));
  assert.deepEqual(codes(["gc1", "GC1"], ["GC1"]), ["GC1"]);
});
test("non-owner never gets the invitation or account IDs", async () => {
  const controller = new FieldController({
    club: {
      findMany: async () => [
        { id: "group", invite: "secret", userId: "another", members: [{ userId: "me", user: { username: "member" } }] },
      ],
    },
  } as never);
  const result = await controller.list(user);
  assert.equal(result[0]?.invite, undefined);
  assert.equal(result[0]?.members[0]?.me, true);
  assert.equal(JSON.stringify(result).includes("userId"), false);
});
import { latestListingFind } from "./field-data";
test("latest listing find ignores DNFs and returns no other log content", () => {
  assert.equal(
    latestListingFind({
      cache: {
        logs: {
          log: [
            { type: "Found it", date: "2026-02-14T12:00:00Z", text: "private" },
            { type: "Didn't find it", date: "2026-02-15" },
          ],
        },
      },
    }),
    "2026-02-14",
  );
});

test("club limits apply to both creation and joining while repeat joins remain safe", async () => {
  let memberships = 20, members = 1, joined = false;
  const tx = {
    $queryRaw: async () => [{ id: "club" }],
    clubMember: {
      findFirst: async () => joined ? { userId: "me" } : null,
      count: async ({ where }: { where: { userId?: string } }) => where.userId ? memberships : members,
    },
  };
  const controller = new FieldController({ $transaction: (run: any) => run(tx) } as never);
  const invite = { invite: "example" };
  await assert.rejects(controller.start(user, { title: "Test", codes: ["GC1"] }), /limit 20/);
  await assert.rejects(controller.join(user, invite), /limit 20/);
  memberships = 1;
  members = 50;
  await assert.rejects(controller.join(user, invite), /50 members/);
  joined = true;
  assert.equal((await controller.join(user, invite)).count, 0);
});
