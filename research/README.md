# Research: checking the app's player scoring on professional cricket

The scoring app rates every player's part in a match with one number, **impact**: runs, wickets and fielding, measured against the pitch and the state of the match (`backend/Analytics.gs`, `impacts_`). It picks Man of the Match with **match score**: impact plus nine credits for the visible numbers award voters weigh (runs, sixes, a fifty, wickets, economy, stumpings, death-over wickets, top-order wickets, share of team runs).

This folder runs that same engine, unchanged, on public ball-by-ball data from professional leagues. It checks how often each scoring rule picks the official Player of the Match. It compares the engine against two published methods:

- **Lewis (2005)**: net contribution with Duckworth-Lewis resources, the standard baseline.
- **CAMP** (Ayub et al., 2024): a recent context-aware metric.

The folder holds code only. `get-data.sh` downloads the data into `research/data/`, which git ignores. No club data is used.

## Reproduce

Needs Node 22+, `curl`, `unzip` and about 1 GB of disk space.

```sh
sh research/get-data.sh               # Cricsheet leagues + ODIs, and CAMP's list of match IDs
node research/prepare.mjs             # engine over every league, season by season (a few seconds)
node research/player-of-match.mjs     # T20: fit on IPL 2018–2026, test on everything else
node research/camp-odi.mjs            # ODI: CAMP's match set
```

## What is tested, and what is held out

- **Training set: IPL 2018–2026** (585 matches). Every choice in the app that was fitted to awards used only these seasons: the impact model's replacement level and the match-score credits.
- **Test sets:** IPL 2008–2017 and ten other leagues. Nothing was tuned on them. The app's impact and match score run on them exactly as deployed.
- **Candidates:** players who batted, bowled or had a fielding chance.
  - *Winning side* is the main measure, as in CAMP: the award almost always goes to the winning team.
  - *All 22* ranks both teams.
  - A hit means the rule's top pick, or its top 2 or top 3, includes the official award.
- **Lewis (DL):**
  - Duckworth-Lewis resources are fitted to each league's own first innings, all its seasons pooled. The professional DLS table isn't public.
  - Z, the expected total with full resources, is that season's average first-innings total for the first innings, and the target for the second.
  - This is the most generous setup available to Lewis.
- **Lewis + credits:** the same nine credits the match score uses, fitted on top of Lewis by conditional logit on the training set. The ridge strength is chosen by leaving each training season out in turn. It shows whether the match score wins only because of its credits.
- **Matches:** completed men's matches with a winner, no Duckworth-Lewis-Stern result and a named Player of the Match. For Super Smash and T20 Blast, Cricsheet lacks the award for most matches, so only 45 and 946 matches qualify.

## Results: T20

Share of matches where the rule's top pick is the official Player of the Match:

| League | Matches | Lewis (DL) | Lewis + credits | BCC impact | BCC match score |
| --- | --- | --- | --- | --- | --- |
| IPL 2008–2017 | 610 | 55.1% | 69.2% | 69.3% | 71.6% |
| Big Bash League | 615 | 55.4% | 67.3% | 66.2% | 70.7% |
| Pakistan Super League | 344 | 55.2% | 68.3% | 70.1% | 71.8% |
| Caribbean Premier League | 406 | 55.2% | 69.7% | 73.4% | 74.1% |
| SA20 | 117 | 51.3% | 64.1% | 66.7% | 70.1% |
| Bangladesh Premier League | 462 | 58.2% | 69.5% | 72.7% | 72.1% |
| Lanka Premier League | 133 | 47.4% | 66.2% | 75.2% | 69.9% |
| International League T20 | 156 | 53.8% | 69.2% | 65.4% | 71.8% |
| Major League Cricket | 105 | 55.2% | 66.7% | 65.7% | 67.6% |
| Super Smash | 45 | 42.2% | 64.4% | 66.7% | 73.3% |
| T20 Blast | 946 | 52.3% | 68.8% | 69.9% | 68.9% |
| **All test sets** | **3,939** | **54.3%** | **68.4%** | **69.7%** | **71.0%** |

Across all test sets, the official award is in the rule's top 3 this often: Lewis 84.9%, Lewis + credits 93.8%, impact 94.2%, match score 94.7%.

Ranking all 22 players, the top pick matches the award this often: Lewis 46.6%, Lewis + credits 56.1%, impact 61.3%, match score 60.7%.

On the training seasons (IPL 2018–2026), with each season held out in turn:

- Lewis + credits: 69.9%.
- Impact + credits: 73.5%.
- The app's match score, whose credits were fitted on these seasons: 75.0%.

