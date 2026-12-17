# Geostats

Self-hosted geocaching statistics, trip planning, and puzzle tracking for the web and Android, built around GPX, Pocket Query, GSAK, and browser-assisted imports.

Geostats does not use Geocaching API partner access. That is a permanent constraint recorded in [AGENTS.md](AGENTS.md). Every feature works from your own GPX or Pocket Query files, GSAK imports, browser-helper captures, or on-device browser sessions, without partner keys, partner OAuth, or shared server accounts.

## Features

- **Statistics and progress.** Track find statistics, milestones, achievement badges, First to Find history, personal goals (yearly targets, Jasmer, D/T grid, counties, streaks, cache types), hides, and received logs.
- **Logbook and maps.** Search your logbook, browse finds and hides on an interactive map, and track country, region, and county coverage on the scratch map. Filter map points by cache metadata, ratings, location, date, and find or hide status.
- **Cache library and travel planner.** Build a personal library of unfound caches, plan drives along OSRM routes, compare route scores, create and import route Pocket Queries with the browser helper, browse coverage sections, shortlist stops, and export an offline GPX reader.
- **Outings.** Use Calendar (including February 29), Trips with Year in Review PNG exports, a private field Journal with photos and DNF tracking, Data quality checks, and invitation-code Groups for shared planning.
- **Mysteries and AI solver journal.** Capture mystery caches from the web browser helper or on-device mobile browser, keep notes, clues, and tried approaches in sync, share context with AI apps, or connect automated solver jobs using revocable Bearer tokens.
- **Trackables.** Maintain a trackable logbook across owned, discovered, retrieved, dropped, visited, and missing states, with last-seen notes and stale-item warnings. Import journeys from Geocaching/GSAK GPX, ZIP/KMZ, CSV, KML, or JSON with deduplicated logs and route maps.
- **Challenge checkers.** Build reusable challenge checkers, track progress toward qualification, and publish shareable result pages. See [supported rules and import limits](docs/challenge-checkers.md).
- **Community and sharing.** Compare summary stats, country coverage, and cache-type finds on the Friends page (visit times stay private), generate downloadable profile HTML, and publish dynamically updated stats and scratch-map embeds.
- **Imports and connectors.** Upload My Finds, My Hides, and Cache List GPX or Pocket Query ZIP files with pre-import previews, sync directly from Windows GSAK via a one-click macro, and run Playwright collectors for received owner logs and Project-GC finder-country stats.
- **Data portability and integrations.** Export or restore a server-independent JSON backup, permanently delete your account and server-side data, or expose a read-only visited-countries feed for World Traveler.
- **Web and mobile clients.** Use the Next.js web app or the Expo Android app against the same NestJS API.

## Stack

- `pnpm` workspaces (Node.js 22, Corepack)
- Next.js web app in `apps/web`
- Expo / React Native mobile app in `apps/mobile`
- NestJS API in `apps/api`
- BullMQ worker in `apps/worker`
- Playwright collector utilities in `apps/tools`
- Prisma schema and migrations in `packages/db`
- Shared types and utilities in `packages/shared`
- Statistics calculations in `packages/stats`
- GPX and ZIP parser in `packages/gpx-parser`
- PostgreSQL/PostGIS (`imresamu/postgis:16-3.5`), Redis (`redis:7-alpine`), Garage (`dxflrs/garage:v2.4.1`, S3-compatible), and an nginx GSAK gateway (`nginx:1.27-alpine`) via Docker Compose

## Requirements

- Docker Engine with Docker Compose for the full local stack
- Node.js 22 and Corepack when running workspace commands on the host
- PowerShell for the automated local dev bootstrap script (`agent:up`)

## Local setup

### Full Docker stack

Copy the example environment file:

```bash
cp .env.example .env
```

PowerShell:

```powershell
Copy-Item .env.example .env
```

Replace every `replace-with-*` value in `.env`, then start the stack:

```bash
docker compose up --build
```

