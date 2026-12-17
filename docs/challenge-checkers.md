# Challenge checker coverage

Create or edit a checker on the website. The website and mobile app run saved rules through the same API. Published results use the owner's imported finds. A GC code links a checker to a cache. It does not supply the requirements.

## Choosing a rule

| Requirement | Rule and interpretation |
| --- | --- |
| Number of finds | Total finds counts eligible find logs. |
| Cache properties | Cache type, size, difficulty, terrain, minimum Favorite points and positive attribute each count matching finds. |
| Geography | Location counts finds in one country, region or county. Distinct countries counts unique caches per country and checks the total separately. It excludes the challenge itself. |
| Calendar | Unique calendar days counts month/day pairs across years. Calendar with a daily minimum can require several finds per date and allow February 29 to be skipped for a full grid. |
| Streak | Consecutive logged dates, up to a 365-day target. |
| When found | Month of year and weekday count finds on the selected month or weekday. |
| When placed | Unique placement months counts different year/month pairs. It does not require an unbroken range. |
| Difficulty and terrain | The grid counts different rating pairs, up to 81. |
| Variety | Distinct types groups equivalent names such as Mystery and Unknown. |
| Attribute by month | Each configured month has its own target. The overall target counts months meeting that threshold. |
| Cache birthdays | Match the placement month and day. Optional requirements cover age range, combined age, distinct ages and one oldest cache per date. |
| Alphabet | Cover each requested initial using cache names or counties. |
| Imported filtered count | Project-GC count accepts supported filters together. Alternative filter sets count a matching log once. |

Multiple manual rules must all pass. Each scans the find history independently. For example, separate rules for Sweden and Mystery caches do not establish that the Mystery finds were in Sweden. Use a supported filtered count for that requirement.

## Paste a Project-GC checker

In **Import from Project-GC**, paste the complete Lua source or choose a Lua file. If the checker reads a separate tag, paste its JSON in the tag field. For a single paste, append a line starting with `TAG CONFIG:` followed by the JSON. For example, this checker counts unique caches in a specified country.

```lua
local p = ...
local rows = PGC.GetFinds(p.profileId, {
  filter = {country = p.config.country},
  excludeDupFinds = true
})
return {ok = #rows >= p.config.minimum}
TAG CONFIG: {"country":"Sweden","minimum":10}
```

Choose **Use imported rules**, enter the name and challenge GC code, then **Save and run**. If the script reads a config but its tag is genuinely empty, enter `{}`. The same script can be used by multiple caches with different requirements.

## Import limits

Geostats translates supported variants of seven Project-GC script families with their JSON tags. These cover filtered counts, calendars, distinct types, Generic Country, monthly attributes, birthdays and alphabets. The country importer recognizes the reviewed Generic Country release in the repository.

Other find-based scripts can run in a time-limited Lua WebAssembly worker. They must read at least one supported data source and return a table with a boolean `ok`. Custom scripts run alone. They can perform calculations such as testing continuous placement months or comparing Haversine distances. Only the verdict is used. Published results omit the source, config and script-generated HTML and log text.

Each account can store up to 1,000 checkers and 16 MiB of combined rules, scripts and snapshots. Saves and restores that exceed either limit roll back. Only one Lua operation per checker owner can run at a time, including validation and public runs.

The worker provides Lua string, math, table and UTF-8 functions, basic iteration, `PGC.DistanceHaversine`, `PGC.ProfileId2Name` for the current profile and a silent `PGC.print`. The profile ID is a local token. The worker has no login or network connection. Runs are limited to four seconds, 48 MiB of Lua allocations and 20,000 finds (10,000 for published results).

Supported find data includes GC codes, cache names, types, sizes, ratings, placement and visit dates, country, region, county, coordinates, attribute masks and Favorite points. Supported options include field selection, order, duplicate removal, limits and filters for geography, codes, types, sizes, ratings, dates and minimum Favorite points. Missing metadata can affect results.

