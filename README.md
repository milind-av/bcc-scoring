# Crease

Ball-by-ball cricket scoring for any number of clubs: a phone-first web app, live public scorecards, and explainable player, MVP and captaincy ratings. It started as the BCC club's scoring app, and BCC is its first club.

Live app: https://bcc-scoring.bcc-scoring-club.workers.dev/app/

A native iPhone/iPad cricket scorer with live browser scorecards, club roles, private player contacts, optional Google Sign-In, fielding credits and explainable MVP/player ratings. Requires iOS 17+. The Xcode target is **BCCScoring**; the `Boundary` source-folder name is internal.

Open **BCCScoring.xcodeproj**, select a signing team, then run on an iPhone or simulator. On a fresh installation, use **Explore a sample match** or add players, create two teams and start a match. Local scoring works before configuring a backend. See [TODO.md](TODO.md) for the task tracker and verification status.

## Identity and previews

The original minimalist cricket mark is saved at [BCC-Logo.svg](BCC-Logo.svg) and [BCC-Logo.png](BCC-Logo.png). The opaque app-icon export is [BCC-AppIcon.png](BCC-AppIcon.png); it is installed in the app’s asset catalog. Matching branding appears in the app and live-score website. Root reversed/vector versions are included for dark surfaces.

The native app follows the phone’s light/dark appearance. The spectator website defaults to dark and offers a light toggle.

## Web app (primary)

Open **https://bcc-scoring.bcc-scoring-club.workers.dev/app/** in any browser and sign in with Google or an access key from your club. On iPhone: Safari → Share → **Add to Home Screen**. It runs full screen, works offline and syncs with the same Cloudflare D1 club data. No app store or weekly re-signing is needed. A deploy updates everyone.

- **Teams:** pick players from the whole pool with checkboxes, regular players first, then occasional. Regular means played at least half of the last 8 matches, or pinned per player in Players.
- **Fast scoring:** one tap per run, a one-tap wide, and an Nb/B/Lb button sheet. Wickets take a few taps. Every ball shows an Undo toast. Undo is instant and can be redone. Undo takes back exactly the last thing that happened and names it on the button: a ball, a retirement, an injury replacement, an innings ended by hand (it resumes, with every ball kept) or the start of an innings. Undo on a completed match asks first.
- **Fix an earlier ball:** tap any ball since the last wicket, change it, and later balls replay automatically, with strike, free hits and over ends recomputed. Balls before a wicket or retirement are locked; use Undo for those. A correction that would move the end of an over already bowled past (a legal ball changed to a wide or no ball, or back) is refused, because the overs after it would no longer line up with their bowlers.
- **Bowling limit:** a fifth of the overs each (20 overs: 4 each; 22 overs: two bowlers may bowl 5). Under 5 overs it is one over each. A squad too small for that shares the overs evenly, so there is always someone who may bowl; an over finished for an injured bowler counts for both bowlers.

Source is in `backend/web/` (`engine.js`, `app.js`, `app.html`, `sw.js`). `node scripts/build-worker.cjs` bundles it into the Worker, and `npx wrangler@4 deploy` in `backend/worker/` publishes it. Tests: `backend/tests/webapp.test.mjs`. `node scripts/fuzz-engine.mjs 1000 1` plays 1,000 random matches (seed 1) through the engine the way the app does, with every kind of delivery, fielding entry, retirement, injury replacement, undo, ball correction and player swap, and checks the scorebook, the server's validation, the ratings and the awards after every step.

## Clubs

