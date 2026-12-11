# Data schema

Everything the app stores lives in one Cloudflare D1 database, `bcc-scoring`, in the seven tables below. The table definitions are in [backend/worker/schema.sql](../backend/worker/schema.sql).

- **The club itself** is one JSON document: players, teams and every match down to each ball. It is saved in pieces in `state_chunks` (section 2).
- **The other tables** handle sign-in, notifications and device counts.
- **Ratings, impact, awards and win chances are never stored.** The app works them out from the match data each time it needs them (section 3).

```
club_meta ──points to──▶ state_chunks ──joined──▶ club data (JSON)
                                                   ├─ players[]
                                                   ├─ teams[]
                                                   └─ matches[]
                                                       └─ innings[] (up to 2)
                                                           ├─ events[]  one per ball
                                                           │    └─ delivery ── fielding, captainCredit
                                                           ├─ retirements[]
                                                           ├─ keeperChanges[]
                                                           └─ bowlerChanges[]
access_keys ─┐
google_members ── google_sessions      sign-in
             └─ device_visits          device counts per key or member
push_subscriptions                     live-score notifications
```

## 1. Database tables

### club_meta

A single row that says which saved copy of the club data is current.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | integer | Always 1. |
| `revision` | integer | Goes up by one with every save. A save must name the revision it started from, or it's refused with "Another device saved first". |
| `generation` | text | ID of the current copy in `state_chunks`. |
| `previous_generation` | text | ID of the copy before it. It's kept so a device reading during a save still gets a complete copy. |

### state_chunks

The club data JSON, cut into pieces of 35,000 characters. A save writes a whole new copy, switches `club_meta` to it and deletes copies older than the previous one, all in one step.

| Column | Type | Meaning |
| --- | --- | --- |
| `generation` | text | Which copy this piece belongs to. |
| `position` | integer | Order of the piece within the copy (0, 1, 2 …). |
| `data` | text | The piece of JSON. |

The whole document can be at most 4 MB.

### access_keys

Keys for signing in without Google. Only a hash of each key is kept: the key itself is shown once, when it's created.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | text | Random ID. |
| `label` | text | Name shown in the app, for example "Club mates (view only)". Up to 80 characters. |
| `role` | text | `admin`, `scorer` or `player` (view only). |
| `hash` | text | SHA-256 of the key. |
| `created_at` | real | When it was made (Unix seconds). |
| `revoked` | integer | 1 once revoked. A revoked key stops working at once. |

The owner key isn't in this table. Its hash is a server setting, `OWNER_KEY_HASH`.

### google_members

People approved to sign in with Google.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | text | Random ID. |
| `email` | text | Approved Google email, lowercase. |
| `google_sub` | text | Google's ID for the account, filled in at first sign-in. After that, only that account can use the invitation. |
| `role` | text | `owner`, `admin`, `scorer` or `player`. |
| `disabled` | integer | 1 to block sign-in. Disabling also ends their sessions. |
| `created_at` | real | When they were approved (Unix seconds). |

### google_sessions

One row per device signed in with Google.

| Column | Type | Meaning |
| --- | --- | --- |
| `hash` | text | SHA-256 of the session key held by the device. |
| `member_id` | text | The member (`google_members.id`). Deleting the member deletes their sessions. |
| `expires_at` | real | When it ends (Unix seconds). A session ends after 30 days without opening the app; each use pushes this date back. |

### push_subscriptions

Browsers that turned on live-score notifications.

| Column | Type | Meaning |
| --- | --- | --- |
| `endpoint` | text | The browser's push address (from the browser's push service). |
| `p256dh`, `auth` | text | The browser's encryption keys for push messages. |
| `prefs` | text | JSON of which kinds are on: `overs`, `wickets`, `milestones`, `results`. |
| `member` | text | The Google member ID, or the role for key sign-ins. |
| `updated_at` | real | When it was last turned on or changed (Unix seconds). |

### device_visits

Devices counted per key or member, for the Access keys card (added December 2026).

| Column | Type | Meaning |
| --- | --- | --- |
| `source` | text | `owner`, `key:<access key id>` or `member:<Google member id>`. |
| `device` | text | A random code the browser makes for itself (16–64 letters, digits, `-` or `_`). It holds nothing about the device or person. |
| `first_seen` | real | First visit with this sign-in (Unix seconds). |
| `last_seen` | real | Latest visit, written at most once a minute. "On now" means `last_seen` is within the last 2 minutes. |

No IP addresses are kept. Revoking a key, removing a member or deleting a member account deletes their rows.

## 2. Club data (the JSON document)

Times are Unix seconds. IDs are 1–100 letters, digits or `-`. The server checks every rule below on each save and refuses a save that breaks one ([validateState_ in backend/Code.gs](../backend/Code.gs)).

### Top level

| Field | Type | Meaning |
| --- | --- | --- |
| `revision` | number | Same as `club_meta.revision`. |
| `players` | array | Up to 500 [players](#player). |
| `teams` | array | Up to 80 [teams](#team). |
| `matches` | array | Up to 300 [matches](#match). |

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

## 3. Worked out from the match data, not stored

The app replays every completed match in date order each time it needs these numbers. A change to the formulas therefore applies to every past match at once. The formulas are in [docs/RATINGS.md](RATINGS.md) and [backend/Analytics.gs](../backend/Analytics.gs).

### Per player per match (impact)

| Field | Meaning |
| --- | --- |
| `batting`, `bowling`, `fielding`, `captaincy`, `total` | Impact in each part and in all, measured against this match's own par. |
| `battingVsAverage`, `battingOverReplacement`, `bowlingVsAverage`, `bowlingOverReplacement` | The two pieces of batting and bowling impact. |
| `matchScore` | Impact plus award credits. Picks Man of the Match and Fighter of the Match. |
| `ballsFaced`, `ballsBowled`, `fieldingChances`, `catchesHeld`, `drops`, `runsSaved` | Counts behind the impact. |
| `battingStandout`, `bowlingStandout`, `fieldingStandout`, `captaincyStandout` | How far the player stood out in this match, each in units of the match's spread. |
| `battingCredit`, `bowlingCredit` | The standout after the comparison with the player's own average. This is what the ratings add up. |

### Per player (ratings)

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

Also worked out each time: the pre-match win chance (from both squads' average `strength`), the ball-by-ball win chart, awards, and career stats such as runs, wickets, maidens, averages and economy.
