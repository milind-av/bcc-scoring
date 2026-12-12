# BCC Impact and ratings — version 5

## What changed in version 5 (December 2026)

- **Every rating starts at 35 and builds up.** Career, batting, bowling, fielding, captaincy and form all start at 35. Ratings are whole numbers from 1 to 99. Regulars who play and perform week after week climb toward 99; nobody gets there from a few big games.
- **A good match never lowers a rating.** Career is now a running total of match standouts, not an average. A match better than the field always raises it and a worse one always lowers it. (With the average, a good match below a player's own average lowered his career: it had already happened twice in the first ten matches.)
- **Beating your own usual level counts extra.** Each innings and spell also earns a part for how it compares with the player's own average so far. A median batter's century earns more than the same century from the club's best batter. The match against the field still decides the direction.
- **Batting, bowling, fielding and captaincy are built the same way.** They replace the old opposition-adjusted skill ratings, which started at 50 and are gone. On IPL data the new batting and bowling ratings rank players for the matches to come much better (Spearman 0.38 and 0.21, against 0.22 and 0.10).
- **Man of the Match uses a match score.** This is impact plus small credits for what award voters weigh. Agreement with the official IPL Player of the Match rose from 71% to about 74% (see "Awards" below).
- **The Players list** can be sorted by impact per match, career, best batters, best bowlers and best captains. Ranked lists leave invitees out unless Squad list → Everyone is chosen.
- **Profiles show each rating's rank and percentile** among the club's regulars and occasionals who have done the same, for example "13th of 41 · 70th percentile". Invitees aren't counted.

## What changed in version 4 (December 2026)

Version 4 came from decoding established MVP systems (CricHeroes MVP 1.0, the IPL MVP points, ESPNcricinfo Smart Stats, the PCA MVP and published T20 research), then checking against 585 IPL matches (2018–2026, Cricsheet data) and the club owner's verdicts on four club matches.

- **Impact is measured against a replacement player, not the average one.** A batter earns 0.3 extra for every run scored: runs on the board count, not balls survived, so a quick 25 off 16 beats a slow 30 off 35. A bowler earns the same for every ball bowled. So an ordinary innings or spell counts as a positive contribution. The batting, bowling and fielding skill ratings still use impact against the average (`…VsAverage`), so they don't drift upwards.
- **Runs are worth more in a low-scoring match.** Run terms are scaled by √(0.95 ÷ this match's scoring rate). Wicket value follows this match's runs per wicket, blended with the format's typical figure (17, 22 or 33 by format): `wicketValue = 0.36 × (match runs + 4 × format runs per wicket) ÷ (match wickets + 4)`.
- **A new batter's wicket costs less than a set batter's.** It costs 30% of a wicket first ball, rising to a full wicket by 12 balls faced, and survival credit uses the same scale.
- **Wickets count for more for the bowler.** A wicket earns the bowler twice what it costs the batter. Each side is still measured against its own expectation, so neither gains overall.
- **The occasion counts.** A wicket keeps 35% of its value however late it falls. A bowler earns +10 for each wicket after his second, and a batter +9 for a fifty (twice that for a hundred). These go into impact and awards only, not into the skill ratings.
- **Each match stands alone.** Impact no longer depends on anyone's rating from earlier games: there is no opposition difficulty factor, and a captain's win or loss counts the same against any side. The skill ratings still account for the opposition.
- **Career is rebuilt** (see "Career rating and recent form" below). It is one number made from each innings and spell judged in its own match, weighted by the player's role, and captaincy is left out.

**Result on the 585 IPL matches:**

| Model | Man of the Match agrees with the official Player of the Match | Official pick in our top 3 |
| --- | --- | --- |
| Version 3 | 57% | 81% |
| CricHeroes MVP 1.0 | 68% | 86% |
| IPL MVP points | 62% | 83% |
| **Version 4** | **71%** | **91%** |

- **No overtraining:** each season was also tested with settings tuned on the other eight, and that still gave 71%.
- **Ceiling:** a statistical model trained directly on the awards reaches about 75%, so the rest is judgement on the day.
- **What made it worse:** a bonus per six, and a fifty bonus scaled by share of the team total.

This is an explainable small-club model, not an official CricHeroes or ICC rating. (Until version 5 the skill ratings used an Elo-style expected-versus-actual update; version 5 replaced them with running totals.) The cricket impact weights below are BCC design choices; they need calibration against real club matches before treating fine differences as significant.

## Initial values and replay

Every player starts with every rating at 35 (career, batting, bowling, fielding, captaincy, form). Matches count only once completed. Recompute the season in ascending match date and ID. Undoing/correcting a result recomputes affected history, rather than applying a second incremental update. An unused skill does not change. A match can influence confidence without proving long-term ability.

## Batting and pitch context (version 3, December 2026)

Baselines come from the match's own conditions. A club-cricket format par of 1.15 runs per ball (up to ten overs), 1.0 (up to twenty) or 0.85 (longer) is blended in with the weight of 24 balls, so it only matters in very short games:

```
blend(sum, n, prior) = (sum + 24 * prior) / (n + 24)
par         = blend(bat runs, faced balls, formatPar)              # this match's own strike rate: the pitch sets par
resource    = (0.35 + 0.65 * ballsRemaining / totalBalls) * (1 - min(0.3, wicketsDown * 0.03))
v           = wicketValue * resource                               # wicketValue: from this match's runs per wicket (version 4)
outCost     = v * (0.3 + 0.7 * min(1, ballsFaced / 12))             # a new batter's wicket costs less (version 4)
survival    = (sum of outCost over every dismissal in this match) / faced balls in this match
```

A faced ball contributes bat runs minus `par`, plus `survival`: the average cost of getting out per ball in this match, earned for every ball faced. A dismissal costs `outCost`: getting out late in the innings costs less, and a new batter's wicket costs less than a set batter's. A non-striker who is run out bears that cost, not the striker. Retired hurt has no penalty; retired out is costed like a dismissal. Wides consume no batter exposure.

Par has no cap: the pitch sets the standard. On a pitch where both sides make 160 in 20 overs, par is a strike rate of about 125, so 20 off 21 is a below-par innings there, while the same score on a 100-a-side pitch is a good one. Batting and bowling are judged by the same match, so neither skill gains just from the pitch.

## Bowling, wickets and pressure

On each legal ball, credit `concedePar` minus runs charged to the bowler. `concedePar = blend(bat runs + wides + no balls, legal balls, formatPar + 0.1)`: this match's actual conceding rate, uncapped, so an economical spell is judged against what everyone else in the game conceded. Illegal deliveries have no par credit, so wides/no balls cost impact. Byes/leg byes and additional no-ball byes are excluded from runs charged to the bowler. Dot-ball pressure is `0.18 * (1 + wicketsSoFar / 10) * (isDot − dotRate)` on every legal ball, where `dotRate` is the share of this match's legal balls that were dots. It rewards building more pressure than usual, and nets to zero for a bowler with an ordinary dot rate.

A wicket is worth the same `v` the batter loses. A dropped catch still pays the bowler 35% of `v` (half his share of a caught wicket) for creating the chance; it counts in the match's wicket expectation, so bowling stays balanced. Bowled/LBW/hit wicket give the bowler all of it; caught and stumped give the bowler 70% and the fielder 30%; run outs give the bowler nothing and the fielder 85%.

**Wickets are paid against expectation.** Every legal ball costs the bowler `wicketCharge = (sum of bowler wicket credit in this match) / legal balls in this match`. A wicket still pays its full share, so a bowler with ordinary luck nets about zero and a bowler who takes more wickets than expected gains. Before December 2026 wickets came with no charge, so bowling impact inflated for anyone who bowled: across the first nine club matches bowling netted +93 per match, against +22 for batting.

Until version 4, each ball's impact was multiplied by an opposition difficulty factor (`0.75 + 0.5 * opposing rating / 100`). Version 4 drops it so each match stands alone; opposition strength now enters only the skill ratings (below).

## Pre-match chance and the win % chart (December 2026)

Before a match, each side's chance of winning comes from its XI's average strength. Strength is the same role-weighted total as career, but over matches + 9 on a fixed scale of 20, so it doesn't stretch as careers build up: `strength = 35 + 20 × careerTotal / (matches + 9)`.

```
chanceA = 1 / (1 + 10 ** ((strengthB - strengthA) / 20))     # capped at 10–90%
```

A whole XI's average sits much closer to the start than individual strengths do, so the scale is sharp: a 2-point gap in average strength is about 56–44, 4 points about 61–39, 8 points about 72–28. Only the gap matters, not where the scale starts. In version 5 every completed match's pre-match chance stayed within 3 points of version 4, with the same favourite. Across the first nine matches the favourite won 6 of 8 (the first match was even), and these chances predicted results better than calling every match 50–50.

The match's win % chart starts from the pre-match chance. Team strength then fades as the match goes on: full weight at the first ball, half at the start of the chase, none at the end, so the score takes over. The captain's result credit uses the same pre-match chance.

## D/L par (December 2026)

In a chase, the live score (in the app and on the public score page) shows the Duckworth–Lewis par after every ball, with how far the chasing side is ahead or behind. The worm draws it as a dashed line, and its readout gives the par at each over. Par is the score that would tie if play stopped there:

```
par = floor(first innings × (1 − R(overs left, wickets lost) / R(match overs, 0)))
```

`R` is the resources-remaining table of the Standard Edition in the ICC playing conditions, going in proportion between whole overs. Measuring against `R(match overs, 0)` makes it right for any length: the table goes up to 30 overs, and matches longer than that show no par. Only dismissals count as wickets lost; retirements don't. It is for information only and never changes a result.

## Game-situation leverage (December 2026)

Every ball's batting, bowling, fielding and captaincy impact is multiplied by a leverage that says how much one run could still change the result at that moment. It comes from a simple win-probability model:

- Remaining runs are treated as roughly normal. The mean is this match's scoring rate (runs per legal ball, extras included) times the balls left, scaled down when few wickets are left. The spread is 1.9 × √(balls left) + 1, wide because club cricket swings a lot.
- In the first innings the batting side plays against an average total for these conditions. In a chase it plays against the actual target.
- Leverage is the change in win probability per run at that state, divided by the same figure at the start of the match. It is capped between 0.5 and 2.

A tight finish can count up to 2×. Once a result is settled (for example a chase needing 4 off 30 with 6 wickets left), each ball counts 0.5×: less, but a good spell or innings in a decided game is still a good one. (Until December 2026 the range was 0.1×–3×. On the first nine matches that made 34 off 25 in a tight chase worth nearly three times 48 off 39 in the first innings, and gave Bowler of the Match in a 104-run win to a single wicket-maiden over ahead of 3 for 6 taken after the game was decided.) Impact remains a contribution score, not a calibrated win-probability model. It does not claim to measure unrecorded pitch conditions, shot quality or actual field coordinates.

## Fielding and captaincy

Fielding credit is runs saved minus runs cost, plus:

| Recorded action | Base adjustment |
| --- | --- |
| Catch / stumping | +30% of `v` |
| Brilliant catch | +50% of `v`, +2 |
| Run out | +85% of `v` |
| Good stop | +0.2 |
| Brilliant fielding | +0.6 |
| Dropped catch | -40% of `v` (the bowler still gets 35% of `v` for making the chance, and the captain 10%) |
| Misfield | Runs cost only |

Apply game-situation leverage. These credits make up a player's fielding impact, which counts towards MVP and the overall rating.

**The fielding rating counts only what was recorded (December 2026).** Each match's fielding impact goes into the rating as it is, in units of that match's spread (below). A fielder with nothing recorded gets 0 and their fielding rating stays where it was. A catch, stumping, run out or stop raises it, and a drop or misfield lowers it. Until then, each match's average fielding impact was subtracted first. In a match where others took catches, everyone with nothing recorded came out below average and their fielding rating fell, and even a recorded stop could count as negative. Before that, the rating judged each chance against the club's catch rate; that rule is gone.

Runs saved/cost are estimates and never change the scoreboard. Do not add runs cost that were not actually conceded. A brilliant label is a scorer judgement, not an automatic fact. Unrecorded fielding means unknown; the model cannot penalize an event no one entered.

Every catch, held or dropped, automatically credits the fielding side's captain with 10% of the wicket value `v`, for having a fielder there. When the scorer also marks "Field placement worked" on a catch, that doubles to 20% of `v`. On a run out, which earns the captain nothing automatically, the mark gives 30% of the fielding value, clamped to -2…+2. (Until December 2026 a marked ordinary catch earned 9% of `v`, less than the automatic 10%, so the mark had no effect.) The side-average ball that bowling changes are judged against leaves out the bonus for a dropped chance, so a drop never costs the captain. Bowling changes are worked out from the ball-by-ball record, so every match gets them, imported ones included: from the 3rd over on, a bowler who did not bowl the over before last starts a new spell. For the first two overs of that spell, the captain gets 20% of how much better (or worse) each ball went than the side's average ball in that innings (wickets, dots and runs all count), clamped to -1.2…+1.8 per ball. A captain only has the bowlers he has: with a weak attack the side's average is low too, so he is judged on how he used his bowlers, not on how good they are. A change that does better than the rest of the attack credits the captain; one that does worse costs them. Captaincy needs a captain recorded for the match. Negative outcomes produce negative credit. The result counts for captains too: a win earns +2.5, a loss costs −1, and a tie counts nothing. (Until version 4 captain credit was weighed by the opponent's ratings; now each match stands alone.) Captaincy uses game-situation leverage capped at 1.5× instead of 3×, so a close loss doesn't turn one costly over into a heavy penalty for a captain who kept the game tight. Captaincy counts towards MVP, and it has its own **captaincy rating** (see "Ratings" below). Since version 4 it is not part of the career rating. The captaincy rating starts at 35 and moves only in matches the player captained. The captain's impact already weighs the result against the pre-match chance, so beating a stronger side earns more. Captaincy does not change the batting, bowling or fielding ratings. It also does not prove causal attribution: the scorer must record the decision evidence.

MVP is the sum of batting + bowling + fielding + captaincy impact. It is possible for the best player to be on the losing side and for all contributions to be modest. Zero evidence is not strong performance. The one-line explanation is deterministic from recorded facts, not invented prose or a paid AI API.

## Awards: the match score

Man of the Match and Fighter of the Match go by a **match score**: total impact plus small credits for what award voters weigh, fitted to the official Player of the Match in 585 IPL matches:

| Credit | Per |
| --- | --- |
| +9.5 | 10 runs |
| +3.24 | six |
| +5.14 | fifty |
| +14.74 | wicket |
| +6.77 | economy (runs saved against the match rate, per 10 overs bowled) |
| +6.23 | stumping |
| −4.91 | death-overs wicket (last quarter of the innings) |
| +2.94 | top-order wicket (batters 1–4) |
| −7.21 | share of the team's runs (×10) |

- Tested season by season with weights fitted on the other eight, Man of the Match agreed with the official pick 73.7–74.4% of the time, against 71.1% on impact alone. A statistical model trained directly on the awards reaches about 75%.
- 35 more features were screened (boundaries, dots, catches, chase, margins and others). None added more than half a point, which is noise, so none were kept.
- Batter, Bowler of the Match and the ratings still use impact alone.

## Verification and tuning

Version 5 is implemented in backend/Analytics.gs (used by the web app and the Worker). The unmaintained iPhone app still has version 1. Tests cover positive fielding saves, dropped-catch deductions, captaincy separation, completed-only updates, unchanged unused skills, bounded ratings, stable replay, that an ordinary bowler and an ordinary catch net to about zero, and that no rating moves against the match. The engine fuzzer checks the same on random matches.

Version 3 was calibrated on the club's first nine matches (27 Sep – 29 Nov 2026), compared with version 2:

| Measure | Version 2 | Version 3 |
| --- | --- | --- |
| Net impact per match: batting · bowling · fielding | +21 · −3 · +39 | +4 · −6 · +23 |
| Winning side has the higher total impact | 8 of 9 | 9 of 9 |
| Average rating move per match: batting · bowling · fielding | 0.72 · 1.21 · 0.33 | 1.10 · 1.17 · 0.23 |
| Double figures at SR 90–110 rated positive | 12 of 13 | 7 of 13 (par follows the pitch: most club pitches play at SR 120–130) |
| Innings under SR 80 (8+ balls) rated positive | 3 of 43 | 10 of 43 (mostly not-outs and the low-scoring 11 Oct match (102 & 103)) |

Before changing weights, save representative matches, compare the proposed MVP ranking with knowledgeable scorer assessments, and inspect which component caused disagreement. Record a new model version when formulas change. Each version recalculates history using the current formula; historical model-version snapshots are not retained.

## Ratings: career, batting, bowling, fielding, captaincy and form

Every rating starts at 35 and builds up over many matches. Each one is a running total of match standouts, turned into a whole number from 1 to 99:

```
rating = 35 + 64 × tanh(total / scale)        when total ≥ 0   (toward 99)
rating = 35 + 34 × tanh(2 × total / scale)    when total < 0   (toward 1)
```

Because it is a running total, a rating moves the way the match went: a match better than the field always raises it, and a worse one always lowers it.

**1. Each innings and spell gets a standout score in its own match.**
- An innings is compared with the batting impact of everyone in that match, and a spell with everyone's bowling impact. Someone who didn't bat or bowl counts as 0 in that comparison.
- The result is in units of that match's spread, so a standout spell counts the same as a standout innings, in a 100-a-side game or a 200-a-side one.
- Overs are never pooled across matches. One expensive spell is one data point.
- A below-average innings or spell is shrunk by how short it was: `balls ÷ (balls + 24)`. A bad over counts a fifth, a full 4-over spell about half.
- A good one is soft-capped at 2: `2 × tanh(z / 2)`. A blinder counts about as much as two very good games, so the top is reached by stacking good matches.
- A player gets nothing, good or bad, for a discipline they didn't do in that match.
- Fielding counts as it is, in units of the spread of everyone's whole-match impact: nothing recorded is 0, with no average subtracted. Fielding impacts are small and bunched, so against their own spread one catch would count like a standout innings.
- A captain's standout is his captaincy impact in units of the same whole-match spread, soft-capped the same way.

**2. Each innings and spell also counts against the player's own average.**

```
credit = standout + 0.5 × |standout| × tanh(standout − own average standout)
own average = (sum of the player's standouts in that discipline) / (innings or spells so far + 3)
```

- Beating your own usual level earns extra; falling short of it earns less.
- A credit is always between half and one and a half times the standout, with the same sign. So the match against the field always decides the direction.
- On IPL data, a weight of 0.5 predicted later impact best (Spearman 0.296 against 0.285 without it; 0.25 and 0.75 both did a little worse).

**3. Everyone is an all-rounder, to the degree their record shows.**

```
battingUnits  += ballsFaced  / (average balls faced by those who batted in that match)
bowlingUnits  += ballsBowled / (average balls bowled by those who bowled in that match)
bowlingShare   = (bowlingUnits + 1) / (battingUnits + bowlingUnits + 2)     # starts at 50/50
bowlingWeight  = clamp((bowlingShare - 0.1) / 0.4, 0, 1)
battingWeight  = clamp((0.9 - bowlingShare) / 0.4, 0, 1)
```

- The share is updated every match, so it follows a player whose role changes.
- A player's main discipline counts in full. The other counts in proportion: nothing at a 10% share, in full at 50%.
- A genuine all-rounder gets full credit for both. A specialist batter or bowler loses nothing for the discipline they don't do.
- Profiles show the role: Batter (under 10%), Batting all-rounder, All-rounder (45–55%), Bowling all-rounder, or Bowler (over 90%).

**4. The totals.**

| Rating | Total | Scale |
| --- | --- | --- |
| Career | Σ (battingWeight × batting credit + bowlingWeight × bowling credit + fielding standout) | 25 |
| Batting | Σ batting credits | 12 |
| Bowling | Σ bowling credits | 12 |
| Fielding | Σ fielding standouts | 2 |
| Captaincy | Σ captain's standouts, in matches captained | 2 |

- Career's role weights are those of the match being added, and that match's part stays as it was added. A role that changes later re-weighs only later matches, so a past match never changes.
- The profile shows career's parts in whole numbers that add up: "Career 76 = 35 start + 11 batting + 29 bowling + 1 fielding".
- Captaincy is left out of career; it has its own rating.
- Batting and bowling share a scale, so a batting 60 and a bowling 60 mean the same. Club cricketers split their games between bat and ball, so these grow about half as fast as career. Fielding and captaincy standouts are much smaller, so their scales are too. Captaincy's scale is wide enough that one match as captain can't swing it far.

**How it was checked.** On 585 IPL matches, ratings built from the first 55% of each season were compared with the rest of the season (Spearman):

| Predicting the rest of the season | Version 3 | Version 4 (average) | Version 5 (running total) |
| --- | --- | --- | --- |
| Career → impact per match | 0.12 | 0.28 | **0.30** |
| Career → top-3 finishes | 0.07 | 0.19 | **0.21** |
| Batting → batting impact per innings | 0.22 (skill rating) | — | **0.38** |
| Bowling → bowling impact per spell | 0.10 (skill rating) | — | **0.21** |

On the club's first ten matches:
- Career spreads regulars from 29 to 76.
- A career moves about 1.9 points a match (at most 12.7).
- None of the 116 better-than-the-field matches lowered a career.

**Recent form** follows the last few matches on the same scale: 35 is an ordinary match. Evidence is 1.8 × balls faced + deliveries bowled + six times recorded fielding chances + 24 for captaining the match. With no evidence, form is unchanged.

```
alpha = 0.30 * evidence / (evidence + 24)
form = previousForm * (1 - alpha) + matchLevel * alpha
matchLevel = 35 + 64 × tanh(matchStandout / 2), or 35 + 34 × tanh(matchStandout) below 0   # batting + bowling + fielding standouts
```

MVP awards count completed-match leaders with positive recorded impact. Profiles display career progression and keep per-match before/after values through deterministic history replay. All players in a match use the same pre-match ratings, so update order cannot affect the result.
