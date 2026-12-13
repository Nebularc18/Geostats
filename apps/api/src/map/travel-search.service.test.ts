import assert from "node:assert/strict";
import test from "node:test";
import { sampleRouteCoordinates, TravelSearchService, travelSearchBounds } from "./travel-search.service";

test("place autocomplete sends the query without loading or sending home coordinates", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://photon.komoot.io");
    assert.deepEqual([...url.searchParams], [["q", "Karlskrona"], ["limit", "6"]]);
    return new Response(JSON.stringify({ features: [] }));
  });
  const service = new TravelSearchService({
    geocachingProfile: { findUnique: async () => assert.fail("Autocomplete must not read home coordinates") }
  } as never, {} as never);

  assert.deepEqual(await service.suggestPlaces("privacy-test-user", "  Karlskrona  "), { suggestions: [] });
  assert.deepEqual(await service.suggestPlaces("privacy-test-user", "Karlskrona"), { suggestions: [] });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("travel pool summary includes every imported cache type and found state", async () => {
  const prisma = {
    userCacheData: {
      findMany: async () => [
        { cache: { cacheType: "Traditional Cache", finds: [] } },
        { cache: { cacheType: "Multi-cache", finds: [{ id: "find-1" }] } },
        { cache: { cacheType: "Traditional Cache", finds: [] } },
        { cache: { cacheType: null, finds: [] } }
      ]
    }
  };
  const service = new TravelSearchService(prisma as never, { snapshotForUser: async () => ({}) } as never);

  assert.deepEqual(await service.poolSummary("user-1"), {
    total: 4,
    found: 1,
    unfound: 3,
    poolTruncated: false,
    types: [
      { name: "Traditional Cache", count: 2 },
      { name: "Multi-cache", count: 1 },
      { name: "Unknown type", count: 1 }
    ]
  });
});

test("travel search bounds cover the requested radius", () => {
  const bounds = travelSearchBounds([{ latitude: 56.1612, longitude: 15.5869 }], 10);

  assert.ok(bounds.minimumLatitude < 56.071);
  assert.ok(bounds.maximumLatitude > 56.251);
  assert.ok((bounds.minimumLongitude ?? 0) < 15.426);
  assert.ok((bounds.maximumLongitude ?? 0) > 15.748);
});

test("nearby search filters geographically and bounds matching cache candidates", async () => {
  let query: Record<string, unknown> | undefined;
  const prisma = {
    userCacheData: {
      findMany: async (input: Record<string, unknown>) => {
        query = input;
        return [];
      }
    }
  };
  const service = new TravelSearchService(prisma as never, { snapshotForUser: async () => ({}) } as never);

  const result = await service.search("user-1", {
    mode: "nearby",
    origin: "Karlskrona",
    radiusKm: 10,
    includeFound: false,
    mysteryCaches: [],
    originPlace: { label: "Karlskrona", latitude: 56.1612, longitude: 15.5869 }
  });

  assert.equal(query!.take, 1000);
  assert.deepEqual(query!.orderBy, { id: "asc" });
  const bounds = travelSearchBounds([{ latitude: 56.1612, longitude: 15.5869 }], 10);
  assert.deepEqual((query!.where as any).cache.OR[0], {
    latitude: { gte: bounds.minimumLatitude, lte: bounds.maximumLatitude },
    longitude: { gte: bounds.minimumLongitude, lte: bounds.maximumLongitude }
  });
  assert.equal(result.importedCacheCount, 0);
  assert.equal(result.poolTruncated, false);
});

test("route sampling preserves endpoints and uses a bounded number of points", () => {
  const coordinates = Array.from({ length: 2501 }, (_, index) => ({ latitude: index, longitude: -index }));

  const sampled = sampleRouteCoordinates(coordinates, 2000);

  assert.equal(sampled.length, 2000);
  assert.deepEqual(sampled[0], coordinates[0]);
  assert.deepEqual(sampled.at(-1), coordinates.at(-1));
});

