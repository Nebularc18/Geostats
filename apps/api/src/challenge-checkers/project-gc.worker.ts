import { parentPort, workerData } from "node:worker_threads";
import { LuaFactory } from "wasmoon";

// Only copy plain data into the VM. Never expose a host callback, JS proxy,
// module loader, file handle or a Lua function that can recover the host globals.
const harness = `
local checked, problem = false, nil
local function unsupported(message)
  problem = message
  error(message)
end
local allowed = {}
for key in ("gccode cache_name type difficulty terrain size latitude longitude hidden country region county visitdate elevation favorite_points"):gmatch("%S+") do allowed[key]=true end
for _,key in ipairs({"attributes_set","attributes_unset"}) do
  allowed[key]=true
  for i=1,3 do allowed[key.."_"..i]=true end
end
local exact = {country="country",region="region",county="county",gccodes="gccode",types="type",sizes="size",difficulties="difficulty",terrains="terrain"}
local bounds = {minVisitDate="visitdate",maxVisitDate="visitdate",minHiddenDate="hidden",maxHiddenDate="hidden",minFavoritePoints="favorite_points"}
local function accepts(row, filter)
  for key, choice in pairs(filter) do
    local field = exact[key] or bounds[key]
    if not field then unsupported("Unsupported GetFinds filter") end
    local value = row[field]
    if value == nil then unsupported("Missing imported field: "..field) end
    if exact[key] then
      local match = false
      if type(choice) ~= "table" then choice = {choice} end
      for _,v in ipairs(choice) do if value == v then match = true end end
      if not match then return false end
    elseif key:sub(1,3)=="min" then
      if value < choice then return false end
    elseif value > choice then return false end
  end
  return true
end
local ownProfile = params.profileId
local function copyRow(row)
  local copy={}
  for k,v in pairs(row) do copy[k]=v end
  return setmetatable(copy,{__index=function() unsupported("Missing snapshot field. Add the requested metadata.") end})
end
local function souvenirs(id,opts)
  if id~=ownProfile then unsupported("Only your own souvenirs are available") end
  if not snapshot.souvenirs then unsupported("Souvenirs unavailable. Add your souvenirs to checker data.") end
  opts=opts or {}
  for key in pairs(opts) do if key~="order" then unsupported("Unsupported souvenir option") end end
  local oldest=opts.order=="OLDESTFIRST"
  if opts.order and not oldest and opts.order~="NEWESTFIRST" then unsupported("Unsupported souvenir order") end
  local rows={}
  for i,row in ipairs(snapshot.souvenirs) do rows[i]=copyRow(row) end
  table.sort(rows,function(a,b)
    if oldest then return a.date_discovered<b.date_discovered end
    return a.date_discovered>b.date_discovered
  end)
  checked=true
  return rows
end
local function bookmark(code,opts)
  for key in pairs(opts or {}) do if key~="useCache" then unsupported("Unsupported bookmark option") end end
  local list=snapshot.bookmarks and snapshot.bookmarks[string.upper(code)]
  if not list then unsupported("Bookmark list unavailable. Add the requested BM list to checker data.") end
  local rows={}
  for i,gc in ipairs(list) do rows[i]=gc end
  checked=true
  return rows
end
local function ranking(opts,highest)
  local catalog=snapshot.ranking
  opts=opts or {}
  for k in pairs(opts) do
    if k~="limit" and k~="filter" and k~="dontCountArchivedTowardsLimit" and k~="dontCountDisabledTowardsLimit" and k~="alternativeDBCluster" then
      unsupported("Unsupported ranking option")
    end
  end
  local limit=opts.limit or 100
  assert(limit>=1 and limit<=1000 and limit%1==0)
  local f=opts.filter or {}
  if not catalog and snapshot.extremes then
    local extremes=snapshot.extremes
    local country=f.country
    if type(country)=="table" and #country==1 then country=country[1] end
    if limit~=1 or country~=extremes.country or opts.dontCountArchivedTowardsLimit==false or opts.dontCountDisabledTowardsLimit then
      unsupported("Captured extremes support first place for the selected country only. Supply a complete ranking catalog.")
    end
    for key in pairs(f) do
      if key~="country" then unsupported("Filtered rankings need a complete comparison catalog.") end
    end
    local row=extremes[highest and "highest" or "lowest"]
    if not row then unsupported("Requested extreme was not captured.") end
    checked=true
    return {copyRow(row)}
  end
  if not catalog then unsupported("Elevation ranking unavailable. Add a complete comparison catalog.") end
  if catalog.country~="*" and f.country~=catalog.country and not
    (type(f.country)=="table" and #f.country==1 and f.country[1]==catalog.country) then
    unsupported("Ranking requires a complete catalog for the requested area.")
  end
  local filter={}
  for k,v in pairs(f) do
    if k=="requiredFP" then filter.minFavoritePoints=v
    elseif k=="excludeArchived" or k=="excludeDisabled" or k=="excludeOwner" then
    elseif exact[k] or k=="minHiddenDate" then filter[k]=v
    else unsupported("Unsupported elevation filter") end
  end
  local rows={}
  for _,row in ipairs(catalog.caches) do
    if f.excludeOwner and row.owner_id==nil then unsupported("Missing ranking owner_id") end
    if not (f.excludeArchived and row.archived or f.excludeDisabled and row.disabled or
      f.excludeOwner and row.owner_id==f.excludeOwner) and accepts(row,filter) then rows[#rows+1]=copyRow(row) end
  end
  table.sort(rows,function(a,b)
    if a.elevation==b.elevation then return a.gccode<b.gccode end
    if highest then return a.elevation>b.elevation end
    return a.elevation<b.elevation
  end)
  local result,count,cutoff={},0,nil
  for _,row in ipairs(rows) do
    if cutoff and row.elevation~=cutoff then break end
    result[#result+1]=row
    if not (row.archived and opts.dontCountArchivedTowardsLimit~=false or row.disabled and opts.dontCountDisabledTowardsLimit) then
      count=count+1
      if count==limit then cutoff=row.elevation end
    end
  end
  checked=true
  return result
end
local function getFinds(id, opts)
  if id ~= ownProfile then unsupported("Only your own finds are available") end
  opts = opts or {}
  for key,value in pairs(opts) do
    if key~="filter" and key~="fields" and key~="limit" and key~="order" and key~="excludeDupFinds"
      and key~="excludeTravelingGeocaches" and not (key=="includeLabCaches" and value==false) then
      unsupported("Unsupported GetFinds option")
    end
  end
  for key in pairs(opts.filter or {}) do
    if not exact[key] and not bounds[key] then unsupported("Unsupported GetFinds filter") end
  end
  for _,field in ipairs(opts.fields or {}) do
    if not allowed[field] then unsupported("Unsupported GetFinds field") end
  end
  if opts.order and opts.order~="OLDESTFIRST" and opts.order~="NEWESTFIRST" then unsupported("Unsupported find order") end
  local excluded={}
  if opts.excludeTravelingGeocaches then
    for _,code in ipairs(bookmark("BMAFMJR")) do excluded[code]=true end
  end
  local result,seen = {},{}
  for _,row in ipairs(history) do
    if not excluded[row.gccode] and accepts(row, opts.filter or {}) and not (opts.excludeDupFinds and seen[row.gccode]) then
      seen[row.gccode]=true
      local copy = {}
      if opts.fields and #opts.fields>0 then
        for _,field in ipairs(opts.fields) do
          if field=="attributes_set" or field=="attributes_unset" then
            for i=1,3 do copy[field.."_"..i]=row[field.."_"..i] or 0 end
          else copy[field]=row[field] end
        end
      else
        for k,v in pairs(row) do copy[k]=v end
      end
      result[#result+1]=setmetatable(copy,{__index=function(_,k)
        if k=="elevation" then unsupported("Elevation unavailable for an imported find.") end
        if not allowed[k] then unsupported("Unsupported find field") end
      end})
    end
  end
  if opts.order~="OLDESTFIRST" then
    for i=1,#result//2 do local j=#result-i+1; result[i],result[j]=result[j],result[i] end
  end
  if opts.limit then
    assert(math.type(opts.limit)=="integer" and opts.limit>=0)
    for i=#result,opts.limit+1,-1 do result[i]=nil end
  end
  checked=true
  return result
end
local function distance(a,b,c,d)
  local lat1,lat2 = math.rad(a),math.rad(c)
  local h = math.sin((lat2-lat1)/2)^2 + math.cos(lat1)*math.cos(lat2)*math.sin(math.rad(d-b)/2)^2
  return 12742000 * math.asin(math.min(1,math.sqrt(h)))
end
local pgc = setmetatable({
  GetSouvenirs=souvenirs, GetBookmarklist=bookmark,
  GetHighestCaches=function(opts) return ranking(opts,true) end,
  GetLowestCaches=function(opts) return ranking(opts,false) end,
  GetFinds=getFinds, DistanceHaversine=distance, print=function() end,
  ProfileId2Name=function(id) if id==params.profileId then return params.profileName end end
},{__index=function() unsupported("This script requires an unavailable Project-GC function") end})
local function library(t)
  local copy={}
  for k,v in pairs(t) do copy[k]=v end
  return copy
end
string.dump=nil
local env = {PGC=pgc, assert=assert,error=error,ipairs=ipairs,pairs=pairs,next=next,select=select,
  tonumber=tonumber,tostring=tostring,type=type,unpack=table.unpack,math=library(math),
  table=library(table),string=library(string),utf8=library(utf8),print=pgc.print}
local fn = load(source,"checker","t",env)
if not fn then return "Invalid Lua syntax. Paste the complete checker source." end
if validateOnly then return true end
local success, verdict = pcall(fn,params)
if problem then return problem end
if not success then return "Checker failed. Check the tag config, find fields and supported functions." end
if not checked or type(verdict)~="table" or type(verdict.ok)~="boolean" then
  return "Checker must read imported data and return a boolean ok verdict."
end
return verdict.ok
`;

// Wasmoon maps undefined to Lua nil but does not accept JS null without a proxy.
function removeNulls(value: unknown) {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (child === null) delete (value as Record<string, unknown>)[key];
    else removeNulls(child);
  }
}

async function run() {
  removeNulls(workerData);
  const lua = await new LuaFactory().createEngine({ enableProxy: false, injectObjects: false, traceAllocations: true });
  try {
    lua.global.setMemoryMax(48 * 1024 * 1024);
    for (const [key, value] of Object.entries(workerData)) lua.global.set(key, value);
    parentPort!.postMessage(lua.doStringSync(harness));
  } finally {
    lua.global.close();
  }
}

void run().catch(() => parentPort!.postMessage("Checker exceeded its resources or could not run."));
