# BCC Impact and ratings — version 3

This is an explainable small-club model inspired by Elo’s expected-versus-actual update, not an official CricHeroes, ICC or chess Elo rating. The [FIDE rating regulations](https://handbook.fide.com/chapter/B022024) informed the expected-score/update concept. The cricket impact weights below are BCC design choices; they need calibration against real club matches before treating fine differences as significant.

## Initial values and replay

Every player starts with batting, bowling and fielding ratings of 50 out of 100. Matches count only once completed. Recompute the season in ascending match date and ID, using pre-match ratings for opposition difficulty. Undoing/correcting a result recomputes affected history, rather than applying a second incremental update. An unused skill does not change. A match can influence confidence without proving long-term ability.

## Batting and pitch context (version 3, December 2026)

Baselines come from the match's own conditions. A club-cricket format par of 1.15 runs per ball (up to ten overs), 1.0 (up to twenty) or 0.85 (longer) is blended in with the weight of 24 balls, so it only matters in very short games:

```
blend(sum, n, prior) = (sum + 24 * prior) / (n + 24)
par         = blend(bat runs, faced balls, formatPar)              # this match's own strike rate: the pitch sets par
resource    = (0.35 + 0.65 * ballsRemaining / totalBalls) * (1 - min(0.3, wicketsDown * 0.03))
v           = wicketValue * resource                               # wicketValue: 6, 8 or 12 by format
outCost     = v * max(0.3, 1 - runsAlreadyMade / 30)
survival    = (sum of outCost over every dismissal in this match) / faced balls in this match
```

A faced ball contributes bat runs minus `par`, plus `survival`: the average cost of getting out per ball in this match, earned for every ball faced. A dismissal costs `outCost`, so getting out late in the innings, or after making runs, costs less than an early duck (out for 30+ costs 30% of the wicket). A non-striker who is run out bears that cost, not the striker. Retired hurt has no penalty; retired out is costed like a dismissal. Wides consume no batter exposure.

Par has no cap: the pitch sets the standard. On a pitch where both sides make 160 in 20 overs, par is a strike rate of about 125, so 20 off 21 is a below-par innings there, while the same score on a 100-a-side pitch is a good one. Batting and bowling are judged by the same match, so neither skill gains just from the pitch.

## Bowling, wickets and pressure

On each legal ball, credit `concedePar` minus runs charged to the bowler. `concedePar = blend(bat runs + wides + no balls, legal balls, formatPar + 0.1)`: this match's actual conceding rate, uncapped, so an economical spell is judged against what everyone else in the game conceded. Illegal deliveries have no par credit, so wides/no balls cost impact. Byes/leg byes and additional no-ball byes are excluded from runs charged to the bowler. Dot-ball pressure is `0.18 * (1 + wicketsSoFar / 10) * (isDot − dotRate)` on every legal ball, where `dotRate` is the share of this match's legal balls that were dots. It rewards building more pressure than usual, and nets to zero for a bowler with an ordinary dot rate.

A wicket is worth the same `v` the batter loses. A dropped catch still pays the bowler 35% of `v` (half his share of a caught wicket) for creating the chance; it counts in the match's wicket expectation, so bowling stays balanced. Bowled/LBW/hit wicket give the bowler all of it; caught and stumped give the bowler 70% and the fielder 30%; run outs give the bowler nothing and the fielder 85%.

**Wickets are paid against expectation.** Every legal ball costs the bowler `wicketCharge = (sum of bowler wicket credit in this match) / legal balls in this match`. A wicket still pays its full share, so a bowler with ordinary luck nets about zero and a bowler who takes more wickets than expected gains. Before December 2026 wickets came with no charge, so bowling impact inflated for anyone who bowled: across the first nine club matches bowling netted +93 per match, against +22 for batting.

Per-delivery batting difficulty is `0.75 + 0.5 * opposingBowlingRating / 100`; bowling difficulty uses the opposing batter’s rating. Each side’s contribution is multiplied by its difficulty factor.

## Pre-match chance and the win % chart (December 2026)

Before a match, each side's chance of winning comes from its XI's average career rating:

```
chanceA = 1 / (1 + 10 ** ((strengthB - strengthA) / 20))     # capped at 10–90%
```

A whole XI's average sits much closer to 50 than individual careers do, so the scale is sharp: a 2-point gap in average career rating is about 56–44, 4 points about 61–39, 8 points about 72–28. The scale is tuned together with the career K below: if careers move further, it must widen. Across the first nine matches the favourite won 6 of 8 (the first match was even), and these chances predicted results better than calling every match 50–50.

The match's win % chart starts from the pre-match chance. Team strength then fades as the match goes on: full weight at the first ball, half at the start of the chase, none at the end, so the score takes over. The captain's result credit uses the same pre-match chance.

## Game-situation leverage (December 2026)

Every ball's batting, bowling, fielding and captaincy impact is multiplied by a leverage that says how much one run could still change the result at that moment. It comes from a simple win-probability model:

- Remaining runs are treated as roughly normal. The mean is this match's scoring rate (runs per legal ball, extras included) times the balls left, scaled down when few wickets are left. The spread is 1.9 × √(balls left) + 1, wide because club cricket swings a lot.
- In the first innings the batting side plays against an average total for these conditions. In a chase it plays against the actual target.
- Leverage is the change in win probability per run at that state, divided by the same figure at the start of the match. It is capped between 0.1 and 3.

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

**The fielding rating judges each chance against its expected outcome (December 2026).** Most catches are held, so holding one is close to par, and dropping one is a real loss. For the rating only:

- a catch or stumping counts as `(1 − catchRate) × 70% of the wicket value`;
- a brilliant catch is a chance usually dropped (held about 35% of the time), so it counts as `65% × 70% of the wicket value + 2`, about four times a normal catch;
- a run out counts as `(1 − catchRate) × 85% of the wicket value`;
- a drop counts as `−catchRate × 70% of the wicket value`;
- stops and misfields count as their runs saved or lost.

`catchRate` is the club's record so far, starting from 80% held and updated with every catch held and dropped. It is capped at 85%, because imported CricHeroes matches record catches but never drops. Before this change every catch raised the fielding rating, so the rating could only go up. In the first nine club matches nobody's fielding was ever below 50.

Runs saved/cost are estimates and never change the scoreboard. Do not add runs cost that were not actually conceded. A brilliant label is a scorer judgement, not an automatic fact. Unrecorded fielding means unknown; the model cannot penalize an event no one entered.

Every catch, held or dropped, automatically credits the fielding side's captain with 10% of the wicket value `v`, for having a fielder there. When the scorer also marks "Field placement worked" on a catch, that doubles to 20% of `v`. On a run out, which earns the captain nothing automatically, the mark gives 30% of the fielding value, clamped to -2…+2. (Until December 2026 a marked ordinary catch earned 9% of `v`, less than the automatic 10%, so the mark had no effect.) The side-average ball that bowling changes are judged against leaves out the bonus for a dropped chance, so a drop never costs the captain. Bowling changes are worked out from the ball-by-ball record, so every match gets them, imported ones included: from the 3rd over on, a bowler who did not bowl the over before last starts a new spell. For the first two overs of that spell, the captain gets 20% of how much better (or worse) each ball went than the side's average ball in that innings (wickets, dots and runs all count), clamped to -1.2…+1.8 per ball. A captain only has the bowlers he has: with a weak attack the side's average is low too, so he is judged on how he used his bowlers, not on how good they are. A change that does better than the rest of the attack credits the captain; one that does worse costs them. Captaincy needs a captain recorded for the match. Negative outcomes produce negative credit. Every captain credit is weighed by the opponent like bowling: multiplied by `0.75 + 0.5 * strikerBattingRating / 100`, so the same decision counts more against a strong batter. The result counts for captains too, weighed by the opponent: `chance` is the Elo expectation from both XIs' average career ratings before the match. A win earns `5 × (1 − chance)` (about +2.5 against an even side, more as the underdog); a loss costs only `2 × chance` (about −1 against an even side, next to nothing as the underdog); a tie counts nothing. Captaincy uses game-situation leverage capped at 1.5× instead of 3×, so a close loss doesn't turn one costly over into a heavy penalty for a captain who kept the game tight. Captaincy counts towards MVP, and (December 2026) it has its own **captaincy rating** and real weight in the career rating. The captaincy rating starts at 50 and moves only in matches the player captained, judged against the opponent with the same Elo-style update: half the opposing captain's captaincy rating, half his side's strength (the average career rating of their XI) (scale 8, exposure 24). In the career rating, captaining a match counts as 24 balls of evidence, the same as bowling a full 4-over spell (before, it counted at most 6). A captain who neither bats nor bowls still sees their career rating move with how the captaincy went. Captaincy does not change the batting, bowling or fielding ratings. It also does not prove causal attribution: the scorer must record the decision evidence.

MVP is the sum of batting + bowling + fielding + captaincy impact. It is possible for the best player to be on the losing side and for all contributions to be modest. Zero evidence is not strong performance. The one-line explanation is deterministic from recorded facts, not invented prose or a paid AI API.

## Elo-inspired rating movement

For each active skill, use average opposition rating weighted by that player’s recorded exposure:

```
expected = 1 / (1 + 10 ** ((opponent - own) / 40))
actual = 1 / (1 + exp(-skillImpact / scale))
confidence = exposure / (exposure + 18)
newRating = clamp(own + 14 * confidence * (actual - expected), 0, 100)
```

`scale` is 8 for batting/bowling and 7 for fielding. Batting exposure is 1.8 × balls faced (a batter faces far fewer balls than a bowler delivers in a club game, so without this weighting batting ratings moved at two-thirds the speed of bowling ratings); bowling exposure includes illegal deliveries because they are evidence; fielding exposure is six times the number of recorded chances. This is intentionally not zero-sum: batting, bowling and fielding opportunities differ, as do wicket and captaincy attribution. However, each skill's impact is measured against what was expected in that match (par runs, expected wickets, expected dots, expected catches), so no skill inflates just from being used.

## Verification and tuning

Version 3 is implemented in backend/Analytics.gs (used by the web app and the Worker). The unmaintained iPhone app still has version 1. Tests cover positive fielding saves, dropped-catch deductions, captaincy separation, completed-only updates, unchanged unused skills, bounded ratings, stable replay, and that an ordinary bowler and an ordinary catch net to about zero.

Version 3 was calibrated on the club's first nine matches (27 Sep – 29 Nov 2026), compared with version 2:

| Measure | Version 2 | Version 3 |
| --- | --- | --- |
| Net impact per match: batting · bowling · fielding | +21 · −3 · +39 | +4 · −6 · +23 |
| Winning side has the higher total impact | 8 of 9 | 9 of 9 |
| Average rating move per match: batting · bowling · fielding | 0.72 · 1.21 · 0.33 | 1.10 · 1.17 · 0.23 |
| Double figures at SR 90–110 rated positive | 12 of 13 | 7 of 13 (par follows the pitch: most club pitches play at SR 120–130) |
| Innings under SR 80 (8+ balls) rated positive | 3 of 43 | 10 of 43 (mostly not-outs and the low-scoring 11 Oct match (102 & 103)) |

Before changing weights, save representative matches, compare the proposed MVP ranking with knowledgeable scorer assessments, and inspect which component caused disagreement. Record a new model version when formulas change. Each version recalculates history using the current formula; historical model-version snapshots are not retained.

## Career rating and recent form

Career and recent form also begin at 50. Each completed match's total impact (including captaincy) is already adjusted for the opposition and conditions, so career is its average over every match the player has played, each match counting equally, shrunk toward 50 by three imaginary average matches:

```
career = clamp(50 + 1.5 * (sum of match impacts) / (matches played + 3), 0, 100)
```

On the first nine matches this spreads careers about 44–68 and moves a career about 2.3 points a match on average. Moves shrink as a player's record grows, so one big or poor game can't dominate, and a player with one or two great matches stays below an established player with a strong average. The Players page's "Average impact" sort shows the unshrunk average.

Until December 2026 career was an Elo-style rating (K × confidence × (performance − expected)). That leaned on the last few matches: one big game could move a player about 7 points.

Recent form is the separate, recency-weighted measure. Evidence is 1.8 × balls faced + deliveries bowled + six times recorded fielding chances + 24 for captaining the match. With no evidence, form is unchanged.

```
confidence = evidence / (evidence + 24)
performance = 1 / (1 + exp(-totalMVPImpact / 12))
alpha = 0.30 * confidence
form = previousForm * (1 - alpha) + performance * 100 * alpha
``` MVP awards count completed-match leaders with positive recorded impact. Profiles display career progression and retain per-match before/after values through deterministic history replay. All players in a match use the same pre-match ratings; update order cannot affect the opposition baseline. Version 1.1 adds career/form calculations to the same cricket-impact model.