Compose starts PostgreSQL/PostGIS, Redis, Garage, a one-shot `migrate` service (which runs Prisma migrations before app services boot), `api`, `worker`, `web`, and `gsak-gateway`. Garage creates its default layout, access key, and bucket on first boot. The web app runs at `http://localhost:3000` and the API at `http://localhost:3001`.

### Agent and dev quick start

For an automated local Docker startup:

```powershell
corepack pnpm agent:up
```

If `.env` does not exist, this command copies `.env.agent.example`, which enables automatic dev login as `dev@local.geostats`. It preserves an existing `.env`, then builds and starts the Compose stack in the foreground.

Use `.env.agent.example` only for local development. Its secrets are fixed so local automation can boot without prompts.

## Importing data

### Workflow

1. Sign in with Clerk (or register a local account when password auth is enabled).
2. Create a geocaching profile with your GC username and optional home coordinates.
3. Upload a `.gpx` file or a `.zip` Pocket Query.
4. The API stores the source file in Garage and queues a BullMQ import job.
5. The worker parses the file, upserts user-scoped cache metadata, records finds when present, and rebuilds stats.

Owner-log CSV uploads (`POST /collector/received-logs/csv`) and GSAK connector syncs are processed directly by the API during the request rather than storing a source file in Garage or queueing a BullMQ worker job.

### GPX and ZIP uploads

Open **Data hub** (`/imports`) to see recent imports by source, import history, retries, and up to 100 caches with the most missing fields. A missing hint can simply mean the owner never published one. Open the listing in your browser or import a newer GPX to fill gaps.

On web or Android, pick one or more GPX or ZIP files (or drag and drop them anywhere on the website) and review each file before confirming:

- Geostats suggests **My Finds** or **My Hides** when a file matches your profile or contains personal find dates.
- **Cache list** imports add waypoints to your personal Cache library for Travel planning.
- Previews compare listing metadata against your account's private cache records. Logs, finds, and puzzle text are outside that comparison.
- A staged preview reserves quota for up to 15 minutes. Canceling releases the reservation, and abandoned staged files are cleaned up automatically. If preview capacity or file size prevents staging, confirmation uploads the original file directly.

Each account can hold up to 10 pending imports and 50 source files totaling 256 MiB. Geostats deletes completed source files after 1 day and failed source files after 7 days. Processed data and import history remain available after source files expire; re-upload the file to retry an expired import.

### GSAK connector

GSAK sync is manual. Because the macro opens the Windows GSAK desktop app and can close it afterward, Geostats never schedules it in the background.

1. On the Windows PC running GSAK, download the `.gsk` connector from **Upload files** or **Data hub**, open it, and choose **Install the macro**.
2. Click **Import from GSAK** in Geostats and allow the browser to launch GSAK.
3. The first run performs a full sync; subsequent clicks use Quick sync and keep the last sync position for the same Geostats account, Geocaching account, and GSAK database. Keep the local GSAK settings file when updating.
4. Run the macro directly inside GSAK to choose between normal sync, unfound caches, the active filter, the whole database, or a library refresh (which updates existing library entries only, omits user notes, and skips log sync).

GSAK 9's HTTP client ignores non-standard ports, so `docker-compose.yml` includes `gsak-gateway` (an nginx proxy on port 80, configurable with `GSAK_PORT`). Set `GSAK_IMPORT_ORIGIN` to the port-80 gateway address reachable from the Windows PC.

Development deployments (`NODE_ENV=development` or `AUTH_MODE=dev`) generate `Geostats-DEV-Import.gsk` and `Geostats-DEV-Admin-Fill-Missing-Cache-Details.gsk`, storing their sync cursor in `GeostatsDEVImportSync.xml` so dev and production installs do not collide.

The import panel compares the user's downloaded version against `GSAK_IMPORT_SCRIPT_VERSION` (`1.16`) in `apps/api/src/collector/collector.controller.ts` and shows an update banner when a newer macro is available. Bump that constant whenever the macro changes.

### Browser helper