**Paired tests (McNemar, exact) on the winning side's top pick, all test sets pooled.** Each line counts the matches only one of the two rules got right.

| Comparison | Only the first right | Only the second right | p | 95% interval for the gap |
| --- | --- | --- | --- | --- |
| Match score v Lewis + credits | 308 | 208 | 1e-5 | +1.0 to +4.0 points |
| Impact v Lewis | 1,005 | 399 | 2e-60 | |
| Match score v impact | 275 | 224 | 0.025 | |

What this shows:

- **Impact on its own beats Lewis in every league.** It reaches about the level of Lewis with fitted award credits.
- **The match score's credits mostly carry over to other leagues.** In the Lanka Premier League, the T20 Blast and the Bangladesh Premier League, impact alone did as well or better. The credits reflect IPL voters.

## Results: ODI (CAMP's match set)

- **Matches:** CAMP's 2,550 match IDs, of which 1,848 are on Cricsheet. CAMP's filters leave 928, against the 961 in their paper:
  - January 2001 to October 2019;
  - the ten full members minus Bangladesh and Zimbabwe;
  - complete 50-over games with a winner;
  - both innings totals within two standard deviations of the mean.
- **The app's model is tuned on T20 only and runs here unchanged.**
- **Resource fit:** the resources fitted to these matches come close to the published Duckworth-Lewis Standard Edition table. For 20 overs left with no wickets down, the fit gives 0.566 against the table's 0.589.

| Rule | Winning side top 1 / 2 / 3 | All 22 top 1 / 2 / 3 |
| --- | --- | --- |
| CAMP, as published (weights tuned on the same awards) | 66.3 / 83.1 / 90.2 | 47.6 / 71.3 / 82.1 |
| Lewis, as published by CAMP | 60.8 / 81.5 / 89.9 | 47.9 / 67.6 / 80.4 |
| Lewis (DL), Z = 235 as in Lewis 2005 | 58.2 / 78.4 / 87.7 | 48.3 / 71.0 / 84.3 |
| Lewis, bowling × 0.2 (CAMP's weights) | 61.0 / 75.3 / 84.8 | 49.0 / 68.6 / 76.9 |
| BCC impact | 64.7 / 85.9 / 91.4 | 57.1 / 79.5 / 89.7 |
| BCC match score | 71.2 / 89.9 / 93.6 | 63.4 / 85.5 / 93.5 |

**Paired tests (McNemar):**

- Match score v Lewis (Z = 235): 195 v 74 matches, p 1e-13.
- Match score v Lewis with CAMP's weights: 199 v 104, p 5e-8.

**Against CAMP's published 66.3%:** z 2.31, p ≈ 0.02. This is approximate:

- the two match sets overlap heavily rather than being independent;
- CAMP's weights were tuned on these same awards, while the app's model saw none of these matches.

## Caveats

- **Player of the Match is a human judgement, not ground truth.** Agreement with it measures how well a rule reads a match the way experts do, not whether the rule is "right".
- **The Duckworth-Lewis resources are fitted, not the official table.** The professional DLS table isn't public. On ODIs the fit is close to the published Standard Edition values.
- **Two leagues are partial.** For Super Smash and T20 Blast only the matches that have an award on Cricsheet are included.

## Files

- `get-data.sh`: downloads the data.
- `prepare.mjs`: runs the engine over each league and saves the per-match rows.
- `player-of-match.mjs`: the T20 evaluation.
- `camp-odi.mjs`: the ODI comparison.
- `lib/cricsheet.mjs`: converts Cricsheet JSON into the app's match format.
- `lib/dl.mjs`: Duckworth-Lewis resource fitting and Lewis net contribution.
- `lib/features.mjs`: impact, match score, Lewis and the nine credits for each player in a match.
- `lib/stats.mjs`: top-k agreement, conditional-logit fit, McNemar and bootstrap.

## Data and references

- **Ball-by-ball data and awards:** [Cricsheet](https://cricsheet.org), under the [Open Data Commons Attribution License](https://opendatacommons.org/licenses/by/1-0/).
- **CAMP's ODI match IDs:** read from the file listing of [github.com/sohaibayub/CAMP](https://github.com/sohaibayub/CAMP).
- **Lewis, A. J. (2005).** Towards fairer measures of player performance in one-day cricket. *Journal of the Operational Research Society* 56, 804–815.
- **Duckworth, F. C. and Lewis, A. J. (1998).** A fair method for resetting the target in interrupted one-day cricket matches. *Journal of the Operational Research Society* 49, 220–227.
- **Ayub, M. S. et al. (2024).** CAMP: A Context-Aware Cricket Players Performance Metric. *Journal of the Operational Research Society*. arXiv:2307.13700.