The runtime implements a subset of the [Project-GC Lua interface](https://project-gc.com/doxygen/lua-sandbox/classPGC__LUA__Sandbox.html). Use the listing’s linked checker if you lack the comparison data or the checker requires other sources such as hides or another user’s history. An import checks syntax. A run can still encounter unsupported operations.

## Souvenirs, bookmark lists and elevation

Open **Checker data** inside the Project-GC importer. Install browser helper 2.21.0 or later and reload Geostats. Start one collection at a time.

1. Choose **Collect souvenirs**, enter a BM code and choose **Collect list**, or enter the country as shown on Project-GC and choose **Collect highest and lowest**.
2. Sign in on the source site if prompted. For Project-GC, select the country and run the Map NESW query without other filters. For bookmark lists and souvenirs, keep the newly opened tab open. During the 15-minute session the helper follows visible Next and Load more controls and scrolls for lazy-loaded entries. It saves rows before advancing, waits for new entries and pauses on a stalled page. Click the floating Geostats button on the source tab to pause or resume. If a pager is unrecognized, advance it manually and wait for the count to update. If sign-in interrupted the session, restart collection after signing in.
3. Review the rows and total in Geostats. Check for skipped dates, hidden pages, missing ties or different country selections before choosing **Confirm and attach**. Cancel if the data is incomplete. Attaching replaces the selected dataset and keeps other bookmark lists and data sections.
4. Choose **Use imported rules** and **Save and run**. For automatic updates, enable **Refresh daily on this browser** on the saved checker. Session cookies and sign-in details stay in the browser.

The helper recognizes year-first dates and English month names. Ambiguous dates are skipped. Project-GC capture uses English Highest and Lowest labels and explicit meter values. It supplies one reported cache per direction for a single country, only for a matching country-only limit of one. It cannot establish all tied caches. Use a complete comparison catalog for larger, tied or filtered rankings. A full catalog takes precedence over captured extremes.

### Browser helper updates

For self-hosted installations, set the web service’s `WEB_ORIGIN` to the public Geostats URL. Both Compose files pass this setting to the web service.

Install the helper through **Imports → Install or update** and keep Tampermonkey update checks enabled. Tampermonkey checks the published version on its own schedule. Reload existing tabs after an update. Geostats shows the update status on **Imports** when the helper and script manager report it.

If you pasted or edited the script, Tampermonkey may skip automatic updates. Save any custom edits first, then reinstall once from the Geostats link. If the link opens as text, copy the link address into **Tampermonkey Dashboard → Utilities → Install from URL**. The optional checker scheduler is separate and is not required for helper updates.

### Automatic refresh

The helper checks immediately when enabled and then every 24 hours from any open Geostats page. It catches up when you return. The setting is per checker and browser. Keep the same Geostats and source accounts signed in. Background tabs collect existing souvenir, bookmark and country extreme snapshots. The helper closes its source tabs when finished. Editing or starting a manual import suspends automatic collection in that tab.

To refresh with all Geostats tabs closed, keep Chrome or Edge running and install the optional scheduler in the same browser profile.

1. Under **Refresh when Geostats is closed**, choose **Download scheduler** and unzip the file.
2. Open **Manage extensions**, enable **Developer mode**, choose **Load unpacked** and select the extracted folder. Keep the folder in place.
3. Reload Geostats once with **Refresh daily on this browser** enabled on the checkers you want to update.

The scheduler stores the next wake time and opens a temporary Geostats background tab when an update is due. It closes that tab after the check. If the browser was closed, overdue checks resume after startup. Uncheck daily refresh on every checker to stop scheduling. The extension is scoped to the Geostats site that provided the download.

Refresh saves changed data and reruns the checker, including updates that affect published results. Missing data, changed souvenir history, unverified list removals and concurrent checker edits keep the previous snapshot. Failed captures retry after an hour when the scheduler or a Geostats page is available. Project-GC must expose the requested country through a supported map query. Complete ranking catalogs still require manual updates.

### Manual data entry

Alternatively, paste JSON with just the sections your script needs. The snapshot is stored with your checker and included in your private export. Published results show the verdict and omit the snapshot. You can also replace the data and re-import manually. No credentials or cookies are needed.

```json
{
  "souvenirs": [{"title":"Example","date_discovered":"2025-01-01"}],
  "bookmarks": {"BMEXAMPLE":["GCABC","GCDEF"]},
  "ranking": {
    "country":"Example",
    "complete":true,
    "caches":[
      {"gccode":"GCABC","country":"Example","elevation":124,"archived":false,"disabled":false},
      {"gccode":"GCDEF","country":"Example","elevation":-4,"archived":false,"disabled":false}
    ]
  }
}
```

- `PGC.GetSouvenirs` sorts your dated records. Include `souvenir_guid`, `pgc_group`, `image_path` or `thumb_path` when required by the script.
- `PGC.GetBookmarklist` looks up GC codes by BM code. The reviewed Generic Country checker and traveling cache exclusions use `BMAFMJR`. An explicitly empty list means no entries. A missing list is unavailable.
- `PGC.GetFinds` reads elevation in meters from your own GPX or GSAK import. `PGC.GetHighestCaches` and `PGC.GetLowestCaches` rank the separate comparison catalog, including ties. Provide every cache in the requested country, including unfound caches, plus fields used in filters such as region, type and difficulty. A country catalog requires a matching country filter. Use `*` only for complete global data.
- The snapshot limit is 750,000 characters. Geostats cannot independently verify coverage, freshness or agreement with Project-GC elevations. If the catalog is incomplete or too large, use the listing’s linked checker.

## Verification

Run the API test suite with `pnpm --filter @geostats/api test`. The coverage test requires a case for every rule in the TypeScript union. It exercises saving, listing, editing, owned and public evaluation, evidence and an empty history with a simulated database. Importer tests exercise supported script patterns and rejected variants. These tests do not compare a user's live history with Project-GC.
