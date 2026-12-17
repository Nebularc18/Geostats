import test from "node:test";
import assert from "node:assert/strict";
import { runScript, scriptRule } from "./project-gc-runtime";
import { ChallengeCheckersService } from "./challenge-checkers.service";
import { ChallengeCheckersController } from "./challenge-checkers.controller";

const service = new ChallengeCheckersService({} as never, {} as never);
const controller = new ChallengeCheckersController(service);
const find = (gcCode: string, month: string) => ({
  foundAt: new Date("2025-01-01"), foundDate: new Date("2025-01-01"),
  cache: { gcCode, name: "Åland", cacheType: "Traditional Cache", country: "Sweden",
    region: null, county: null, hiddenDate: new Date(month + "-01"), difficulty: 2, terrain: 1 }
});
const history = [find("GCA", "2020-01"), find("GCB", "2020-02"), find("GCB", "2020-02")];
const script = `
local args={...}
local p=args[1]
local found={}
local rows=PGC.GetFinds(p.profileId,{fields={"hidden","gccode"},order="OLDESTFIRST",excludeDupFinds=true,filter={country="Sweden"}})
for _,row in ipairs(rows) do found[row.hidden:sub(1,7)]=true end
for i=1,p.config.months do
  if not found[string.format("2020-%02d",i)] then return {ok=false} end
end
return {ok=#rows==2, html="<b>ignore</b>"}
`;

test("combined paste runs a placement-month range with the supplied tag", async () => {
  assert.throws(() => service.importProjectGc({ script }), /separate tag/);
  const result = await controller.importProjectGc({ id: "owner" } as never, { script: script + '\nTAG CONFIG: {"months":2}' });
  const rule = result.rules[0]!;
  assert.ok(rule.type === "PROJECT_GC_SCRIPT");
  assert.equal(await runScript("owner", rule, history), true);
  assert.equal(await runScript("owner", { ...rule, config: '{"months":3}' }, history), false);
});

const prefix = "local p=...; local rows=PGC.GetFinds(p.profileId); ";
test("script-only paste works without a made-up config and has no host libraries", async () => {
  const script = prefix + "return {ok=not os and not io and not require and not debug and not load and not js and not _G and #rows==3 and PGC.DistanceHaversine(0,0,0,1)>110000}";
  const rule = (await controller.importProjectGc({ id: "owner" } as never, { script })).rules[0]!;
  assert.ok(rule.type === "PROJECT_GC_SCRIPT");
  assert.equal(await runScript("owner", rule, history), true);
});

test("syntax, missing APIs, unsupported fields, filters and invalid verdicts stop the check", async () => {
  await assert.rejects(controller.importProjectGc({ id: "owner" } as never, { script: prefix + "return {" }), /syntax/);
  for (const suffix of [
    "return {ok=PGC.GetSouvenirs(p.profileId)}",
    "return {ok=rows[1].elevation==nil}",
    "return {ok=#PGC.GetFinds(p.profileId,{filter={unknown=1}})>0}",
    "return {ok=1}"
  ]) await assert.rejects(runScript("owner", scriptRule(prefix + suffix, "{}"), history), /unavailable|Unsupported|boolean/);
});

test("an infinite script is terminated and the next check still runs", async () => {
  await assert.rejects(runScript("owner", scriptRule(prefix + "while true do end", "{}"), []), /time limit/);
  assert.equal(await runScript("owner", scriptRule(prefix + "return {ok=false}", "{}"), []), false);
});

test("projects signed GPX attributes into Project-GC mask fields", async () => {
  const script = `local p=...
    local rows=PGC.GetFinds(p.profileId,{fields={"attributes_set","attributes_unset"}})
    local all=PGC.GetFinds(p.profileId,{})
    local selected=PGC.GetFinds(p.profileId,{fields={"attributes_set_1","attributes_unset_3"}})
    return {ok=rows[1].attributes_set_3==64 and rows[1].attributes_unset_1==1
      and all[1].attributes_set_2==0 and all[1].attributes_unset_2==0
      and selected[1].attributes_set_1==0 and selected[1].attributes_unset_3==0}`;
  const row = history[0]!;
  const raw = { attributes: { attribute: [{ id: 71, inc: 1 }, { id: 1, inc: 0 }] } };
  assert.equal(await runScript("owner", scriptRule(script, "{}"), [{ ...row, cache: { ...row.cache, raw } }]), true);
});