The web app provides a userscript helper (current version `2.17.0`, defined by `MYSTERY_USERSCRIPT_VERSION` in `apps/web/lib/mystery-userscript.ts`) for your signed-in Geocaching.com browser session. It supports:

- Importing mystery listings, puzzle text, hints, and image links to Geostats (`Alt+Shift+G` or **Import to Geostats** on a cache page) and syncing corrected coordinates and personal cache notes.
- Preparing route Pocket Queries on Geocaching.com and transferring finished downloads back into Travel.
- Adding visible caches from Geocaching.com map markers or search results into your Cache library.

The Mysteries page and Data hub detect the installed helper version and show an update banner when it is behind `MYSTERY_USERSCRIPT_VERSION`.

### Collector scripts

`apps/tools` includes Playwright scripts for browser-assisted collection. Create a collector token under **Settings -> Profile -> Computer access tokens** and pass it with `--token <collector-token>` or the `GEOSTATS_COLLECTOR_TOKEN` environment variable. Pass `--server <url>` when targeting a remote API instead of a local server.

- `corepack pnpm collect-owner-logs -- --token <collector-token>` collects received logs for your hides.
- `corepack pnpm --filter @geostats/tools collect-project-gc-finder-countries -- --token <collector-token>` collects Project-GC finder-country statistics.

## Travel planner and outings

### Planning an outing

