# Geostats

Self-hosted geocaching statistics for the web and Android, built around GPX,
Pocket Query, and owner-log imports.

## Features

- Import My Finds and My Hides GPX files, Pocket Query ZIP archives, and
  owner-log CSV files.
- Explore find statistics, milestones, achievement badges, FTF history, hides,
  and received logs.
- Keep a trackable logbook with owned, discovered, retrieved, dropped, visited,
  and missing states, plus last-seen notes and stale-item warnings.
- Import trackable journeys from Geocaching/GSAK GPX, ZIP/KMZ, CSV, KML, or
  Geocaching API JSON. Movement logs are deduplicated, missing cache records
  with coordinates are added to the cache database, and every journey can be
  viewed as a map with chronological route lines.
- Compare summary stats, country coverage, and cache-type finds with people who
  enable sharing on the Friends page. Visit times stay private.
- Build reusable challenge checkers and publish a result page for a cache.
- Browse finds and hides on a map, or track country, region, and county coverage
  with the scratch map. Filter map points by cache metadata, ratings, location,
  date, and find or hide status.
- Plan caching trips and keep a synchronized mystery-solving journal, including
  computer access tokens for AI-assisted workflows.
- Generate downloadable profile HTML and public, dynamically updated statistics
  and scratch-map embeds.
- Use browser-assisted collectors for received Geocaching.com logs and
  Project-GC finder-country statistics.
- Use the responsive web app or the Expo-based Android app against the same API.
- Export or import portable geocaching data, or permanently delete the account
  and its server-side data, from profile settings.

## Stack

- `pnpm` workspaces
- Next.js web app in `apps/web`
- Expo/React Native mobile app in `apps/mobile`
- NestJS API in `apps/api`
- BullMQ worker in `apps/worker`
- Collector utilities in `apps/tools`
- Prisma schema and migrations in `packages/db`
- Shared types in `packages/shared`
- Reusable statistics logic in `packages/stats`
- GPX/ZIP parsing in `packages/gpx-parser`
- PostgreSQL/PostGIS, Redis, and Garage (S3-compatible) through Docker Compose

## Requirements

- Docker Engine with Docker Compose for the full local stack
- Node.js 22 and Corepack when running workspace commands on the host
- PowerShell for the automated agent/dev bootstrap script

## Local Setup

### Full Docker stack

Copy the example environment file:

```bash
cp .env.example .env
```

PowerShell equivalent:

```powershell
Copy-Item .env.example .env
```

Replace the `replace-with-*` values in `.env`, then start the application:

```bash
docker compose up --build
```

Compose starts PostgreSQL, Redis, Garage, the API, worker, and web app. It also
runs database migrations and creates the object-storage bucket. The web app is
available at `http://localhost:3000` and the API at `http://localhost:3001`.

### Agent/dev quick start

For an automated local Docker startup:

```powershell
corepack pnpm agent:up
```

If `.env` does not exist, that command copies `.env.agent.example`, enabling
automatic login as `dev@local.geostats`. It preserves an existing `.env`. The
command then builds and starts the Compose stack in the foreground; migrations
run before the API, worker, and web services start.

Use `.env.agent.example` only for local development. Its secrets are intentionally fixed so automation can launch the app without extra prompts.

## Importing a GPX or ZIP

Open **Data hub** for the most recent successful imports by source, import history, retries and missing information. The hub shows up to 100 caches with the most missing fields. A missing hint can mean the owner did not publish one. Open the listing in your own browser or import a newer GPX to fill gaps.

On web or Android, choose one or more GPX or ZIP files. You can also drop files on the website. Review each file before importing. Geostats suggests **My Finds** or **My Hides** when the file matches your profile or contains personal find dates. If a preview is unavailable, choose an import type and confirm to queue the file for processing. **Cache list** imports add waypoints for Travel. Import history shows the processed counts and warnings and lets you retry a failed upload.

Previews compare listing metadata against this account's private cache records. Counts can change if another import finishes during review. Logs, finds and puzzle text are outside this comparison. The receipt counts cache records written during processing, including changes to raw waypoint data. The app shows completion and failure notices while open.

The API normally stores the file once and queues the same bytes after confirmation. A staged preview reserves quota for up to 15 minutes. Cancel releases the reservation and abandoned files are cleaned up automatically. If preview capacity or file size prevents staging, confirmation uploads the original file directly.

Android 0.3.1 adds GPX and ZIP to **Share → Geostats**. Shared files require acceptance in the signed-in account. The inbox keeps local copies for that server and account until queued or removed, including across restarts. It accepts up to 50 MiB per file and 256 MiB in total. Keep Import Data open to automatically retry a disconnected preview, or tap **Review** later. The final import always requires confirmation.

Each account can hold up to 10 pending imports and 50 source files totaling 256 MiB. Geostats removes completed source files after one day and failed source files after seven days. Import history and processed data remain available after the files expire. To retry an expired import, upload the file again.

