# V7.1.0 forward-only play safety update — January 2027

## Scope
This update affects newly simulated games and new official submissions only. Historical game results, box scores, replay archives, standings, injuries already recorded, and player statistics are not rewritten. The injury probability/duration model, rating weights, goal probability formulas, morale/chemistry, owner lineup settings, and roster rules are unchanged.

- Injured puck carriers are released before rebuilding on-ice units. Injured skaters cannot be reinserted by the carrier exception, selected for a play, or newly credited with an assist. Injured goalies are replaced by their healthy backup. Invalid participation stops new simulations.
- Loose puck recovery is tested continuously against actual on-ice player positions, not only at the end of an estimated chase. Reach through a goal cage is not allowed. Pursuers can be reassigned. A goalie may cover a nearby legal loose puck; if no recovery is possible, a real faceoff is scheduled rather than draining the period clock. A pursuit is bounded to 12 seconds.
- Rejected checks and unavailable passing lanes resolve as real retained-possession outcomes using the already-simulated positions. The neutral-zone branch that attempted to assign a check to the puck carrier's own team is now an uncontested carry outcome. No artificial shots, passes, hits, or goals are credited.
- Possession action intervals use a 1.08 timing multiplier to offset the additional real play restored by continuous puck recovery. This is a cadence adjustment, not a change to chance weights or finishing probabilities.
- New regulation periods reconcile to exactly 1,200 seconds of simulated movement. Non-scoring overtime reconciles to 300 seconds. The simulation and server reject timelines with event gaps exceeding 20 seconds or post-injury participation. Existing archive reads bypass the new submission validation.
- Browser simulator asset query is changed so refreshed game-center tabs pick up the new engine. The release identifies itself as V7.1.0 in the UI, engine summary, and new official replay/export metadata. Engine and application asset URLs are versioned; the new UI refuses to generate a game with mismatched engine metadata. Older replay metadata remains unchanged. Exact odds caches use an engine-source hash and will need the normal refresh for the changed engine (no bulk refresh is triggered by this patch).

## Paired-seed local calibration
24 games, six matchups from bundled 2026–27 AVHL ratings with projected lines (not live owner assignments), four seeds per matchup. Identical seeds and roster inputs were used for each version. Goals refer to scoreboard goals, including shootout credit.

| Per game | Previous engine | Corrected, original cadence | Corrected, 1.08 cadence |
| --- | ---: | ---: | ---: |
| Goals | 6.38 | 6.71 | 6.38 |
| Shots | 55.42 | 59.17 | 56.88 |
| Attempts | 90.71 | 97.54 | 93.42 |
| Hits | 28.75 | 29.42 | 29.00 |
| Injuries | 0.29 | 0.25 | 0.29 |
| Faceoffs | 66.96 | 72.88 | 70.75 |
| Worst event gap (s) | 642.71 | 13.92 | 14.86 |
| Total post-injury participant events | 3 | 0 | 0 |

The sample is diagnostic, not proof that long-run scoring is identical. The candidate with a timing adjustment was selected because shot and goal totals remained closer to the previous calibration while honoring the gap target. The engine prevents new unsafe submissions; if a rare invalid simulation occurs, it will report an error instead of saving an incomplete result.

## Regression checks
`npm run test:sim-safety` covers forced injured carrier/backup goalie cases, a physically obstructed puck and alternate pursuers, a mid-chase pickup, two previously problematic seeds (1 and 10), full replay vs headless identity, and rejection of tampered clock and injury histories. The existing goal replay and replay storage round-trip checks are also relevant.

## Wider validation, January 1 follow-up

GitHub Actions run [53234426804](https://github.com/chrisbelcher249/avhl-site/actions/runs/53234426804), for the initial patch commit `c1234eb1`, completed successfully: all simulator regression jobs, eight 40-game distribution shards, the 320-game isolated overtime test, and aggregation. The Vercel preview build reported success. These are not a production deployment.

| GitHub 320 paired full games (per game, excluding shootout scoreboard goal) | Previous | Corrected |
| --- | ---: | ---: |
| Goals | 6.038 | 6.100 |
| Shots | 54.996 | 57.612 |
| Power-play conversion | 16.66% | 16.82% |
| Goalie save percentage | .897 | .900 |
| Games with a shutout | 16.56% | 10.31% |
| Games reaching OT | 15.94% | 19.06% |
| Isolated OT periods decided by goal (separate 320-pair test) | 49.06% | 58.75% |

The goalie-rating/save-percentage correlation in the corrected 320-game run was 0.709. OT goals and shutout frequency did shift; no finishing/shot/injury probability or rating changes are proposed to force these observed samples back to the old distribution. Stalled old-engine games distort that baseline.

An independent local 40-pair audit used all 40 bundled teams, the 2026–27 ratings CSVs and the same projected-line algorithm as the calibration tooling, seed `1249709 + 511*i`, indexed alphabetically, away `(7*i)%40`, home `(away+1)%40`, i=0..39. CSV snapshots are not the owners' live lines or morale. The server timeline validator ran on five of those pairs' full corrected replays (one per eight); all corrected runs received the engine's hard checks.

| Local 40-pair audit | Previous | Corrected |
| --- | ---: | ---: |
| Longest same-period event gap | 1,168.61s | 15.02s |
| Games with a gap >20 seconds | 40 | 0 |
| Games with a gap >60 seconds | 11 | 0 |
| Total gaps >20 seconds | 201 | 0 |
| Total gaps >15 seconds | 801 | 1 |
| Failed/incomplete simulations | 0 | 0 |
| Post-injury participant events | 0 | 0 |
| Average scoreboard goals (including shootout credit) | 5.30 | 6.10 |
| Average shots | 52.75 | 58.10 |
| Average faceoffs | 60.03 | 69.90 |
| Injuries | 4 | 5 |
| Average tied-up-puck fallback whistles | 0 | 1.10 |

The previous engine did mechanically advance to the 20-minute horn, but wasted huge intervals without hockey actions. In the 29 pairs without an old-engine gap over a minute, shots went from 57.10 to 57.83 and scoreboard goals from 5.72 to 5.93. In the 11 broken pairs, shots went from 41.27 to 58.82 and goals from 4.18 to 6.55. This is diagnostic grouping by baseline stall, not a causal estimate, but supports restoring actual game play rather than suppressing the extra shots with chance changes.

The worst seed, 1250731 (HOU at IND), went 19:28.61 between old-engine play events, ending with 21 total shots. The corrected replay had a maximum gap of 13.65s, 63 shots, and a complete regulation clock. The 15-second mark is a target, not an absolute guarantee; the safety gate is 20 seconds. The updated fixed-seed regression also injects three injuries during live gameplay (special-teams skater, puck carrier at ~1:37 of the third, goalie at ~0:25 of the third), checks no post-injury TOI, and checks score-only output against a full replay.

The normal Play path renders every event in order. Intentional Next Goal/Sim Period/Sim to End jumps retain only notable feed entries, so visible gaps after those actions are not equivalent to a silent engine interval.