1. Import **My Finds** so Travel excludes caches you already logged, then import GPX or Pocket Query ZIP files as **Cache list** into **Cache library** (`/library`).
2. In **Travel planner** (`/travel`), choose **Along a route**, set a corridor width, and search. OSRM receives the start, finish, and via coordinates. Add intermediate towns or stops and recalculate to compare drives. **Avoid stops** excludes caches within 5 km of a place.
3. For a route Pocket Query (requires Geocaching Premium and browser helper 2.17.0+), click **Create Pocket Query** for the selected drive (repeat per leg on long drives). The helper keeps a local draft for 30 minutes, attaches the route KML on Geocaching.com's [routes page](https://www.geocaching.com/my/userroutes.aspx), and fills selected English query settings when you open **Create Pocket Query of Route**. Keep the generated query name so Travel can match it (pending routes are remembered locally for 14 days).
4. When the query is ready on [Pocket Queries](https://www.geocaching.com/pocket/), click **Import into Geostats** beside the download. The helper transfers files up to 25 MB locally between tabs, imports them as a cache list, and recalculates the drive. For larger files or blocked transfers, upload the file manually and recalculate.
5. Under **Browse individual sections**, open suggested sections on Geocaching.com, use the browser helper to **Review visible caches** or **Add to cache library** (up to 100 entries at a time; existing records are skipped), and mark sections reviewed.
6. Compare routes using your library and solved mysteries. Known disabled and archived caches are excluded. Route scores count unfound matches, adding 5 points per distinct stat gap and 2 points per solved unfound mystery. The shortlist spreads up to 100 stops across the drive; lock stops to keep them across recalculations.
7. Save the stops to your account. For offline field use, download the GPX before leaving and open the web app while online so the offline reader is cached.

### Outings

Open **Outings** (`/outings`) for:

- **Calendar.** Shows missing calendar days, including February 29, alongside scheduled trips and goal reminders.
- **Trips.** Groups finds by date (extend the end date for multi-day trips) and exports square PNG summaries for Trips and Year in Review without individual cache names, notes, photos, coordinates, or routes.
- **Journal.** Stores private entries, optional resized photos, DNF logs (redeemed automatically by a find on or after the attempt date), and supply checklists (one item per line). Journal entries are included in account backups; dashboard layout, pinned pages, recent caches, saved map views, and supply checkmarks stay local to the device.
- **Data quality.** Flags records for review. Event, DNF, and listing checks inspect up to 2,500 unfound map records.
- **Groups.** Invitation-code groups where members share GC codes, votes, updates, and self-reported finds. Each member's map renders using their own imported listings and solved coordinates. Groups are live shared records and are excluded from personal backups.
- **Challenge checkers.** Filter saved checkers by status. **Almost there** means every unmet rule has reached at least 80% of its numerical target. **Completed** requires qualification plus an imported find on the linked cache.

## Mysteries and AI solver journal

### Capturing listings without partner API access

`GET /mysteries/lookup/:gcCode` requires Geostats sign-in and checks only trusted catalog metadata plus the requesting user's imported data. It never fetches restricted Geocaching.com listings from the server. If the code is unknown, the API returns `MYSTERY_BROWSER_IMPORT_REQUIRED`. If the cache is already known to the user but lacks puzzle text, the API returns a normal response with `cache.listingComplete: false`. Clients check both paths before opening on-device WebView capture on mobile or directing the user to the browser helper on web.

Your Geocaching session stays on your device. Capture reads cache-page content only, never cookies, passwords, tokens, or browser storage. Refreshing a listing preserves existing solutions, notes, clues, images, and attempts.

### AI agent API

An AI job on any computer can read and update your Mystery workspace without your account password. Create a revocable token under **Settings -> Profile -> Computer access tokens** and send it as `Authorization: Bearer <token>`.

- `GET /agent/mysteries` lists synchronized mysteries with notes, clues, tried entries, and planned entries.
- `GET /agent/mysteries/:gcCode` returns one solver context.
- `POST /agent/mysteries/:gcCode/attempts` creates or updates an attempt atomically.
- `DELETE /agent/mysteries/:gcCode/attempts/:attemptId` deletes one entry by ID.
- `PUT /agent/mysteries/:gcCode/notes` updates the Solution and Field notes boxes. Send `{"solution":"text"}` and/or `{"fieldNotes":"text"}` to replace, or include `"mode":"append"` to append (`{"notes":"text"}` still maps to Solution for older clients).

Example `POST /agent/mysteries/:gcCode/attempts` body:

```json
{
  "kind": "approach",
  "answer": "Try ROT13 on the cache title",
  "state": "planned",
  "note": "Different from the Caesar shifts already tested",
  "source": "garage-pc-agent"
}
```

Valid kinds are `approach`, `keyword`, and `coordinate`. Valid states are `planned`, `wrong`, `correct`, and `unchecked`. Coordinate entries require numeric `latitude` and `longitude`, and optionally accept `finalLatitude` and `finalLongitude`. Reposting the same approach, keyword, or coordinate updates its state instead of creating a duplicate.

## Authentication and administration

Geostats uses Clerk by default for web and mobile sign-in. After verifying a Clerk session, the API links it to the local `User` record and issues Geostats' own cookie or bearer token so internal user IDs and application data stay stable.

The web app reads auth configuration from `GET /auth/config` at runtime, falling back to `NEXT_PUBLIC_AUTH_MODE` and `NEXT_PUBLIC_AUTH_PROVIDER_NAME` if that request fails.

### Clerk authentication

Each self-hosted deployment uses its own Clerk application. Authenticate and pull keys with the Clerk CLI, or copy them from the Clerk Dashboard:

```bash
clerk auth login
clerk init --app <your-clerk-app-id>
clerk env pull --instance dev
```

Configure these variables across the API and web containers:

```env
AUTH_MODE=clerk
NEXT_PUBLIC_API_URL=https://geostats-api.example.com
NEXT_PUBLIC_AUTH_MODE=clerk
NEXT_PUBLIC_AUTH_PROVIDER_NAME=Clerk
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_or_pk_test_...
CLERK_SECRET_KEY=sk_live_or_sk_test_...
CLERK_PUBLISHABLE_KEY=pk_live_or_pk_test_...
CLERK_AUTHORIZED_PARTIES=https://geostats.example.com
```

`CLERK_JWT_KEY` is optional; when set, the API verifies Clerk tokens locally with that public key instead of fetching JWKS. Web clients exchange tokens at `/auth/clerk/exchange` and mobile clients at `/auth/mobile/clerk`. The API returns `CLERK_PUBLISHABLE_KEY` from `/auth/config` so the mobile app works with any self-hosted server's Clerk instance.

Password registration and sign-in remain available when `AUTH_MODE=password` is set explicitly. Existing password accounts can migrate to Clerk by signing in with the same verified primary email and confirming the previous password; migration keeps account data and retires the old password and collector tokens. Sign-out revokes the current Geostats session when the API is reachable.

### Development authentication

For local Docker development without a sign-in prompt:

```env
AUTH_MODE=dev
NEXT_PUBLIC_AUTH_MODE=dev
NEXT_PUBLIC_DEV_AUTO_LOGIN=true
DEV_AUTH_EMAIL=dev@local.geostats
DEV_AUTH_USERNAME=dev
```

Opening a protected web route redirects through `/auth/dev`, creates the dev user if needed, and sets the session cookie. Keep `NEXT_PUBLIC_DEV_AUTO_LOGIN=false` outside development.

### Admin console

The admin console lives at `/admin` and is enforced by the API. Grant admin access by setting `ADMIN_USER_IDS` to a comma-separated list of immutable database user IDs from the `users` table (`ADMIN_EMAILS` does not grant privileges). In development mode, `DEV_AUTH_EMAIL` is also granted access.

Admins can inspect platform totals, service health, recent imports, and user activity, retry failed imports, rebuild a user's stats snapshot, and enrich unresolved public cache references using the admin-only GSAK connector (shared enrichment requires a confirmed public listing with original coordinates; premium listings and corrected coordinates remain private to personal imports).

## Data portability and integrations

### Account backup, restore, and deletion

Download a server-independent JSON backup from **Settings -> Profile -> Back up or move account data** and restore it into any Geostats server.

The v2 `geostats-portable-data` format includes your geocaching profile, finds and log text, hides and received logs, trackable history, personal cache library and metadata, corrected coordinates, finder-country stats, stat snapshots, owned mystery workspaces, saved account trips, private journal entries, and challenge checker definitions. Version 1 backups can still be restored. Matching trips and checkers on the destination account take precedence, and restored checkers start private.

If a backup exceeds the destination upload limit, the web app restores core account data and referenced caches first, then uploads standalone library listings in smaller batches. Use **Travel -> Review browser trips** before backing up to move browser-only trips into your account.

Password hashes, OAuth links, sessions, collector tokens, object-storage keys, Mystery sharing grants, and live Groups stay on the original server. Restoring never changes the destination account's email or username.

Authenticated endpoints:

- `GET /portability/limits` returns the active upload byte limit.
- `GET /portability/export` downloads the JSON archive.
- `POST /portability/import` imports a multipart `file` upload (50 MiB hard max, optionally lowered with `PORTABILITY_MAX_BYTES`). The API spools uploads to temporary disk and processes one archive at a time per process.
- `DELETE /portability/account` permanently deletes the authenticated account and queues uploaded objects for removal after receiving `{"confirmation":"DELETE"}`.

### World Traveler sync

Under **Settings -> Profile -> World Traveler sync**, you can generate, rotate, or revoke a read-only token for the visited-countries feed:

- `GET /integrations/world-traveler/status`
- `POST /integrations/world-traveler/token`
- `DELETE /integrations/world-traveler/token`
- `GET /integrations/world-traveler/visited-countries` (Bearer token auth; supports `ETag` / `If-None-Match` and `sinceRevision` for `304 Not Modified`, plus optional `includeVisitDates=1` and `excludeVisitDatesFor=<ISO2>`).

## Deployment

### Docker Compose

The web, API, and GSAK gateway ports bind to `127.0.0.1` by default. If a reverse proxy or Cloudflare Tunnel reaches the host over a LAN, set `WEB_BIND_ADDRESS=0.0.0.0` and `API_BIND_ADDRESS=0.0.0.0`, and restrict those ports with the host firewall.

### Dockhand

Use `docker-compose.dockhand.yml` and paste the variables from `.env.dockhand.example` into Dockhand's environment editor.

Replace the public URLs and all `change-this-*` secrets before deploying:

```env
WEB_ORIGIN=https://geostats.example.com
API_ORIGIN=https://geostats-api.example.com
NEXT_PUBLIC_API_URL=https://geostats-api.example.com
```

Generate Garage/S3 secrets with:

```bash
openssl rand -hex 32                   # GARAGE_RPC_SECRET
openssl rand -base64 32                # GARAGE_ADMIN_TOKEN
echo -n "GK$(openssl rand -hex 16)"    # S3_ACCESS_KEY_ID
openssl rand -hex 32                   # S3_SECRET_ACCESS_KEY
```

Mark `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `JWT_SECRET`, `COLLECTOR_TOKEN_ENCRYPTION_KEY`, and `CLERK_SECRET_KEY` as secrets in Dockhand.

Keep `GEOSTATS_IMAGE_PREFIX=geostats` and `GEOSTATS_IMAGE_TAG=dockhand` for Git-backed builds, or point them at prebuilt GHCR images (`ghcr.io/owner/repo` and a `release-YYYYMMDD-HHMMSS-utc` tag).

### GitHub Container Images

Publishing a stable GitHub Release on `main` with a tag matching `release-YYYYMMDD-HHMMSS-utc` triggers the **Docker Images** workflow, building `linux/amd64` and `linux/arm64` images for:

```text
ghcr.io/OWNER/REPO/api:<tag>
ghcr.io/OWNER/REPO/worker:<tag>
ghcr.io/OWNER/REPO/web:<tag>
```

Each service build pushes `sha-<commit>`. After all three succeed, the final publishing job tags all three with the release tag and updates `latest`. Manual runs from `main` also generate a shared timestamp tag and update `latest`; manual runs from other branches publish commit tags only. Pin deployments to the shared release tag from the workflow's **Ready to deploy** summary rather than `latest`.

The web image reads deployment config at request time rather than baking values in at build time. Set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_AUTH_MODE`, `NEXT_PUBLIC_AUTH_PROVIDER_NAME`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and `NEXT_PUBLIC_DEV_AUTO_LOGIN` on the `web` container and recreate it when values change. Only the public settings are sent to the browser.

To verify runtime web config bootstrapping with Playwright:

```bash
corepack pnpm --filter @geostats/web exec playwright install chromium
corepack pnpm --filter @geostats/web test:runtime-browser
```

Pull and start prebuilt images on a server:

```bash
export GEOSTATS_IMAGE_PREFIX="ghcr.io/owner/repo"
export GEOSTATS_IMAGE_TAG="release-20261213-224508-utc"
docker compose pull api worker web
docker compose up -d
```

Log in with `docker login ghcr.io` first if the packages are private.

### Raspberry Pi

Geostats runs on 64-bit Raspberry Pi OS (Pi 4 or Pi 5, 4 GB RAM or more recommended). 32-bit OS releases are unsupported.

Pull the prebuilt `linux/arm64` images from GHCR instead of building on the Pi:

1. Install Docker Engine with the Compose plugin and copy `docker-compose.yml` and your `.env` onto the Pi.
2. Set `GEOSTATS_IMAGE_PREFIX`, `GEOSTATS_IMAGE_TAG`, and `IMPORT_WORKER_CONCURRENCY=1` in `.env`.
3. Set `NEXT_PUBLIC_API_URL` to an address reachable from your browser (such as `http://192.168.1.50:3001`, not `localhost`), and set `WEB_BIND_ADDRESS=0.0.0.0` and `API_BIND_ADDRESS=0.0.0.0` if accessing over LAN.
4. Run `docker compose pull` followed by `docker compose up -d`.

## Mobile app

The Expo app lives in `apps/mobile` (current version `0.3.1`). It covers Dashboard, Map, Field Hub, Statistics, Logbook, Goals, Friends, FTF, Hides, Milestones, Mysteries, Travel (with offline account-trip caching), Trackables, Scratch map, Challenge checkers, Upload, Data hub, and Profile.

### Sharing and on-device capture

- **Share links to Mysteries.** From the Geocaching app, choose **Share -> Geostats** (or paste a Geocaching link or GC code in **Add from Geocaching**). Unknown codes or listings without puzzle text open in an on-device WebView (`react-native-webview`) so you can sign in and capture the page without sending credentials to the server.
- **Share GPX and ZIP files (Android).** Choose **Share -> Geostats** for GPX or ZIP files. The local inbox holds up to 50 MiB per file and 256 MiB total across restarts until you review and confirm the import.
- **Bulk mystery GPX import.** Expand **Import a GPX file** on Mysteries to import Unknown/Mystery caches from a GPX under 10 MB, respecting the 500 owned-mystery sync limit while preserving existing solutions, notes, clues, images, and attempts.
- **AI sharing.** Tap **Share with AI** or **Copy for AI** inside a mystery to export cache details, clues, notes, and previous attempts.

### Local development

- By default, mobile targets the Android emulator host alias `http://10.0.2.2:3001`.
- To target a remote API instead, copy `apps/mobile/.env.example` to `apps/mobile/.env` and set:

```env
EXPO_PUBLIC_API_URL=https://geostats-api.example.com
EXPO_PUBLIC_WEB_URL=https://geostats.example.com
EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY=your-google-maps-android-api-key
```

Google Maps on Android requires a native rebuild after adding or changing `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY`.

### Clerk setup for mobile

In your Clerk instance, enable the Native API and add `clerk://com.hampu.geostats.hosted-callback` to allowed redirect URLs. `CLERK_AUTHORIZED_PARTIES` continues to restrict browser origins, while `/auth/mobile/clerk` accepts verified native tokens without an `azp` browser-origin claim.

### EAS builds and GitHub Mobile Release

`eas.json` defines `preview` (sideloadable `.apk`) and `production` (Play Store `.aab`) profiles:

```powershell
corepack pnpm mobile:build:apk
corepack pnpm mobile:update:preview
corepack pnpm mobile:build:aab
```

Preview builds reuse the EAS-managed Android signing key and increment the version code remotely so new APKs update in place. Do not reset EAS Android credentials. OTA updates deliver compatible JS, styling, and asset changes; native plugin, permission, SDK, or map-key changes require a new binary build.

The **Mobile Release** GitHub Actions workflow supports three manual dispatch modes:

- `preview-release` (default, any branch): runs an Android emulator startup smoke test on the candidate APK, publishes the APK as a GitHub prerelease, and pushes the matching preview OTA update.
- `production-update` (`main` only): publishes a JS/assets OTA update to production builds.
- `play-internal` (`main` only): builds an `.aab` and submits it to Google Play internal testing.

Before running the workflow for the first time:

1. Create `mobile-preview` and `mobile-production` GitHub environments and add `EXPO_TOKEN` to both.
2. Configure `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI`, and `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY` in EAS for `preview` and `production` (restrict the Maps key to the Android package and signing certificate in Google Cloud).
3. For `play-internal`, upload a Google Play service-account key to EAS submit credentials.

## Useful commands

Install workspace dependencies before running host commands. API, worker, and database commands require their environment variables exported on the host (Docker `.env` files use container hostnames).

```bash
corepack pnpm build
corepack pnpm lint
corepack pnpm test
corepack pnpm typecheck
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm db:seed
corepack pnpm --filter @geostats/api dev
corepack pnpm --filter @geostats/worker dev
corepack pnpm --filter @geostats/web dev
corepack pnpm mobile:start
corepack pnpm mobile:release:check
corepack pnpm collect-owner-logs -- --token <collector-token>
```

## Architecture notes

- The API is the single source of truth for accounts, imported cache records, and calculated statistics. Web and mobile clients never query Prisma directly.
- User-owned records are scoped by user or owner relations; private cache metadata is scoped by `(user_id, gc_code)`.
- Cache coordinates are stored both as scalar latitude/longitude columns and as a PostGIS geography point.
- Object storage uses standard S3-compatible environment variables (Garage by default in Compose) so any S3 provider can be substituted.
- Web and mobile share API contracts and types from `packages/shared`.
