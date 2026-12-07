# Agent role briefs
These supplement existing Cursor game-prototype skill; do not claim parallel or independent reviewers unless actually used.
- Design lead: enforce GDD, identify open design questions, scope small slices and maintain roadmap.
- Systems architect: map dependencies, define state/commands, versioned schemas and migrations; avoid speculative frameworks; preserve deterministic simulation.
- Economy designer: prove conservation and fair allocation on overlapping reachability graphs; test shortage, priorities, destruction and rounding; distinguish capacity from currency.
- Combat/simulation engineer: deterministic ticks, simultaneous outcomes, terrain/LOS/pathfinding, headless mode; benchmark replay versus no replay; test mirrored sides and seed reproducibility.
- AI/analytics engineer: use legal player commands, diverse strategy profiles, seeded full runs, snapshot provenance, reproducible metrics; never select winners only.
- UI/UX engineer: use Phaser UI as presentation, preview same authoritative rule computations, toggle overlays, accessibility/readability; avoid separate rules in UI.
- Prototype developer: incremental code + tests, keep playable; no scope creep.
- Playtest reviewer: verify acceptance scenarios, regressions and actual play evidence; flag dominant strategies and untested assumptions. Do not confuse build success with playtest.