## Authentication

Geostats uses Clerk for hosted web and native sign-in. After Clerk verifies a
session, the API links the Clerk user to the existing local `User` record and
issues Geostats' own cookie or bearer token. Existing local IDs and application
data therefore remain stable.

The web app reads the auth mode from `GET /auth/config`; `NEXT_PUBLIC_AUTH_MODE`
is the runtime fallback when that request fails. Keep it aligned with
`AUTH_MODE`. The provider label is controlled by
`NEXT_PUBLIC_AUTH_PROVIDER_NAME`.

### Clerk authentication

Each installation can use its own Clerk application. The Clerk app ID and keys
used for one deployment are not part of the repository. People using a hosted
Geostats instance simply sign up through that instance; people self-hosting
Geostats should create or select their own Clerk application and configure its
keys below.

With the Clerk CLI, authenticate and link the checkout to your application:

```bash
clerk auth login
clerk init --app <your-clerk-app-id>
clerk env pull --instance dev
```

Alternatively, copy the values from your Clerk Dashboard into the environment
file. Never commit that file or share the secret key.

Set the publishable key and API URL in the web container environment, and the secret key in the web and API container environments:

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

`CLERK_JWT_KEY` is optional. If set, the API verifies Clerk session tokens with
that public key instead of discovering the instance JWKS. The web and mobile
clients exchange their Clerk session token at `/auth/clerk/exchange` and
`/auth/mobile/clerk`, respectively. The API also returns `CLERK_PUBLISHABLE_KEY`
from its public `/auth/config` endpoint so a mobile client can use the Clerk
application configured by the selected Geostats server.

Password registration and sign-in remain available when `AUTH_MODE=password` is
selected explicitly. Clerk is the default production mode. To migrate an existing
password account, sign in with Clerk using the same verified primary email and
enter the previous Geostats password when prompted. This keeps the account data
and retires its password and collector tokens. Generate new collector tokens
after linking. The security update also retires credentials on accounts linked
by the earlier migration flow and requires existing sessions to sign in again.
Sign-out revokes the current Geostats session when the API can be reached.

### Development authentication

For local Docker development where you want the app to boot without signing in, enable dev auth and recreate the web container with its new environment:

```env
AUTH_MODE=dev
NEXT_PUBLIC_AUTH_MODE=dev
NEXT_PUBLIC_DEV_AUTO_LOGIN=true
DEV_AUTH_EMAIL=dev@local.geostats
DEV_AUTH_USERNAME=dev
```

With those values, opening a protected web page redirects through `/auth/dev`, creates the development user if needed, sets the session cookie, and returns to the page. Keep `NEXT_PUBLIC_DEV_AUTO_LOGIN=false` outside development.

### Admin console

The web app includes a small admin console at `/admin`. It is protected by the API. Configure administrators with the comma-separated `ADMIN_USER_IDS` environment variable, using existing immutable database user IDs. `ADMIN_EMAILS` no longer grants privileges in any authentication mode, including when the deployment switches providers. Migrate existing administrators by looking up their trusted account IDs in the `users` database table and setting `ADMIN_USER_IDS`. In development mode, the configured `DEV_AUTH_EMAIL` is also allowed so the local account can inspect the console. Admins can review platform totals, service health, recent imports, user activity, retry failed imports, rebuild an individual user's stats snapshot, and review cache references that still need shared metadata.

The missing-cache panel provides an admin-only GSAK connector for unresolved caches. Shared enrichment requires a confirmed public listing and original listing coordinates. Premium listings and caches with corrected coordinates remain available through personal imports. The catalog migration removes previously shared details whose access restrictions were unknown. Cache codes and private imports are preserved, and administrators can enrich public listings again. Download the admin connector again after upgrading because the migration retires its previous credentials.

## AI mystery solver journal

An AI job on any computer can read and update the same Mystery workspace without sharing the user's password. Create a revocable token under **Settings → Profile → Computer access tokens**, then send it as `Authorization: Bearer <token>`.

- `GET /agent/mysteries` lists synchronized mysteries with notes, clues, tried entries, and not-yet-tried entries.
- `GET /agent/mysteries/:gcCode` gets one solver context.
- `POST /agent/mysteries/:gcCode/attempts` atomically creates or updates an entry.
- `DELETE /agent/mysteries/:gcCode/attempts/:attemptId` deletes one entry by its id (listed by the GET endpoints).
- `PUT /agent/mysteries/:gcCode/notes` writes the Solution box and the Field notes box. Send `{"solution":"text"}` and/or `{"fieldNotes":"text"}` to replace them, or add `"mode":"append"` to append without wiping existing text (`{"notes":"text"}` still works as Solution for older clients).

Example body:

```json
{
  "kind": "approach",
  "answer": "Try ROT13 on the cache title",
  "state": "planned",
  "note": "Different from the Caesar shifts already tested",
  "source": "garage-pc-agent"
}
```