test("souvenir-only checker uses dated snapshots and distinguishes missing and empty", async () => {
  const script = `local p=...
    local list=PGC.GetSouvenirs(p.profileId,{order="OLDESTFIRST"})
    return {ok=#list==2 and list[1].title=="First"}`;
  const data = JSON.stringify({ souvenirs: [
    { title: "Later", date_discovered: "2025-01-02" }, { title: "First", date_discovered: "2025-01-01" }
  ] });
  const rule = (await controller.importProjectGc({ id: "owner" } as never, { script, data })).rules[0]!;
  assert.ok(rule.type === "PROJECT_GC_SCRIPT");
  assert.equal(await runScript("owner", rule, []), true);
  assert.equal(await runScript("owner", { ...rule, data: '{"souvenirs":[]}' }, []), false);
  await assert.rejects(runScript("owner", { ...rule, data: undefined }, []), /Souvenirs unavailable/);
});

test("bookmark snapshots work directly and as traveling exclusions", async () => {
  const script = `local p=...
    local list=PGC.GetBookmarklist("BMABC")
    local rows=PGC.GetFinds(p.profileId,{excludeTravelingGeocaches=true})
    return {ok=#rows==1 and rows[1].gccode==list[1]}`;
  const data = JSON.stringify({ bookmarks: { BMABC: ["GCA"], BMAFMJR: ["GCB"] } });
  assert.equal(await runScript("owner", scriptRule(script, "{}", data), history), true);
  await assert.rejects(runScript("owner", scriptRule(script, "{}"), history), /Bookmark list unavailable/);
});

test("rankings use comparison caches, include ties and respect archive and scope rules", async () => {
  const cache = (gccode: string, elevation: number, archived=false) => ({ gccode, elevation, country: "Sweden", archived, disabled: false });
  const data = JSON.stringify({ ranking: { country: "Sweden", complete: true, caches: [
    cache("GCX", 200, true), cache("GCA", 120), cache("GCB", 120), cache("GCZ", -5)
  ] } });
  const script = `local opts={limit=1,filter={country="Sweden"}}
    local high=PGC.GetHighestCaches(opts)
    local low=PGC.GetLowestCaches(opts)
    return {ok=#high==3 and high[1].gccode=="GCX" and #low==1 and low[1].elevation==-5}`;
  assert.equal(await runScript("owner", scriptRule(script, "{}", data), []), true);
  await assert.rejects(runScript("owner", scriptRule(script.replace("Sweden", "Norway"), "{}", data), []), /complete catalog/);
  assert.throws(() => scriptRule(script, "{}", data.replace("true", "false")), /complete ranking/);
});

test("find elevation uses the imported value including zero", async () => {
  const row = history[0]!;
  assert.equal(await runScript("owner", scriptRule(prefix + "return {ok=rows[1].elevation==0}", "{}"),
    [{ ...row, cache: { ...row.cache, raw: { ele: { text: "0" } } } }]), true);
});

test("browser extremes support only the captured country and first place", async () => {
  const script = 'local rows=PGC.GetHighestCaches({limit=1,filter={country="Sweden"}}); return {ok=rows[1].gccode=="GCABC"}';
  const data = JSON.stringify({ extremes: { country: "Sweden", highest: { country: "Sweden", gccode: "GCABC", elevation: 570 } } });
  assert.equal(await runScript("owner", scriptRule(script, "{}", data), []), true);
  for (const changed of [script.replace("limit=1","limit=2"), script.replace("Sweden","Norway"), script.replace("Highest","Lowest"),script.replace("country=", 'region="South",country=')]) {
    await assert.rejects(runScript("owner", scriptRule(changed,"{}",data), []), /first place|not captured|complete comparison/);
  }
});

test("one owner cannot occupy both workers during validation or execution", async () => {
  const rule = scriptRule(prefix + "return {ok=true}", "{}");
  const first = runScript("owner", rule, []);
  await assert.rejects(runScript("owner", rule), /busy/);
  await Promise.all([first, runScript("other", rule, [])]);
  await runScript("owner", rule);
});
