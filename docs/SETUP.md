# Backend setup

The workspace’s Cloudflare backend is already deployed at `https://bcc-scoring.bcc-scoring-club.workers.dev/api`. Live authentication, permissions, revocation, persistence and conflict checks passed against it. The following steps document how to recreate or manage the setup.

Choose one hosted backend. Cloudflare D1 supports Google Sign-In and access keys. Google Sheets supports access keys. The app remains usable locally without either.

## Recommended: Cloudflare Worker + D1

As checked December 3, 2026, [D1’s free limits](https://developers.cloudflare.com/d1/platform/limits/) include 500 MB per database, 5 GB total account storage, and seven days of Time Travel recovery. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) includes five million rows read and 100,000 rows written per day. [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) includes 100,000 requests per day and 10 ms CPU per request. Stay on the Free plan if $0 is mandatory; usage above free quotas can interrupt service. Each club is limited to 1,000 matches; finished matches are stored compressed, at roughly 10 KB each.

1. Create a Cloudflare account on its Free plan. Install Node 22.12+.
2. From the repository root, build the shared files:

   ```sh
   node scripts/build-worker.cjs
   node scripts/create-owner-key.cjs
   ```

   The second command creates `.local/bcc-owner-credentials.json`, ignored by Git, with owner-only file permissions. Keep the raw `ownerKey` in a password manager. Only its SHA-256 hash goes to Cloudflare.

3. In `backend/worker`, authenticate to **your** Cloudflare account and create the database:

   ```sh
   cd backend/worker
   npx wrangler@4 login
   npx wrangler@4 d1 create bcc-scoring
   ```

4. Put the returned `database_id` into `wrangler.jsonc`, replacing the placeholder. The database ID is an identifier, not a login credential.
5. Create tables and configure the owner hash:

   ```sh
   npx wrangler@4 d1 execute bcc-scoring --remote --file=schema.sql
   npx wrangler@4 secret put OWNER_KEY_HASH
   ```

   At the prompt, paste `ownerKeyHash` from your local credentials file. Do **not** paste `ownerKey`. All D1 access happens through the Worker’s `DB` binding; never create a public database proxy.
6. Deploy:

   ```sh
   npx wrangler@4 deploy
   ```

7. In the app’s Club tab, enter `https://bcc-scoring.YOUR-SUBDOMAIN.workers.dev/api` and the raw `ownerKey`. An empty backend can receive the local club data when **Upload local data if backend is empty** is enabled. Clear sample data first. Existing server data replaces the local workspace, so export local matches you wish to keep before connecting.
8. Issue per-person keys in **Manage access keys**. Give each key a person’s label and appropriate role. Revocation prevents its future server access.
9. Configure [Google login](GOOGLE_LOGIN.md) if desired. Key login works first and provides a recovery path.

The Worker serves public score links at the same `/api?match=...&token=...` URL produced by the app; `/public` returns the redacted match JSON. Both are unlisted/token-protected. Administrative requests use HTTPS POST `/api`. Never put administrative keys in URL query parameters.

After changing the schema, re-run `d1 execute ... --file=schema.sql`; the statements are idempotent. Do not reset the database when deploying code changes. Keep a protected export of club data, and use Cloudflare Time Travel for database recovery when needed. Never place exports under `preview/` or GitHub Pages.

To rotate the owner key, generate a new key/hash in a protected local file, update `OWNER_KEY_HASH`, and connect again. Updating the hash invalidates the old owner key; Google owner sessions are managed separately through Google membership/owner configuration.

## Alternative: Google Sheets

1. Create a **private** Google Sheet in your account. Do not publish it, share it with spectators, or enable public link access.
2. Open **Extensions → Apps Script**. Add `backend/Code.gs`, `backend/Analytics.gs`, and an HTML file named **Public** containing `backend/Public.html`.
3. In project settings, enable the manifest editor and use `backend/appsscript.json`.
4. Select and run **setup_** from the Apps Script editor. Authorize access to your spreadsheet. Copy the owner key from that run’s execution log into a password manager. Setup refuses to run again over an existing club. Use **rotateOwnerKey_** to replace the owner key.
5. Deploy as **Web app**, **Execute as: Me**, **Who has access: Anyone**. Anonymous web-app access is required for public scores; every administrative POST is still authenticated. Your Workspace administrator might restrict anonymous deployments.
6. Copy the deployment’s HTTPS `/exec` URL. Enter it and your owner key in the app’s Club tab. Do not use the `/dev` test URL.
7. For updates, edit the existing deployment and select a new version, preserving its `/exec` URL.

The State tab contains chunked JSON snapshots. The Keys tab contains only key hashes. They are storage tables, not manual score-entry forms. A script lock and revision checks prevent concurrent updates silently replacing each other. Private helper functions end in `_`, so the public scorecard cannot invoke setup, key rotation, or internal data access through `google.script.run`.

The Sheets option does not implement Google member login; use D1 for that. No Google OAuth token belonging to the spreadsheet owner is ever sent to spectators.

## GitHub

A private GitHub repository can store this source. The included `.gitignore` excludes local keys, OAuth configuration overrides, SQLite files and Wrangler deployment state. Inspect the files you commit. Do not commit club backups or real player data.

GitHub Pages can host a static sample/public UI, but it cannot execute this scoring API or run the database. The implemented spectator page is already hosted by the Worker or Apps Script. No GitHub publishing is needed for live sharing.
