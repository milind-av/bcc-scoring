# Data schema

Everything Crease stores lives in one Cloudflare D1 database, in the ten tables below. Every club shares that database, and each row belongs to one club. The table definitions are in [backend/worker/schema.sql](../backend/worker/schema.sql). [scripts/migrate-multi-club.mjs](../scripts/migrate-multi-club.mjs) upgrades a database from the one-club app.

- **Each club's data** is its players, teams and matches, every match down to each ball. Each player, team and match is its own row in `club_records`, so a save writes only what changed (section 2 lists what each one holds).
- **The other tables** handle clubs, live scoring, public score pages, people, sign-in, notifications and device counts.
- **Ratings, career stats, impact and awards are worked out on the server** once each time a result changes, and kept in `club_stats` (section 3). Devices get the numbers and draw the charts themselves.

```
clubs ──▶ club_records                      one row per player, team and match
  │         ├─ player
  │         ├─ team
  │         └─ match
  │              └─ innings[] (up to 2)
  │                  ├─ events[]  one per ball
  │                  │    └─ delivery ── fielding, captainCredit
  │                  ├─ retirements[]
  │                  ├─ keeperChanges[]
  │                  └─ bowlerChanges[]
  ├─ match_scorers                           which device is scoring each live match
  ├─ club_stats                              ratings, career stats and match analysis
  ├─ access_keys ───────────────┐
  ├─ memberships ── accounts ── sessions     sign-in
  ├─ device_visits ◀────────────┘            device counts per key or member
  └─ push_subscriptions                      live-score notifications
```

Who can do what: the app owner (`OWNER_EMAIL`) sees the list of clubs and can suspend, delete or set owners, but opens a club's data only as one of its members. A club's owners manage its members, keys and settings. Admins, scorers and players use it with their role. See [PRIVACY.md](PRIVACY.md).

## 1. Database tables

### clubs

One row per club, with the counters that tell a device whether anything changed.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | text | Random ID. |
| `slug` | text | The club's address in links, such as `riverside-cc`. Made from the name when the club starts, unique, and never changed, so score links keep working after a rename. |
| `name` | text | Club name, 2–60 characters. |
| `short_name` | text | 1–5 capital letters or digits, such as `RCC`. |
| `status` | text | `active` or `suspended`. Nobody can open a suspended club, and its score links stop working. |
| `created_by` | text | The account that started it (`accounts.id`); empty for a club set up by the app owner or upgraded from the one-club app. Each account can start up to 3 clubs. |
| `created_at` | integer | When it started (Unix seconds). |
| `revision` | integer | Goes up by one with every save. Each record a save changes is stamped with it, so a device that has revision N asks only for records stamped after N. When nothing changed, the answer comes from this row alone. |
| `derived_revision` | integer | The last revision that changed something a public score page shows besides its match: a player, a team, a finished match or a deleted match. Balls in a live match leave it alone. |
| `results_revision` | integer | The last revision that finished a match, or changed or deleted a finished one. The stats depend only on these. |
| `stats_revision` | integer | The `results_revision` the stats in `club_stats` were worked out from; −1 before the first time. |
| `stats_hash` | text | Fingerprint of the club's stats file, starting with the formula version. Devices compare it with their own copy. After an update that changes a formula, the stats are worked out again the next time the club is opened. |

### club_records

One row per player, team and match. A save sends only the records it changed, each with the revision it started from. If another device changed one of them first, the save is refused and names those records: the app keeps the other device's copy of them, downloads its own as a backup, and sends the rest again. Each save, however many records it writes, bumps `clubs.revision` once, in one step, so two devices can never both build on the same revision.

