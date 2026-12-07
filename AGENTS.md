# Backpack Clash — agent contract

Read docs/design/GDD.md and docs/implementation/ROADMAP.md before working on an issue. The GDD is the target design, not a statement of implemented features. Latest approved decisions override legacy prototype rules. Do not invent mechanics or balance values silently.

## Workflow
- One scoped issue, branch and PR at a time; name branches by epic/task (e.g. e01/snapshot-capture).
- Inspect current code and dependencies; write a small plan and acceptance tests before implementing.
- Preserve the playable build; use incremental migrations and compatible adapters when needed.
- Keep simulation independent of Phaser/DOM, deterministic with explicit seeds, and usable headlessly. Keep rules and content in validated configuration, not UI.
- Use shared commands/validation for human and AI actions. Never let AI bypass costs or placement restrictions.
- Record every pre-battle city from human tests and AI runs as early as E01; preserve versioned historical records.
- Run npm test and npm run build; report exact results, limitations, and manual gameplay checks (or explicitly say not run). Add focused regression tests.
- Update docs when behavior changes; distinguish agreed rules, provisional defaults, open decisions and deferred features. Ask for design decisions when material; do not expand scope.
- PR body: issue link, summary, rule changes, tests, screenshots if relevant, migration risks, remaining gaps. Do not merge without owner review.

## Roles
Existing Cursor skill .cursor/skills/game-prototype/SKILL.md orchestrates design lead, systems designer, economy designer, prototype developer and playtest reviewer. Apply only relevant phases. Additional role briefs in docs/agents/ROLES.md cover architecture, simulation/AI and UX. These are role instructions, not independent running agents. Use independent branches only for non-overlapping tasks and report conflicts.