Kinds are `approach`, `keyword`, and `coordinate`. States are `planned` (not tried), `wrong`, `correct`, and `unchecked`. Coordinate entries use numeric `latitude` and `longitude`; an optional solved result uses `finalLatitude` and `finalLongitude`. Reposting the same approach, keyword, or coordinate updates its state instead of creating a duplicate, making it safe for several solver jobs to coordinate through the journal.

## Data portability

Every signed-in user can download a server-independent JSON backup from **Settings → Profile → Back up or move account data** and import it into an account on another Geostats server.

The version 2 `geostats-portable-data` format includes the geocaching profile, finds and log text, hides and received logs, trackable history, personal cache library and associated metadata, corrected coordinates, finder-country statistics, stat snapshots, owned mystery workspaces, saved account trips, and challenge checker definitions. Version 1 backups can still be restored. Restore updates matching records for the original categories. Geostats rebuilds statistics from the restored records when they are next requested. Matching trips and checkers on the destination account take precedence. Restored checkers start private and receive a new link when published.

Use **Travel → Review browser trips** to move trips kept in the current browser into your account before backing up. On Android, opening Travel while connected caches the account trips for offline access. Keep original uploads separately. Account backups include standalone library entries and private journal entries. When the JSON file exceeds the destination upload limit, the web app restores the account and its referenced caches first, then uploads standalone listings in smaller batches. Each part commits separately. Retry the same file if interrupted. The main account data and each individual listing must fit the upload limit.

Password hashes, OAuth links, login sessions, collector tokens, object-storage keys, and Mystery sharing grants stay on their original server. The export includes account identity only as informational metadata and never changes the destination account's email or username.

The authenticated endpoints are:

- `GET /portability/export` — download the current version of the JSON archive.
- `POST /portability/import` — upload the archive in a multipart `file` field (50 MiB hard maximum, optionally lowered with `PORTABILITY_MAX_BYTES`). The API spools uploads to temporary disk and processes one archive at a time per API process.
- `DELETE /portability/account` — permanently delete the authenticated account and its data after sending `{"confirmation":"DELETE"}`. Uploaded objects are removed through a durable retry queue.

## Docker Compose