| Column | Type | Meaning |
| --- | --- | --- |
| `club_id` | text | The club (`clubs.id`). |
| `kind` | integer | 0 player, 1 team, 2 match. |
| `id` | text | The player's, team's or match's ID. |
| `position` | integer | Order within its list: new matches go first, new players and teams last. |
| `revision` | integer | The club revision that last changed this record. |
| `deleted` | integer | 1 for a deleted record. It keeps its row without data, so devices that still have it learn it is gone. |
| `summary` | text | For a match, a short summary as JSON text: title, date, venue, overs, teams, squads, captains, toss, status and each innings' score. Empty for players and teams. The match list and the stats start from these, without reading any balls. |
| `data` | blob | The record ([section 2](#2-club-data-players-teams-and-matches)) as JSON text, or gzip-compressed JSON once it is over 512 characters. A match being scored is saved on every ball, so it stays text, which is cheaper to read and write, until it ends. |

A record can be at most 1.5 million characters of JSON, before compression.

**What a device gets.** Players and teams come whole. Matches come as summaries, enough for the match list; a match's balls come only when someone opens it. A device holds the whole of the live matches, the matches with changes not yet sent, and the last few it opened.

**Saving and refreshing a live match.** A device that already has a match sends a short fingerprint of its balls (an ID per innings plus a hash of the balls so far), and gets back only what it lacks: the new balls, with the match and innings details that changed. An undo comes back as "the innings now ends at ball N"; a corrected ball comes back as the balls from just before it. A device scoring the match sends its own changes the same way. A fingerprint that doesn't match means the whole match is sent.

### match_scorers

Which device is scoring each live match. Only one device scores a match at a time: the first device to start its innings or score a ball holds it until the match ends, is reset to not started, or is deleted. Any other device's change to that match is refused with "This match is being scored on another device" until someone with scoring rights chooses **Take over scoring** there. Players (view only) can't take over.

| Column | Type | Meaning |
| --- | --- | --- |
| `club_id` | text | The club. |
| `match_id` | text | The match. |
| `device` | text | The random code of the device scoring it (see `device_visits`). |
| `source` | text | How that device signed in: `key:<access key id>` or `member:<membership id>`. The app uses it to say "your other device". |
| `since` | integer | When it started scoring (Unix seconds). |
| `seen` | integer | Its latest save to this match, shown as "Last ball 2 minutes ago". |

### club_stats

Ratings and stats, worked out on the server from the finished matches each time a result changes, so no device replays the season. Each row is one file:

| Key | What it holds |
| --- | --- |
| `''` | The club's stats file: each player's ratings, career stats, impact (total and matches) and award counts. |
| `m:<match id>` | One finished match: each player's impact, both squads' strength before it, and the awards. |
| `p:<player id>` | One player's history: after each finished match they played, their ratings, impact, figures and awards. |
| `#` | How far the season replay got. Server only. A newly finished match that comes after all the others is added on its own. Editing or deleting a finished match, finishing one dated before others, or a formula change replays the season. |

| Column | Type | Meaning |
| --- | --- | --- |
| `club_id` | text | The club. |
| `key` | text | As above. |
| `revision` | integer | The `results_revision` it was worked out from. A run that started earlier never overwrites or removes a later one's rows. |
| `hash` | text | Fingerprint of the data. A device sends the hashes it holds and gets back only the rows that changed. |
| `data` | blob | JSON, gzip-compressed once over 512 characters, with numbers rounded to three decimals. Only IDs and cricket numbers: no names, phone numbers, emails or keys. |

A device asks for the club's stats file with every refresh (it comes back only when it changed), a match's row when the match is opened, and a player's history when their profile is opened.

**Public score pages** get the match with the squad's names and team colours, their ratings, and for a finished match its `m:` row. A page refreshes every 15 seconds. When nothing changed, it gets back only the revision. Otherwise it gets the new balls, as above, and works out live impact and the win chart itself.

### access_keys

Keys for signing in without Google. A key opens one club with one role. Only a hash of each key is kept: the key itself is shown once, when it's created.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | text | Random ID. |
| `club_id` | text | The club it opens. |
| `label` | text | Name shown in the app, for example "Club mates (view only)". Up to 80 characters. |
| `role` | text | `owner`, `admin`, `scorer` or `player` (view only). Owners can create admin, scorer and player keys. Owner keys come only from the upgrade, which turns the one-club app's owner key into one. |
| `hash` | text | SHA-256 of the key. |
| `created_at` | integer | When it was made (Unix seconds). |
| `revoked` | integer | 1 once revoked. A revoked key stops working at once. |

### accounts

People who have signed in with Google. One account can belong to several clubs.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | text | Random ID. |
| `google_sub` | text | Google's ID for the account. |
| `email` | text | The account's verified Gmail or Workspace email, lowercase. |
| `created_at` | integer | First sign-in (Unix seconds). |

### sessions

One row per device signed in with Google. A session belongs to the person; each request names the club it is for.

| Column | Type | Meaning |
| --- | --- | --- |
| `hash` | text | SHA-256 of the session key held by the device. |
| `account_id` | text | The account (`accounts.id`). Deleting the account deletes its sessions. |
| `expires_at` | integer | When it ends (Unix seconds). A session ends after 30 days without opening the app; each use pushes this date back. |

### memberships

Who can open which club with Google, and with which role.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | text | Random ID. |
| `club_id` | text | The club. |
| `email` | text | The invited email, lowercase. One membership per email per club. |
| `account_id` | text | Empty until someone signs in with that email; then their account. After that, only that account can use it. |
| `role` | text | `owner`, `admin`, `scorer` or `player`. A club always keeps at least one owner. |
| `disabled` | integer | 1 to block this person from this club only. |
| `created_at` | integer | When they were invited (Unix seconds). |

### push_subscriptions

Browsers that turned on live-score notifications, one row per browser and club.

| Column | Type | Meaning |
| --- | --- | --- |
| `club_id` | text | The club whose matches it follows. |
| `endpoint` | text | The browser's push address (from the browser's push service). |
| `p256dh`, `auth` | text | The browser's encryption keys for push messages. |
| `prefs` | text | JSON of which kinds are on: `overs`, `wickets`, `milestones`, `results`. |
| `member` | text | The membership ID, or the role for key sign-ins. |
| `updated_at` | integer | When it was last turned on or changed (Unix seconds). |

### device_visits

Devices counted per key or member, for the Access keys card.

| Column | Type | Meaning |
| --- | --- | --- |
| `club_id` | text | The club. |
| `source` | text | `key:<access key id>` or `member:<membership id>`. |
| `device` | text | A random code the browser makes for itself (16–64 letters, digits, `-` or `_`). It holds nothing about the device or person. |
| `first_seen` | integer | First visit with this sign-in (Unix seconds). |
| `last_seen` | integer | Latest visit, written at most once every 5 minutes. "On now" means `last_seen` is within the last 10 minutes. |

No IP addresses are kept. Revoking a key, removing a member, deleting an account or deleting the club deletes their rows.

## 2. Club data (players, teams and matches)

Each player, team and match is one JSON record in `club_records`. Times are Unix seconds. IDs are 1–100 letters, digits or `-`. The server checks every rule below on each record a save changes, and refuses a record that breaks one ([validatePlayer_, validateTeam_ and validateMatch_ in backend/Code.gs](../backend/Code.gs)). A club can have up to 500 players, 80 teams and 1,000 matches. Players and teams are edited, never deleted; matches can be deleted.

The app and a backup file put them together as one document: `{ revision, players: [...], teams: [...], matches: [...] }`, where `revision` is the club's `clubs.revision`.

### Player

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | text | Player ID. |
| `name` | text | Up to 100 characters. |
| `phone` | text | Up to 50 characters. Only the owner and admins receive it; everyone else gets it blank. |
| `specialty` | text | `Batter`, `Bowler`, `All-rounder` or `Wicketkeeper`. |
| `regular` | true / false, optional | Pins the player as a regular (true) or occasional (false). When absent, regular means playing at least half of the club's last 8 matches. |
| `invitee` | true / false, optional | A guest the club asks along. Never counted as a regular, and left out of ranked lists unless you choose "Everyone". |

### Team

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | text | Team ID. |
| `name` | text | Up to 100 characters. |
| `shortName` | text | 2–5 characters, shown on scorecards. |
| `color` | text | Six-digit hex colour, without `#`. |
| `playerIDs` | array | The team's list of players. A match can use anyone, so this is just the starting list. |

### Match

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | text | Match ID. |
| `title` | text | Up to 150 characters, for example "Red v Yellow". |
| `date` | number | Start time. |
| `venue` | text | Ground name, up to 200 characters. |
| `pitchNumber` | text | Up to 40 characters. |
| `groundAddress` | text | Up to 300 characters. |
| `mapsURL` | text | Google Maps link only, or empty. |
| `oversLimit` | number | Overs per side, 1–50. |
| `teamAID`, `teamBID` | text | The two teams (different). |
| `teamAPlayers`, `teamBPlayers` | arrays | Each side's squad, 2–30 players. Nobody can be on both. |
| `teamACaptainID`, `teamBCaptainID` | text, optional | Captains; each must be in their squad. |
| `battingFirstTeamID` | text | One of the two teams. Set when the toss is recorded. |
| `tossNote` | text | For example "BCC RED won the toss and chose to bat". |
| `status` | text | `scheduled` (no innings yet), `live`, `inningsBreak` or `completed` (two innings). |
| `innings` | array | Up to 2 [innings](#innings). |
| `shareToken` | text | 40–100 characters. The secret part of the match's public score link; replacing it turns off the old link. |

### Innings

| Field | Type | Meaning |
| --- | --- | --- |
| `battingTeamID`, `bowlingTeamID` | text | The first innings is batted by `battingFirstTeamID`, the second by the other side. |
| `strikerID`, `nonStrikerID`, `bowlerID` | text or null | Who is on strike, at the other end and bowling right now (live scoring). |
| `events` | array | Every ball in order, up to 1,500 ([events](#event-one-ball)). At most `oversLimit × 6` legal balls. |
| `retirements` | array | [Retirements](#retirement). |
| `keeperChanges` | array | [Keeper changes](#keeper-change). |
| `bowlerChanges` | array, optional | [Mid-over injury replacements](#bowler-change-injury). |
| `tacticalBowlingStarts` | array, optional | Ball positions where a captain's bowling change began. Used for captaincy credit. |

**Bowling limit, checked on save.** Each bowler gets a fifth of the overs, and the remainder lets that many bowlers bowl one more (20 overs: 4 each; 18 overs: 3 each, three bowlers may bowl 4). A small squad shares the overs evenly instead. A bowler can change mid-over only through an injury replacement.

### Event (one ball)

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | text | Ball ID. |
| `strikerID`, `nonStrikerID` | text | The two batters, from the batting squad and not yet out. |
| `bowlerID` | text | From the bowling squad. |
| `delivery` | object | What happened ([delivery](#delivery)). |
| `timestamp` | number, optional | When it was scored. Imported matches don't have it. |

### Delivery

| Field | Type | Meaning |
| --- | --- | --- |
| `batRuns` | number | 0–6 runs off the bat. Must be 0 on wides, byes and leg byes. |
| `extra` | text | `none`, `wide`, `noBall`, `bye` or `legBye`. |
| `extraRuns` | number | 0–10. 0 when `extra` is `none`; 1 for a no-ball (the penalty); for a wide, bye or leg bye it's all the runs, at least 1. |
| `noBallByes` | number | 0–6 byes or leg byes run off a no-ball (not with bat runs). 0 on any other ball. |
| `noBallLegByes` | true / false | Whether `noBallByes` were leg byes. |
| `wicket` | text, optional | `bowled`, `caught`, `lbw`, `runOut`, `stumped` or `hitWicket`. |
| `dismissedPlayerID` | text, optional | Who was out. Present exactly when `wicket` is. |
| `fielding` | object, optional | [Fielding credit](#fielding). |
| `captainCredit` | object, optional | `fieldPlacement` and `bowlingChange` (true / false). A field-placement credit needs a fielding entry on the same ball. |

**Wicket rules:**

- Anything but a run out dismisses the striker, with no runs on the ball (a wide can still count its 1).
- On a no-ball or a free hit, only a run out counts.
- On a wide, only a run out, stumping or hit wicket counts.

### Fielding

| Field | Type | Meaning |
| --- | --- | --- |
| `playerID` | text | A fielder from the bowling squad. |
| `kind` | text | `catchTaken`, `brilliantCatch`, `droppedCatch`, `runOut`, `stumping`, `stop`, `brilliantStop` or `misfield`. |
| `runsSaved` | number | 0–6, for stops. |
| `runsCost` | number | 0–6, for drops and misfields. |

**How kinds must match the ball:**

- A catch needs a `caught` wicket, a run out a `runOut` wicket and a stumping a `stumped` wicket.
- A dropped catch can't be on a wicket ball.
- Drops and misfields can only cost runs; the other kinds can only save them.

### Retirement

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | text | Retirement ID. |
| `playerID` | text | The batter. |
| `hurt` | true / false | Retired hurt (costs nothing) or retired out (counts as a dismissal). |
| `returned` | true / false | Whether they came back to bat. |
| `afterBallCount` | number | How many balls of the innings had been bowled. |
| `previousStrikerID`, `previousNonStrikerID`, `previousBowlerID` | text, optional | Who was in before, so the retirement can be undone. |

### Keeper change

| Field | Type | Meaning |
| --- | --- | --- |
| `playerID` | text | New wicketkeeper, from the bowling squad. |
| `afterBallCount` | number | From which ball. |

### Bowler change (injury)

| Field | Type | Meaning |
| --- | --- | --- |
| `playerID` | text | Bowler who finished the over. |
| `replacedID` | text | Injured bowler. |
| `afterBallCount` | number | From which ball. |

## 3. Ratings and stats

The server replays the finished matches in date order and keeps the results in `club_stats` ([section 1](#club_stats)). A change to the formulas therefore applies to every past match at once. The formulas are in [docs/RATINGS.md](RATINGS.md) and [backend/Analytics.gs](../backend/Analytics.gs).

### Per player per match (impact, in `m:` rows)

| Field | Meaning |
| --- | --- |
| `batting`, `bowling`, `fielding`, `captaincy`, `total` | Impact in each part and in all, measured against this match's own par. |
| `battingVsAverage`, `battingOverReplacement`, `bowlingVsAverage`, `bowlingOverReplacement` | The two pieces of batting and bowling impact. |
| `matchScore` | Impact plus award credits. Picks Man of the Match and Fighter of the Match. |
| `ballsFaced`, `ballsBowled`, `fieldingChances`, `catchesHeld`, `drops`, `runsSaved` | Counts behind the impact. |
| `battingStandout`, `bowlingStandout`, `fieldingStandout`, `captaincyStandout` | How far the player stood out in this match, each in units of the match's spread. |
| `battingCredit`, `bowlingCredit` | The standout after the comparison with the player's own average. This is what the ratings add up. |

### Per player (ratings, in the stats file)

| Field | Meaning |
| --- | --- |
| `career` | One number, 1–99. Everyone starts at 35; it's built from the running total of batting, bowling and fielding credits, weighted by role. |
| `batting`, `bowling`, `fielding`, `captaincy` | Ratings for each skill, 1–99, also from 35. |
| `form` | Recent form, 1–99. Moves toward each match's level, faster the more the player did in it. |
| `strength` | Used for the pre-match chance: 35 + 20 × career total ÷ (matches + 9). |
| `careerTotal`, `careerBattingTotal`, `careerBowlingTotal`, `careerFieldingTotal` | The running totals behind `career`. |
| `careerBatting`, `careerBowling`, `careerFielding` | The same totals in rating points; with the start of 35 they add up to `career`. |
| `battingWeight`, `bowlingWeight`, `bowlingShare` | Role: how much of a batter or bowler the player is, from the balls they have faced and bowled. |
| `matches`, `battingInnings`, `bowlingSpells`, `captained`, `mvpAwards` | Counts. |

Also stored: awards, and career stats such as runs, wickets, maidens, averages and economy. Worked out on the device: the pre-match win chance (from both squads' average `strength`), live impact during a match, the ball-by-ball win chart, and every chart.