- **Starting a club:** anyone signs in with Google and starts a club, which makes them its owner. Each Google account can start up to 3 clubs (`CLUBS_PER_ACCOUNT`), and the server holds at most `MAX_CLUBS` (500 unless set). A club gets an address made from its name, such as `riverside-cc`. Score links use the address, so it never changes, even after a rename.
- **Joining a club:** owners invite members by Google email with a role, or create access keys. One person can belong to several clubs and own several. They switch clubs from Club → **Switch or start a club**. Nobody can open a club they aren't in: the list shows only their own clubs, and an access key opens only the club it was made for.
- **Owners:** a club always keeps at least one owner. An owner can make another member an owner, then step down.
- **The app owner** (`OWNER_EMAIL`) runs Crease. They see every club's name, owners, size and activity, but not its players or scores. They can set up a club for someone (its owner takes over at their next Google sign-in), set who owns a club, suspend a club and delete one. They can't make themselves an owner of a club; its owners have to invite them.
- **Score links** look like `/?club=<address>&match=…&token=…`. Links from before clubs existed have no club, and open in the club named by `LEGACY_CLUB`.
- **Upgrading a one-club database:** `node scripts/migrate-multi-club.mjs --database NAME --slug bcc --name "BCC" --short BCC --remote`. It first saves a full backup in `backups/` (never committed). Then the existing club becomes the first club, keeping its data, keys, Google members, sign-ins, notifications and device counts. The old owner key becomes that club's owner key.

## Install on your own iPhone (optional, no longer maintained)

Connect and unlock the physical phone, tap Trust, and sign into your Apple account in Xcode → Settings → Accounts. Use your free Personal Team. Then run:

```sh
python3 scripts/install-iphone.py
```

The helper excludes simulators, signs a physical iOS build, installs it and opens the app. It saves diagnostics privately under `.local/`. Free signing normally expires after seven days; repeat the command to renew the installation without uninstalling the existing app.

## Connect the club

For this workspace, the deployed API is `https://bcc-scoring.bcc-scoring-club.workers.dev/api`. The server starts with an empty club. Your app can connect with the owner key from the private local credential file, or with the configured owner Google account.

The recommended hosted option is a free Cloudflare Worker + D1 database. It hosts the API and spectator website together. The database has no public connection string in the app. Google Sheets is an alternative for access-key login.

1. Follow [database/backend setup](docs/SETUP.md).
2. Enter its URL in the app’s **Club** tab and connect with the owner key.
3. Issue a unique key per person, or configure [Google Sign-In](docs/GOOGLE_LOGIN.md) and approve member emails.
4. A connected member sees the club’s matches directly. Share a match using its share button for viewers without the app. Viewers need no account.

The native simulator build has passed. The free D1 database and Worker are deployed at https://bcc-scoring.bcc-scoring-club.workers.dev, and OAuth client IDs are configured. The app’s backend URL is prefilled. The owner credential is saved privately in `.local/bcc-owner-credentials.json`; never publish it. A real Google consent/sign-in and physical-device signing/install still need user interaction. A sample spectator page can be served with:

```sh
node scripts/preview.cjs
```

Then open `http://127.0.0.1:8787`. It displays clearly labelled sample data, not a live deployed match.

## Scoring

Create players with just their names; mobile numbers are optional. Teams hold rosters, and match creation copies those rosters as the playing squads. Set the toss, captains, overs, pitch number and manually entered ground details. Ground directions open Google Maps without location permission.

The scorer supports regular runs, extras, free hits, wickets, run outs, retired hurt with return, retired out, keeper changes, innings closure, chases and undo. Use the **Fielding** row (Stop, Misfield, Drop) to record stops, misfields and dropped catches with runs saved or cost, and **More options** for extras such as byes, leg byes and runs off a no ball. Wicket entry can credit catchers, run-out fielders and keepers. Fielding estimates affect impact, not the actual score.

End-of-over comparisons show both teams’ cumulative scores. Chase screens prominently show runs needed, balls remaining and required run rate. Delivery history is a score log, without a commentary feed.

Every rating (career, form, batting, bowling, fielding and captaincy) starts at **35** and builds up from there in whole numbers up to 99, with a career progression chart and match-by-match changes. Each completed match adds how far a player stood out in that match, plus a smaller part measured against their own average, so a good match never lowers a rating. MVP explains batting, bowling, fielding and recorded captaincy decisions, including strike rate versus other batters. The server works out ratings, career stats and awards once each time a result changes and stores them; devices get the numbers and draw the charts themselves. See [rating formulas](docs/RATINGS.md).

## Privacy and access

