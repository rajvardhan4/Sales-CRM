# Instructions for AI agents

Read `HANDOFF.md` before doing anything — it has the goal, architecture, security rules, conventions,
current status and next steps. At the end of your work, update HANDOFF.md §7 (Status) and §11 (Change log).

Key rules: keep every security measure in HANDOFF.md §6; business logic only in `src/services`;
zod-validate inputs; append-only migrations in `src/schema.js`; iOS-style mobile-first UI built with `h()`
(no innerHTML with data, no inline scripts/styles); never commit lead exports or `.env`; run `npm test`.
