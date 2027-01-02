# V7 forward-only play safety update — January 2027

## Scope
This update affects newly simulated games and new official submissions only. Historical game results, box scores, replay archives, standings, injuries already recorded, and player statistics are not rewritten. The injury probability/duration model, rating weights, goal probability formulas, morale/chemistry, owner lineup settings, and roster rules are unchanged.

- Injured puck carriers are released before rebuilding on-ice units. Injured skaters cannot be reinserted by the carrier exception, selected for a play, or newly credited with an assist. Injured goalies are replaced by their healthy backup. Invalid participation stops new simulations.
- Loose puck recovery is tested continuously against actual on-ice player positions, not only at the end of an estimated chase. Reach through a goal cage is not allowed. Pursuers can be reassigned. A goalie may cover a nearby legal loose puck; if no recovery is possible, a real faceoff is scheduled rather than draining the period clock. A pursuit is bounded to 12 seconds.
- Rejected checks and unavailable passing lanes resolve as real retained-possession outcomes using the already-simulated positions. The neutral-zone branch that attempted to assign a check to the puck carrier's own team is now an uncontested carry outcome. No artificial shots, passes, hits, or goals are credited.
- Possession action intervals use a 1.08 timing multiplier to offset the additional real play restored by continuous puck recovery. This is a cadence adjustment, not a change to chance weights or finishing probabilities.
- New regulation periods reconcile to exactly 1,200 seconds of simulated movement. Non-scoring overtime reconciles to 300 seconds. The simulation and server reject timelines with event gaps exceeding 20 seconds or post-injury participation. Existing archive reads bypass the new submission validation.
- Browser simulator asset query is changed so refreshed game-center tabs pick up the new engine. The engine version label is unchanged; exact odds caches use an engine-source hash and will need the normal refresh for the changed engine (no bulk refresh is triggered by this patch).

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