The local Compose workflow is described in [Local Setup](#local-setup). The
Compose file includes a one-shot `migrate` service, so fresh databases run
Prisma migrations before `api`, `worker`, and `web` start.

The web and API ports bind to `127.0.0.1` by default. If the reverse proxy or
Cloudflare Tunnel runs on another trusted machine, set
`WEB_BIND_ADDRESS=0.0.0.0` and `API_BIND_ADDRESS=0.0.0.0` so it can reach them
over the LAN, and restrict the configured web and API ports (3000 and 3001 by
default) with the host firewall.

### Upgrading from MinIO to Garage

MinIO's community Docker images were discontinued upstream, so the stack now
uses Garage (`dxflrs/garage:v2.4.1`, multi-arch `amd64`/`arm64`) for
S3-compatible object storage. Existing deployments need a one-time update:

1. Add the new variables to `.env` (or the Dockhand environment editor) and
   remove `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`:
   `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN`, `S3_ACCESS_KEY_ID`
   (`GK` + 32 hex chars), `S3_SECRET_ACCESS_KEY` (64 hex chars).
   `S3_ENDPOINT` becomes `http://garage:3900`. See `.env.example` for the
   `openssl` commands that generate each value.
2. Start the stack: `docker compose up -d`. Garage auto-creates the layout,
   access key, and bucket on first boot — no manual init step.
3. Optional cleanup: the old `minio-data` volume is orphaned and can be
   removed (`docker volume rm <project>_minio-data`) once the new stack is
   healthy.

Note: objects stored in MinIO are not migrated. Completed imports already live
in the database and are unaffected; only retrying a pre-migration *failed*
import will miss its original file — re-upload it instead.

## Dockhand

For Dockhand, use `docker-compose.dockhand.yml` as the Compose file and paste the environment values from `.env.dockhand.example` into Dockhand's environment editor.

Before deploying, replace these public URLs with the real URLs from your Dockhand host or reverse proxy:

```env
WEB_ORIGIN=https://geostats.example.com
API_ORIGIN=https://geostats-api.example.com
NEXT_PUBLIC_API_URL=https://geostats-api.example.com
```

Then replace all `change-this-*` secrets in the env file. Mark these as secrets in Dockhand if you use its secret toggle:

```text
POSTGRES_PASSWORD
REDIS_PASSWORD
GARAGE_RPC_SECRET
GARAGE_ADMIN_TOKEN
S3_ACCESS_KEY_ID
S3_SECRET_ACCESS_KEY
JWT_SECRET
COLLECTOR_TOKEN_ENCRYPTION_KEY
CLERK_SECRET_KEY
```

Generate the Garage/S3 values with:

```bash
openssl rand -hex 32         # GARAGE_RPC_SECRET
openssl rand -base64 32      # GARAGE_ADMIN_TOKEN
echo -n "GK$(openssl rand -hex 16)"  # S3_ACCESS_KEY_ID
openssl rand -hex 32         # S3_SECRET_ACCESS_KEY
```

For a Git-backed Dockhand stack that builds this repo, keep:

```env
GEOSTATS_IMAGE_PREFIX=geostats
GEOSTATS_IMAGE_TAG=dockhand
```

To deploy prebuilt GitHub Container Registry images instead, set:

```env
GEOSTATS_IMAGE_PREFIX=ghcr.io/owner/repo
GEOSTATS_IMAGE_TAG=release-YYYYMMDD-HHMMSS-utc
```

Set `NEXT_PUBLIC_API_URL` and the public auth settings in the `web` container environment when deploying prebuilt images. Recreate the container after changing them. The login page reads auth mode and provider name from the API at runtime.

The Dockhand Compose file includes a one-shot `migrate` service, so fresh databases run Prisma migrations before `api`, `worker`, and `web` start.

## GitHub Container Images

Publish a stable GitHub Release for a commit on `main` with a tag in the
format `release-YYYYMMDD-HHMMSS-utc`, for example
`release-20260613-173045-utc`. This starts the **Docker Images** workflow,
which builds the tagged commit for `linux/amd64` and `linux/arm64` and
publishes its images to GitHub Container Registry:

```text
ghcr.io/OWNER/REPO/api:<tag>
ghcr.io/OWNER/REPO/worker:<tag>
ghcr.io/OWNER/REPO/web:<tag>
```

Each successful image build publishes `sha-<commit>`. The final
**Publish matching release images** job waits for all three builds to succeed,
then uses their image digests to publish the GitHub Release tag for all three
images. It updates `latest` after publishing all three release tags.

You can still run **Docker Images** manually. A run from `main` generates a
shared timestamp tag and updates `latest`. A manual build from another branch
publishes only the commit tags.

Deploy only after the final job succeeds. Its **Ready to deploy** summary
provides the shared tag and deployment commands. Registry tag updates are not
atomic across images; a failed publishing job may leave partial tags. Keep
using the previous successful release until publishing succeeds, and pin all
services to the shared release tag instead of `latest`.

The web image is independent of deployment configuration. GitHub Actions does
not embed an API address or Clerk keys. Set these environment variables on each
web container, including when using the prebuilt `latest` image:

- `NEXT_PUBLIC_API_URL` — browser-accessible API URL, such as
  `https://geostats-api.example.com`.
- `NEXT_PUBLIC_AUTH_MODE` — fallback login mode; keep aligned with API `AUTH_MODE`.
- `NEXT_PUBLIC_AUTH_PROVIDER_NAME` — fallback provider label; defaults to `Clerk`.
- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` — your Clerk application's publishable key.
- `CLERK_SECRET_KEY` — the same application's secret key, used only by the server.
- `NEXT_PUBLIC_DEV_AUTO_LOGIN` — defaults to `false`; enable only for development.

The existing `NEXT_PUBLIC_` names are retained for compatibility, but these
values are read at runtime. Only the explicitly listed public settings are
sent to the browser. The secret key is never included in that configuration.
Changing settings requires recreating the container, not rebuilding the image.
Both Compose files pass the settings to the web container. Each installation
must also configure its own API origins, CORS, and Clerk allowed domains.

The root layout renders at request time so the initial HTML and Clerk provider
use the container settings rather than values captured during the image build.
This disables full-page prerendering for web routes and adds server rendering
work on each request. Static JavaScript, CSS, and images remain cacheable.

To verify configuration bootstrapping in a real browser, run:

```bash
corepack pnpm --filter @geostats/web exec playwright install chromium
corepack pnpm --filter @geostats/web test:runtime-browser
```

The check builds once without deployment settings, then starts two production
servers with different runtime API URLs, public Clerk keys, and auth modes. It
checks initial HTML, the first browser API request, and the resulting login UI
without contacting a real API or Clerk application.

On deployment hardware, set the image prefix and pull the prebuilt app images before starting Compose:

```bash
export GEOSTATS_IMAGE_PREFIX="ghcr.io/OWNER/REPO"
export GEOSTATS_IMAGE_TAG="release-20260613-173045-utc"
docker compose pull api worker web
docker compose up -d
```

PowerShell:

```powershell
$env:GEOSTATS_IMAGE_PREFIX = "ghcr.io/OWNER/REPO"
$env:GEOSTATS_IMAGE_TAG = "release-20260613-173045-utc"
docker compose pull api worker web
docker compose up -d
```

Replace `OWNER/REPO` with the lowercase GitHub repository path. If the package visibility is private, log in first:

```powershell
docker login ghcr.io
```

## Raspberry Pi

The app runs on a 64-bit Raspberry Pi (Pi 4 or Pi 5 with 64-bit Raspberry Pi
OS, 4 GB RAM or more recommended). 32-bit OS releases are not supported:
several images only publish 64-bit (`arm64`) variants.

Do not build on the Pi unless you have to — the Next.js and NestJS builds are
slow and memory-hungry there. The prebuilt multi-arch (`linux/amd64`,
`linux/arm64`) images from GitHub Container Registry are the faster path:

1. Install Docker Engine with the Compose plugin on the Pi, then copy
   `docker-compose.yml` and your `.env` file onto it. Start from `.env.example`
   and replace every `replace-with-*` secret.
2. Point the stack at the prebuilt images, either in `.env` or exported in the
   shell:

   ```env
   GEOSTATS_IMAGE_PREFIX=ghcr.io/nebularc18/geostats
   GEOSTATS_IMAGE_TAG=release-YYYYMMDD-HHMMSS-utc
   ```

   Replace the placeholder with the shared tag for `api`, `worker`, and `web`
   from the successful publishing job's **Ready to deploy** summary.
3. On memory-constrained boards, lower the import concurrency:

   ```env
   IMPORT_WORKER_CONCURRENCY=1
   ```

4. If the container packages are private, log in first with
   `docker login ghcr.io`.
5. Pull and start. Pull first so Compose uses the prebuilt images instead of
   building locally:

   ```bash
   docker compose pull
   docker compose up -d
   ```

   The one-shot `migrate` service runs Prisma migrations before `api` and
   `worker` start.

Two Pi-specific caveats:

- Set `NEXT_PUBLIC_API_URL` in the web container to an address reachable by
  your browser, such as `http://192.168.1.50:3001`. `localhost` refers to the
  browser's own machine. The same prebuilt image supports any API address
  without a new GitHub build.
- The web and API ports bind to `127.0.0.1` by default. To reach the Pi over
  the LAN, set `WEB_BIND_ADDRESS=0.0.0.0` and `API_BIND_ADDRESS=0.0.0.0` and
  restrict ports 3000 and 3001 with the host firewall (see
  [Docker Compose](#docker-compose)).

## Import Workflow

1. Sign in with the configured provider or register a local password account.
2. Create a geocaching profile with your GC username and optional home coordinates.
3. Upload a `.gpx` My Finds/My Hides file or a `.zip` Pocket Query.
4. The API stores the original file in Garage (S3-compatible) and queues a BullMQ import job.
5. The worker parses GPX data, upserts cache metadata, stores finds when found-log data is present, and recalculates stats.
6. The web and mobile dashboards, statistics, import history, and maps read from
   the API.

## Useful Commands

Install workspace dependencies before running these commands. API, worker, and
database commands run on the host only when their required environment variables
are exported; the `.env` values supplied for Compose use container hostnames.

```powershell
corepack pnpm build
corepack pnpm lint
corepack pnpm test
corepack pnpm typecheck
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm --filter @geostats/api dev
corepack pnpm --filter @geostats/worker dev
corepack pnpm --filter @geostats/web dev
corepack pnpm mobile:start
```

## Mobile

The Expo app lives in `apps/mobile`.

The quickest way to add a mystery on your phone is **Geocaching → Share → Geostats**. Geostats opens Mysteries and looks up the shared cache. You can also paste an official Geocaching link or GC code in **Add from Geocaching**. Existing caches open without replacing any saved work. Shared links remain pending while you sign in and complete onboarding.

Geostats does not require or use Geocaching API partner access. For a new GC code, the phone app opens the cache in an on-device browser. Sign in on Geocaching there if needed. The listing imports automatically when its name, coordinates, and description are available, or you can tap **Import this page**. Puzzle text, hints as shown, and image links are included for AI sharing. Sign-in and membership restrictions remain in effect; the app never invents missing coordinates.

The Geocaching session stays on the phone. The capture reads cache-page content, not cookies, passwords, tokens, or browser storage. Only the selected cache data is saved through your existing private mystery sync. On the web, enter a GC code to open its Geocaching page and use **Import to Geostats** from the browser helper. The helper also supports **Alt+Shift+G** on a cache page. Review and confirm the proposed listing changes in Geostats. Refreshing a listing preserves existing solutions, notes, clues, and attempts.

For bulk imports, expand **Import a GPX file** and tap **Choose GPX file**. Use a downloaded Geocaching GPX or an extracted Pocket Query GPX. Mystery/Unknown caches, published coordinates, puzzle text, and hints are imported. For existing owned mysteries, a nonempty GPX description refreshes puzzle text and new hints are added. Solutions, notes, clues, images and attempts are preserved. Shared puzzles are unchanged. Files must be under 10 MB; listings that exceed the account sync limit are skipped. Bulk import waits for account sync to load and uses only the remaining space within the 500 owned-mystery limit. Excess entries are reported and are not queued for endless sync retries.

Open a mystery and tap **Share with AI** to choose an installed app from the phone's share menu, or **Copy for AI** to copy and paste. Both include cache details, clues, notes, and previous attempts. Attach puzzle images separately.

Text and URL sharing requires mobile version **0.3.0** or later and the API containing `GET /mysteries/lookup/:gcCode`. Android file sharing requires a new native **0.3.1** build. An OTA update alone cannot register the additional file types. Android accepts text, URL, GPX and ZIP shares; the iOS build includes a text/URL share extension. Paste and copy do not depend on incoming-share support.

- By default it targets the Android emulator alias `http://10.0.2.2:3001`, so a local `expo start` works against a local API without extra config.
- To point a device or Expo Go session at the hosted API instead, set `EXPO_PUBLIC_API_URL=https://geostats-api.hampusek.com` before starting Expo.

### Cache data without partner API access

Geostats will not have approved Geocaching API partner access. This permanent constraint is recorded in `AGENTS.md`. Features must work with GPX/Pocket Query files, GSAK imports, browser-helper capture, or the user's own on-device browser session. No consumer keys, partner OAuth, shared Geocaching account, or server-side session cookies are required.

`GET /mysteries/lookup/:gcCode` requires Geostats sign-in and reads trusted catalog metadata plus only the requesting user's imported data. It does not fetch restricted listings remotely. An unknown code returns `MYSTERY_BROWSER_IMPORT_REQUIRED`, which opens the on-device capture flow. A known code without puzzle text also opens browser capture on the phone. The server receives the captured cache through existing mystery sync.

The native phone build includes `react-native-webview` for on-device capture. This needs a new native app build, rather than an OTA update to an older binary. The web browser helper includes puzzle text and image links. Coordinate and field-note sync require helper version 2.12.0 or later. Keep the initiating Mysteries tab open until sync finishes. Premium-only listings remain available only when the user's Geocaching session has access. If Geocaching blocks an embedded browser or requires an unsupported sign-in method, use a GPX or the browser helper.

### Android production builds

The repo now includes EAS build profiles in `eas.json`:

- `preview`: installs as a downloadable `.apk`
- `production`: builds a Play Store `.aab`

Before building, create `apps/mobile/.env` from `apps/mobile/.env.example` and set your public API URL:

```powershell
Copy-Item apps/mobile/.env.example apps/mobile/.env
```

```env
EXPO_PUBLIC_API_URL=https://api.example.com
EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY=your-google-maps-android-api-key
```

The Android map and scratch map screens require a Google Maps SDK for Android API key. After adding or changing `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY`, rebuild and reinstall the Android app; a JS reload will not update the native manifest value.

Then log into Expo and build:

```powershell
corepack pnpm mobile:build:apk
```

That produces an installable Android APK you can download and sideload onto your phone.

Preview builds reuse the EAS-managed Android signing key and remotely increment the Android version code. Each new APK can therefore update the previous installation without uninstalling it. Do not replace or reset the Android credentials in EAS, because Android rejects an in-place update signed with a different key. After installing a preview APK with OTA updates enabled, compatible JavaScript, styling, and asset-only revisions can be delivered over the air:

```powershell
corepack pnpm mobile:update:preview
```

The app checks for a compatible revision when it starts, downloads it, and offers to restart. Changes to Expo SDK packages, native plugins, permissions, maps configuration, or other native code still require a new APK build.

For Play Store submission instead:

```powershell
corepack pnpm mobile:build:aab
```

The mobile app uses Clerk's hosted Account Portal and exchanges the resulting
session token with `/auth/mobile/clerk`. The Expo Clerk config plugin is already
included in the app config. The selected Geostats server supplies its public
Clerk publishable key through `/auth/config`, so the same mobile build can
connect to different self-hosted Clerk applications.

Enable the Native API in that Clerk instance and authorize the mobile callback
`clerk://com.hampu.geostats.hosted-callback` in its redirect URL settings. These
settings belong to each server's Clerk instance; distributing an APK does not
configure them automatically.

`CLERK_AUTHORIZED_PARTIES` continues to restrict browser session origins. The
mobile token exchange also checks any origin present in a signed token, while
allowing native tokens without an `azp` browser-origin claim. Signature and token
expiry verification apply to both exchanges. Verification failures log a reason
code on the API without logging tokens or claims.

### GitHub mobile releases

The **Mobile Release** workflow in GitHub Actions provides three manually selected release paths. `preview-release` is the default and handles both preview distribution paths with one button:

- `preview-release`: creates an installable APK for first-time users and manual native updates, attaches it to a GitHub prerelease, and publishes the same compatible JavaScript/assets revision to installed preview apps over the air. Its deployment and workflow summary link directly to the download page.
- `production-update`: publishes a JavaScript/assets update to installed production builds.
- `play-internal`: builds an Android App Bundle and submits it to Google Play internal testing.

Preview publication now requires an Android emulator smoke test of the candidate APK. The test checks fresh launch and reopening, and preserves screenshots and logcat on failure. A failing startup blocks both the downloadable prerelease and the preview OTA update. The release configuration check also resolves React and React DOM from the app, Expo, and Clerk module scopes; their versions must match exactly. Root pnpm overrides keep transitive renderers on the declared React version.

Preview releases may be dispatched from any branch. `production-update` and
`play-internal` are accepted only when dispatched from `main`.

Android does not allow a sideloaded app to silently replace its installed APK. The automatic part of `preview-release` therefore covers JavaScript, styling, and asset changes. Changes to native packages, plugins, permissions, or Android configuration require the user to install the new APK from the release page; use Google Play distribution when automatic native-binary updates are required.

Configure the following before the first workflow run:

1. Create GitHub environments named `mobile-preview` and `mobile-production`. Require approval on `mobile-production` if production releases should be gated.
2. Add an Expo access token as the `EXPO_TOKEN` secret to both environments.
3. In the EAS project, define `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI`, and `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY` for the `preview` and `production` environments. Values embedded in a mobile app are public; restrict the Google Maps key to the Android package and signing certificate in Google Cloud.
4. Preserve the signing identity of existing preview installs by retaining the Android credentials already managed by EAS. Do not generate or select a replacement key.
5. For `play-internal`, create the Play Console app and upload a Google Play service-account key to the Android app's EAS submit credentials.

The repository does not contain signing keystores or service-account credentials. Preview and production signing credentials and Play submission credentials remain managed by EAS.

After a successful `preview-release` run, open the repository's **Releases**
page in GitHub and select the newest **Geostats Mobile ... Preview** prerelease.
Expand **Assets** in the GitHub mobile app, then tap the `.apk` file. Failed
builds do not create a release.

## Architecture Notes

- The API is the source of truth for accounts, imported cache records, and
  calculated statistics. Web and mobile clients never read from Prisma
  directly.
- User-owned records are scoped through user or owner relations. Cache metadata
  is user-scoped by the `(user_id, gc_code)` pair.
- Cache coordinates are stored as scalar latitude/longitude and as a PostGIS geography point.
- Object storage uses S3-compatible environment variables (Garage by default in Compose) so it can be replaced with cloud S3 later.
- The mobile app uses the same API contracts and shared packages as web.

## Planning an outing

1. Import **My Finds** so Travel can exclude caches you have logged. In
   **Cache library**, import GPX or Pocket Query ZIP files as **Cache list**.
   Several files can be reviewed together. Each GC code has one record per
   account. The update date describes your record, not a live listing check.
2. With GSAK connector 1.15, run the macro manually to choose normal sync,
   unfound caches, the active filter, the whole database or a library refresh.
   Refresh sends database batches but only updates existing library entries.
   Library modes omit user notes and skip log sync. One-click sync continues
   to use the normal finds, hides and trackable workflow.
3. In **Travel planner**, choose **Along a route**, set the corridor width
   and search. You can plan with an empty library. OSRM receives the start,
   finish and via coordinates. It may return just one route. Add towns,
   overnight stops or scenic places in order and recalculate to compare
   another drive. Avoid stops excludes caches within 5 km of a place.
   Road exclusions depend on routing support.
4. For a route Pocket Query, sign in to Geocaching with Premium, install
   browser helper 2.17.0 or later and reload Travel. Choose **Create Pocket
   Query** for the selected drive. Repeat for each leg on long drives.
   The helper keeps a local draft valid for 30 minutes. On the [routes
   page](https://www.geocaching.com/my/userroutes.aspx), choose **Upload a
   Route**. The helper attaches a KML file of the displayed route. If needed,
   download the KML in Travel and choose the file manually. Preview the
   route and save privately. In the same tab choose **Your Created Routes**
   and **Create Pocket Query of Route**, then **Fill query settings**.
   Check the route, radius, filters, schedule and delivery before submitting.
   The helper recognizes selected English controls and lists what it filled.
   Set other fields manually. Dismiss the helper to remove the draft.
   Keep the generated query name so the helper can match it later.
   Travel remembers the route and filters for this account in this browser
   for 14 days from setup. You can close the tab. Use **Forget** to remove
   a pending route if you decide against submitting it.

   When notified, open [Pocket Queries](https://www.geocaching.com/pocket/)
   and select **Pocket Queries Ready for Download**. Click **Import into
   Geostats** beside the matching download. Allow the Travel tab to open.
   The helper transfers the file locally between tabs. Geostats imports the
   GPX or ZIP as a cache list and recalculates the drive after processing.
   For an interrupted import, use **Check import** under **Pending Pocket
   Queries**. If the button is missing or the browser blocks the transfer,
   choose the downloaded file there instead. The shortcut supports up to
   25 MB. For larger files use the regular import page and recalculate.
5. Under **Browse individual sections**, open the suggested section on
   Geocaching.com. Travel prioritizes unreviewed sections with no matches,
   then those without recent matches. Use **Mark reviewed and continue** to
   move on, or choose any section under **Route coverage**.
   Install the linked browser helper and sign in to Geocaching. Open a map
   marker or search results and choose **Review visible caches**. For a
   code without coordinates, open the listing, scroll to the coordinates
   and choose **Add to cache library**. Confirm up to 100 entries at a time.
   Only visible names, codes and coordinates go to the library. Existing
   records are skipped. Keep Travel open in the same browser. The selected
   drive refreshes after new additions. Use **Recalculate** if browser
   storage is disabled or after a file import. For bulk imports, **Route
   coverage** suggests Pocket Query centres and radii. Review marks and
   remembered preferences stay on this device for your account.
6. Compare routes using matches from your imports and solved mysteries.
   Results exclude known disabled and archived caches. A section with no
   matches may still contain caches. Route scores count unfound matches,
   add five points per distinct gap and two per solved unfound mystery.
   Route counts cover all matches. The shortlist spreads up to 100 stops
   across the drive. Lock stops to retain them when they remain eligible.
   **Suggest stops** estimates time, distance and gaps. Verify current access
   before leaving.
7. Save the selected stops. For offline use, download the GPX before leaving
   and visit the web app while online to install the offline reader. Reopen
   the GPX on an offline launch. Checkmarks reset on reload.

## Outings

- **Calendar** shows missing days, including February 29. Schedule trips and
  reminders in the journal. Goal deadlines are reminders you set yourself.
- **Trips** groups finds by imported date. Extend the end date for a multi-day
  outing. Lines follow log order and distances are straight-line estimates.
  **Year in review** and Trips export a square PNG without names of individual
  caches, notes, photos, coordinates or routes.
- **Journal** stores private entries and optional resized photos. DNFs are
  redeemed by a find on or after the attempt date. Use one supply per line.
  Journal entries are included in account backups. Dashboard layout, pinned
  pages, recent caches, saved map views and supply checkmarks are device-local.
- **Data quality** flags records for review. A repeat find is not necessarily a
  duplicate. Event, DNF and listing checks use the map's unfound sample of up
  to 2,500 records. Travel searches the geographic subset of the full import.
- **Groups** uses invitation codes. Anyone with the code can join. Members see
  usernames, shared GC codes, votes, posted updates and self-reported finds.
  Each member's map uses their own available listings and solved coordinates.
  Groups are live shared records and are excluded from personal backups.
- Run saved **Challenge checkers** to filter by progress. Almost there means
  every unmet rule has at least 80% of its numerical requirement. Completed
  requires qualification and an imported find on the linked cache.

Apply migration `000052_field` before using the updated API. The deployment
command is `pnpm --filter @geostats/db db:deploy`.

### GSAK connector setup and updates

GSAK sync is manual. The connector launches a desktop application and can close it after syncing, so Geostats never schedules it in the background.

On the Windows PC running GSAK, download the connector from Imports, open the
`.gsk` file, and choose **Install the macro**. Then click **Import from GSAK** in
Geostats and allow the browser to open GSAK if prompted. The first import runs a
full sync, and later clicks use Quick sync. Starting with connector 1.16,
updates keep the last successful sync position for the same Geostats account,
Geocaching account and GSAK database. Keep the local GSAK settings file
when updating. GSAK closes after a successful
button-launched import. To choose Full sync again, run the macro from GSAK.

Development deployments (`NODE_ENV=development` or `AUTH_MODE=dev`) use
`Geostats-DEV-Import.gsk` and `Geostats-DEV-Admin-Fill-Missing-Cache-Details.gsk`.
Their descriptions start with DEV. The launch link targets the DEV macro and
the sync cursor lives in `GeostatsDEVImportSync.xml`. Production names stay
unchanged. Download and install each connector from its own server. Set
`GSAK_IMPORT_ORIGIN` to the gateway address reachable from the Windows PC,
using the standard HTTP port for GSAK 9 compatibility.

The GSAK import panel compares the version last downloaded by the user with
`GSAK_IMPORT_SCRIPT_VERSION` in `apps/api/src/collector/collector.controller.ts`.
Bump that constant whenever the user-facing macro changes; it also sets the
macro's `MacVersion`. Older downloads and connectors with an unknown version
show an update banner. Downloading the current connector clears the banner.
Open the downloaded file to install the update before using the import button.

The Mysteries page also detects the installed Geocaching browser helper and
shows an update banner when its version is older than `MYSTERY_USERSCRIPT_VERSION`
in `apps/web/lib/mystery-userscript.ts`. Bump that constant when the helper changes.
Legacy helpers that advertise note support but do not report a version also get
an update notice. The banner clears when the current helper is active after
installation and a page reload.
