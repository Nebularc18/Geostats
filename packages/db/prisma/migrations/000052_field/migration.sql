CREATE TABLE "FieldEntry" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "kind" TEXT NOT NULL, "day" TEXT NOT NULL, "title" TEXT NOT NULL, "note" TEXT NOT NULL, "photo" TEXT, "portableId" TEXT
);
CREATE UNIQUE INDEX "FieldEntry_userId_portableId_key" ON "FieldEntry"("userId","portableId");
CREATE INDEX "FieldEntry_userId_day_idx" ON "FieldEntry"("userId","day");
CREATE TABLE "Club" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "invite" TEXT NOT NULL UNIQUE, "title" TEXT NOT NULL, "codes" TEXT[]
);
CREATE INDEX "Club_userId_idx" ON "Club"("userId");
CREATE TABLE "ClubMember" (
 "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "clubId" TEXT NOT NULL REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "votes" TEXT[], "completed" TEXT[], "message" TEXT NOT NULL DEFAULT '', "updatedAt" TIMESTAMP(3) NOT NULL,
 PRIMARY KEY("userId","clubId")
);
CREATE INDEX "ClubMember_clubId_idx" ON "ClubMember"("clubId");