test("travel search bounds route geometry before coverage and ranking", async () => {
  const originalFetch = globalThis.fetch;
  const geometry = Array.from({ length: 2001 }, (_, index) => [index / 1000, index / 1000] as [number, number]);
  // The skipped midpoint would add thousands of kilometres to the coverage scan.
  geometry[1000] = [40, 40];
  globalThis.fetch = async () => new Response(JSON.stringify({
    code: "Ok",
    routes: [{ distance: 1234, duration: 567, geometry: { coordinates: geometry } }]
  }), { status: 200 });
  const cache = {
    id: "cache-1",
    gcCode: "GCCACHE",
    name: "Cache",
    cacheType: "Traditional Cache",
    difficulty: 1,
    terrain: 1,
    size: "Micro",
    latitude: 0,
    longitude: 0,
    country: null,
    region: null,
    county: null,
    finds: [],
    corrections: []
  };
  const prisma = { userCacheData: { findMany: async () => [{ cache }] } };
  const service = new TravelSearchService(prisma as never, { snapshotForUser: async () => ({}) } as never);

  try {
    const result = await service.search("user-1", {
      mode: "route",
      origin: "Origin",
      destination: "Destination",
      radiusKm: 10,
      includeFound: false,
      mysteryCaches: [],
      originPlace: { label: "Origin", latitude: 0, longitude: 0 },
      destinationPlace: { label: "Destination", latitude: 2, longitude: 2 }
    });

    assert.equal(result.importedCacheCount, 1);
    assert.equal(result.poolTruncated, false);
    assert.equal(result.coverage?.sections.length, 8);
    assert.deepEqual(result.route, {
      distanceMeters: 1234,
      durationSeconds: 567,
      geometryPointCount: 2000,
      originalGeometryPointCount: 2001,
      geometryTruncated: true
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("nearby results include an older corrected cache beyond the first 5,000 candidates", async () => {
  const source = Array.from({ length: 5002 }, (_, index) => ({
    id: String(index).padStart(5, "0"),
    cache: {
      id: `cache-${index}`, gcCode: `GC${index}`, name: `Cache ${index}`,
      metadataTrusted: true, cacheType: "Traditional Cache", difficulty: 1, terrain: 1, size: null,
      latitude: 56.2, longitude: 15.58, country: null, region: null, county: null,
      finds: index === 5000 ? [{ id: "found" }] : [],
      corrections: index >= 5000 ? [{ latitude: 56.16, longitude: 15.58 }] : []
    }
  }));
  const prisma = {
    userCacheData: {
      findMany: async ({ take, where }: any) => source.filter((row) => !where.id || row.id > where.id.gt).slice(0, take)
    }
  };
  const service = new TravelSearchService(prisma as never, { snapshotForUser: async () => ({}) } as never);
  const result = await service.search("owner", {
    mode: "nearby", origin: "Origin", radiusKm: 10, includeFound: false, mysteryCaches: [],
    originPlace: { label: "Origin", latitude: 56.16, longitude: 15.58 }
  });
  assert.equal(result.importedCacheCount, 5002);
  assert.equal(result.recommendations[0]?.gcCode, "GC5001");
  assert.ok(!result.recommendations.some(({ gcCode }) => gcCode === "GC5000"));
  assert.equal(result.resultsTruncated, true);
  assert.equal(result.poolTruncated, false);
});

test("travel checks current stats and finds gaps for an imported pool with no history", async () => {
  const prisma = { userCacheData: { findMany: async () => [{
    id: "row", cache: {
      id: "cache", gcCode: "GCPOOL", name: "Imported", cacheType: "Traditional Cache",
      metadataTrusted: true, latitude: 56.16, longitude: 15.58, difficulty: 2, terrain: 3,
      hiddenDate: new Date("2002-07-01"), county: "Blekinge", finds: [], corrections: []
    }
  }] } };
  const service = new TravelSearchService(prisma as never, {
    snapshotForUser: async (userId: string) => {
      assert.equal(userId, "owner");
      return { difficultyTerrain: [], hiddenMonthMatrix: [], counties: [] };
    }
  } as never);
  const result = await service.search("owner", {
    mode: "nearby", origin: "Origin", radiusKm: 10, includeFound: false, mysteryCaches: [],
    gapFilters: ["missing_dt", "missing_jasmer", "missing_county"],
    originPlace: { label: "Origin", latitude: 56.16, longitude: 15.58 }
  });
  assert.deepEqual(result.recommendations[0]?.fillsGaps, ["Missing D/T 2.0/3.0", "Missing Jasmer 2002-07", "New county: Blekinge"]);
});

test("an exact target is applied before ranking, with personal mystery coordinates and listing metadata",async()=>{
 const listing={gcCode:"GC123",difficulty:2,terrain:3,metadataTrusted:true,userData:[{raw:{}}],finds:[],hides:[],hiddenDate:new Date("2003-05-01")}
 const prisma={cache:{findMany:async()=>[listing]},userCacheData:{findMany:async()=>[]}}
 const service=new TravelSearchService(prisma as never,{snapshotForUser:async()=>({})} as never)
 const input={mode:"nearby" as const,origin:"Town",originPlace:{label:"Town",latitude:56,longitude:15},includeFound:false,radiusKm:10,mysteryCaches:[{id:"mine",name:"Puzzle",gcCode:"GC123",latitude:56.01,longitude:15}]}
 for(const rows of [[{raw:{}}], []]) {
 listing.userData=rows
 for(const target of ["2003-05","2.0/3.0"]){
 const result=await service.search("one",{...input,target})
 assert.equal(result.recommendations[0]?.latitude,56.01)
 }
 assert.equal((await service.search("one",{...input,target:"2004-01"})).recommendations.length,0)
 }
 listing.metadataTrusted=false
 assert.equal((await service.search("one",{...input,target:"2.0/3.0"})).recommendations.length,0)
})