| Role | Permissions |
| --- | --- |
| App owner | List of all clubs (names, owners, size, activity); set up clubs for others, set owners, suspend and delete clubs. No access to a club's players or scores |
| Owner | All club actions, the club's name, access keys and Google members; can make other owners. One person can own several clubs |
| Admin | Players, private contacts, teams, match creation and scoring |
| Scorer | Score existing matches; no phone access or roster editing |
| Player | View club scores, squads, profiles and ratings |
| Public link holder | View one match’s scorecard, names and performance stats |

Public responses explicitly exclude phone numbers, member emails, authentication data and private metadata. Admins can replace a public match token to revoke the old link. Keys and Google sessions are hashed on the server; device credentials use Keychain. Club data is stored locally in protected files for offline use. Read [privacy/data flow](docs/PRIVACY.md) before using real club data. Every table and field the app stores is listed in the [data schema](docs/SCHEMA.md).

No paid SMS or WhatsApp OTP is enabled. Those delivery methods do not meet the requirement for an ongoing $0 login service. Google Sign-In and per-person keys are the implemented options.

## Development and checks

No CocoaPods, XcodeGen or web build system is needed. The iOS Xcode project references Google’s official GoogleSignIn and GoogleSignInSwift packages, pinned at 9.2.0 for the iOS 17 deployment target. Keys-only/local scoring also work with OAuth left unconfigured. Network access is required to resolve Swift package dependencies the first time.

```sh
# Swift engine and analytics tests, with full Xcode
swift test

# Same cases using Command Line Tools without XCTest
python3 scripts/test-core.py

# Backend and actual SQLite tests (Node 22.12+)
node --experimental-sqlite --test backend/tests/*.test.*

# Rebuild shared backend sources after changing canonical Apps Script/HTML/analytics
node scripts/build-worker.cjs

# Regenerate the Xcode project after adding Swift files
python3 scripts/generate-project.py

# iOS simulator build (full Xcode and accepted Apple license required)
xcodebuild -project BCCScoring.xcodeproj -scheme BCCScoring -destination 'generic/platform=iOS Simulator' -derivedDataPath /tmp/bcc-build CODE_SIGNING_ALLOWED=NO build
```

`backend/Code.gs`, `backend/Analytics.gs` and `backend/Public.html` are canonical shared sources; `backend/web/sync.js` is the ball-delta code shared by the server, the app and the score page. The worker build script generates `backend/worker/shared.mjs`, `delta.mjs` and `page.mjs`. Worker authentication and requests live in `backend/worker/index.mjs` and `google-auth.mjs`; per-record D1 storage lives in `backend/worker/store.mjs`, and stored ratings and stats in `backend/worker/stats.mjs`. The Swift engine is UI-independent and tested against shared analytics fixtures.

## Practical limits

This first version supports limited-overs, six-ball overs, two innings. DLS, super overs, declarations and penalty-run awards are not implemented. Each player, team and match is stored and saved on its own, so scoring a ball sends and saves only that match, and only the balls the server doesn't have. Opening a club downloads players, teams and a one-line summary of each match; a match's balls download only when it is opened, and ratings and stats come from the server. Spectators and other devices fetch only the balls they lack every 15 seconds; when nothing changed, the server reads only the club's revision. One device scores a match at a time: the first device to score it holds it until it ends, and another device scores only after choosing Take over scoring. Offline changes queue locally. If another device changed the same record first, its copy wins and the local one downloads as a backup. Undo sends only how far back the innings now ends; fixing an earlier ball sends the balls from just before it.

Configured limits per club are 500 players, 80 teams, 1,000 matches and 1.5 million characters of JSON per match. Finished matches are stored gzip-compressed (about a tenth of their JSON size). These are application limits, separate from the provider’s storage quota. There is no in-app backup import or automatic archive UI yet.

See [installation and distribution options](docs/DISTRIBUTION.md). Apple may charge for distribution through its paid developer program; free backend/login does not make Apple distribution free. Personal-device development is possible with Xcode signing subject to Apple’s current limits.

## Author

BCC Scoring APP is designed, built and maintained by **Milind Patel**. Club data (players, matches, contacts) lives in the deployed database and is not part of this repository.
