# HANDOFF — Sales Pipeline CRM

> **Read this first.** This file is the single source of truth for anyone — human or AI agent — picking up this project.
> Keep it updated: at the end of every work session, update **§7 Status** and **§11 Change log**.

---

## 1. Goal (why this exists)

The company runs ad campaigns (mostly **Meta lead forms** on Instagram/Facebook) that bring in leads — D2C brand
owners who want help with growth. Until now leads lived in a Google Sheet (one tab per month) with **no tracking of
calls or messages**. Telecallers could not see who was called, who to follow up, or who is likely to convert.

**The boss's vision:**
1. A small, company-level **CRM ("Sales Pipeline")** where every lead is tracked through stages.
2. Connected to **Claude through our own MCP server**, so telecallers and managers can ask in plain language:
   *"How many did we call this week?"*, *"Who should I call first today?"*, *"Which leads are good prospects?"*,
   *"Which ad brings the best leads?"* — and Claude can also log calls and update leads.
3. **Flexible for future campaigns** — new campaigns with different form questions must work without code changes.
4. **Later (phase 2):** call recordings → transcription → Claude listens/analyses each call and scores intent.

**Non-negotiables:** secure (it holds phone numbers and emails), works perfectly on phones (iPhone-inspired UI),
deployable on **Hostinger** with Hostinger's MySQL.

---

## 2. What the source data looks like (Google Sheet analysis, Dec 2026)

- 3 tabs (`AUG 2026`, `SEP 2026`, `OCT 2026`), identical headers, **188 leads** from 19 Aug – 29 Oct 2026, ~38 blank rows.
- It is a raw **Meta Lead Ads export**: `id, created_time, ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name,
  form_id, form_name, is_organic, platform, <4 form questions>, full_name, phone_number, work_email, website`.
- Meta prefixes values: `l:` (lead id), `p:+91…` (phone), `ag:/as:/c:/f:` (ids). The importer strips these.
- One form (`HOU FORM - 8 AUG`), 3 Meta campaigns, 5 ads. 84% Instagram, 16% Facebook.
- **Data quality:** 81% picked the same revenue option ("₹15–20 lakh", likely the form default) → that field is unreliable;
  goal answers mix dropdown text, free text and junk ("bdc", "-", "N/a"); 63% personal Gmail/Yahoo; a few fake
  websites (`na.com`, `abc.com`) and email typos (`.con`). This is why scoring uses several signals and why Claude
  should read free-text answers.
- ⚠️ The sheet was **publicly viewable by link** when analysed. Ask the owner to restrict it.
- Lead data contains personal data. **Never commit exports to git** (`.gitignore` blocks `*.xlsx`, `*.csv`, `data/`).

---

## 3. Architecture

```
 Meta export / Google Sheet (.xlsx/.csv) ──► Import screen / CLI ──┐
                                                                   ▼
 Telecallers & managers (phone/desktop) ◄──► Web app (SPA) ◄──► Express API ──► MySQL (Hostinger)
                                                                   ▲
 Claude (Desktop / Code) ◄── MCP (Streamable HTTP, Bearer token) ──┘  POST /mcp
```

**One Node.js process** serves everything: static web app, REST API (`/api/*`), MCP endpoint (`/mcp`).
Web API and MCP share the same service layer (`src/services/leads.js`), so permissions and logic are identical.

### Stack (and why)
| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js ≥ 20 (ESM) | Hostinger supports Node apps; official MCP SDK is TypeScript/JS |
| Server | Express 5 | Small, well known, easy for any dev/agent |
| DB | MySQL 8 / MariaDB 10.5+ via `mysql2` | What Hostinger provides |
| Frontend | Vanilla JS ES modules + one CSS file, **no build step** | Deploy = upload files; nothing to compile; strict CSP possible |
| MCP | `@modelcontextprotocol/sdk` (Streamable HTTP, stateless) | Official SDK |
| Validation | `zod` | Every API/MCP input is validated |
| Security | `helmet`, `express-rate-limit`, `bcryptjs` | See §6 |
| Spreadsheet import | `fflate` + own minimal xlsx reader, `csv-parse` | Popular xlsx libs had vulnerable deps |

---

## 4. Code map

```
server.js                  Entry point: security headers, rate limits, routes, static files, error handler, auto-migrate
src/config.js              Env vars (fails fast if DB_USER/DB_NAME missing)
src/db.js                  mysql2 pool (UTC, no multi-statements), query helpers, transactions
src/schema.js              Migrations (append-only list). Tables: users, sessions, api_tokens, campaigns, leads, activities, audit_log
src/migrate.js             Runs pending migrations (also on every server start)
src/constants.js           Stages, outcomes, activity types, score labels, auto stage-transition rules
src/security.js            Login (bcrypt + lockout), sessions (hashed), CSRF, roles, API tokens (hashed), audit log
src/routes/api.js          REST API for the web app (auth, setup, dashboard, leads, import, campaigns, users, tokens, audit)
src/mcp.js                 MCP server: 10 tools + 2 prompts, runs as the token's user
src/services/crm-tools.js  The 8 READ-ONLY tools, shared by MCP and Ask AI (one definition, same scoping)
src/services/assistant.js  In-app "Ask AI": Claude API tool runner over the read-only tools, as the signed-in user
src/services/leads.js      ALL lead/pipeline logic + role scoping (shared by API and MCP)
src/services/importer.js   CSV/XLSX → leads: column aliasing, Meta prefix cleanup, answers JSON, dedupe, scoring
src/services/xlsx.js       Safe in-memory .xlsx reader (zip-bomb guard)
src/services/scoring.js    Rule-based 0–100 score with reasons
src/services/time.js       "Today" in Asia/Kolkata while DB is UTC
public/index.html          SPA shell (no inline scripts/styles — CSP)
public/css/app.css         iOS-style design system (light + dark, blur materials, SF type scale)
public/js/app.js           Boot, router, tab bar / sidebar
public/js/api.js           fetch wrapper (CSRF header), app state
public/js/ui.js            Safe DOM builder h(), icons, sheets, toasts, formatters
public/js/views/*.js       Screens: auth, home, leads, lead, reports, ask (Ask AI chat), import, campaigns, settings, components, frame
scripts/                   migrate, create-admin, import-file (CLI), smoke-test (43 end-to-end checks vs a running server)
docs/USER_GUIDE.md         Hinglish guide for telecallers/managers (share with the team)
tests/core.test.js         Unit tests for importer, scoring, pipeline rules, xlsx reader, timezones
docs/DEPLOY_HOSTINGER.md   Step-by-step deployment
```

### Data model (key ideas)
- `campaigns` — one per offer / lead form / ad campaign group. New campaign = new row, no code change.
- `leads` — fixed contact fields + **`answers` JSON (every form question as-is)** + `source_meta` JSON (ad ids).
  This is what makes different campaigns/forms "just work".
- `activities` — every call/WhatsApp/email/note/stage change/assignment, with who, when, outcome, notes, `via` (`app`/`claude`).
- Counters on `leads` (`call_count`, `message_count`, `last_contacted_at`, `last_outcome`, `next_followup_at`) keep dashboards fast.
- Pipeline stages: `new → attempted → connected → qualified → meeting_booked → proposal → won | lost | junk`.
- Logging an outcome moves the stage automatically, forward only (`src/constants.js → stageAfterOutcome`).

### Roles (who uses what)
- **Admin** = owner/boss (and whoever runs the CRM). **Manager** = sales manager / team lead. **Caller** = telecallers.
- **Only admins give access**: Settings → Team & Access → `+` → name, email, role (Admin / Manager / Caller), temporary password.
  Admins can promote/demote anyone, disable access (signs them out + revokes Claude tokens), and cannot remove their own admin access, so at least one admin always exists.
- Verified 2026-12-09 with a 21-check role test (managers/callers get 403 on user management, audit log; callers on export/assign/team).

| Role | Can |
|---|---|
| caller | See own + unassigned leads, log activities, take unassigned leads (auto-assigned when they log on one) |
| manager | Everything a caller can + all leads, reports, import, campaigns, assign/auto-assign, CSV export |
| admin | Everything + manage users, security log |

### MCP tools (`src/mcp.js`)
`list_campaigns`, `pipeline_summary`, `search_leads`, `get_lead`, `followups_due`, `team_activity`, `campaign_report`,
`leads_per_day`, `log_activity`, `update_lead`. Prompts: `daily_call_plan`, `weekly_report`.
The 8 read tools live in `src/services/crm-tools.js`; the 2 write tools stay in `src/mcp.js`.

### Ask AI (`src/services/assistant.js`, `public/js/views/ask.js`)
- Chat tab in the app (phone + desktop). `POST /api/ai/ask` with the last ≤20 turns; the server runs the Claude API
  tool runner (`claude-opus-5-5`, effort `low` by default, max 8 tool rounds) over the **read-only** tools as the
  signed-in user, so callers only get their own + unassigned leads. It cannot write (form answers are untrusted text).
- Off unless `ANTHROPIC_API_KEY` is set (`/api/meta` → `aiEnabled`; tab hidden for non-admins when off).
- Env: `ANTHROPIC_API_KEY`, optional `AI_MODEL`, `AI_EFFORT`, `AI_QUESTIONS_PER_HOUR` (default 30 per user).
- Server-side refusal fallback is on (`fallbacks: "default"`). Chat history is kept only in page memory.

---

## 5. How to run locally

```bash
npm install
cp .env.example .env            # then edit DB_* and set NODE_ENV=development, APP_ORIGIN=http://localhost:3000, TRUST_PROXY=0
# Local MySQL with Docker (what was used during development):
docker run -d --name crm-mysql -e MYSQL_ROOT_PASSWORD=<root-password> -e MYSQL_DATABASE=crm \
  -e MYSQL_USER=crm -e MYSQL_PASSWORD=<same-as-DB_PASSWORD> -p 127.0.0.1:3307:3306 mysql:8.4
npm run migrate
npm run create-admin -- --email you@company.com --name "Your Name"
npm run import -- "path/to/leads.xlsx" --campaign "D2C Growth Calls – Meta"   # optional, or use the Import screen
npm run dev                     # http://localhost:3000
npm test                        # unit tests (no DB needed)
# End-to-end (server running, synthetic data only — creates "Smoke Test …" campaigns; delete them afterwards):
SMOKE_EMAIL=you@company.com SMOKE_PASSWORD=... node scripts/smoke-test.js http://localhost:3000
```
No Docker? Download the official MySQL ZIP (cdn.mysql.com → mysql-8.4.x-winx64.zip), then
`mysqld --initialize-insecure --datadir=<dir>` and `mysqld --datadir=<dir> --port=3307 --bind-address=127.0.0.1`.
Local test credentials go in `.env.local` (git-ignored), never in docs.

Deployment: **see `docs/DEPLOY_HOSTINGER.md`.**

---

## 6. Security (what is in place — do not weaken)

- Passwords: bcrypt cost 12, min 10 chars with letters + numbers; account lock 15 min after 8 failures; login rate limit 10/15 min/IP; constant-time login for unknown emails.
- Sessions: random 256-bit token in `HttpOnly; SameSite=Strict; Secure` cookie (`__Host-` prefix in prod); **only SHA-256 hash stored**; 7-day expiry; password change / role change / disable kills sessions.
- CSRF: per-session token required in `X-CSRF-Token` on every write + Origin check.
- MCP/API tokens: `crm_` + 256-bit random, **only SHA-256 stored**, shown once, revocable, max 10 per user, revoked automatically when a user is disabled; MCP rate limit 120/min.
- Authorization: every lead query goes through `scope()` in `services/leads.js` (callers only see own + unassigned). Managers-only and admin-only routes use `requireRole`.
- Input: zod on every route/tool; SQL only with placeholders; sort columns whitelisted; `multipleStatements: false`.
- Output: frontend never uses `innerHTML` for data (`h()` uses `textContent`); strict CSP (`script-src 'self'`, no inline); `frame-ancestors 'none'`; links to lead websites are protocol-checked and `noopener noreferrer`.
- CSV export escapes formula injection (`=`, `+`, `-`, `@`).
- Uploads: memory only, 8 MB, extension allow-list, zip-bomb guard, max 20k rows.
- HTTPS redirect + HSTS in production; `noindex` + `robots.txt Disallow`.
- Audit log of logins, failed logins, imports, exports, user/token changes, Claude writes (Settings → Security Log).
- Ask AI: read-only tools only, runs as the signed-in user (same `scope()`), per-user limit (30/hour), zod-validated
  input (≤20 turns, ≤4000 chars each), audit logs only that a question was asked (not its text), API key only in env,
  chat never stored in the browser's storage.
- First admin: CLI `npm run create-admin`, or browser setup that works **only** while no users exist **and** `SETUP_TOKEN` (16+ chars) is set.

---

## 7. Status (update every session)

**Date:** 2026-12-09 — **v1.0 built in one session.**

Done:
- [x] Requirements understood, sheet analysed (§2)
- [x] Backend: schema/migrations, auth, sessions, CSRF, roles, audit, API
- [x] Importer (Meta export, multi-tab XLSX, CSV), dedupe, scoring
- [x] MCP server with 10 tools + 2 prompts, token auth
- [x] iOS-style responsive web app: Home dashboard, Today (follow-ups), Leads (search/filters/export), Lead detail (call/WhatsApp/email, log activity, stage/owner/follow-up, answers, score reasons, history), Reports, Import, Campaigns, Team (add users, auto-assign), Claude connector (tokens + copy-paste config), Password, Security log
- [x] Unit tests (9) passing
- [x] **Verified end-to-end on real MySQL 8.4** with `scripts/smoke-test.js` (43/43): login/lockout paths, CSRF + Origin
      blocking, import (dry-run, insert, re-import skip), scoring, stage auto-move, SQL-injection/XSS inputs, caller
      scoping, all 10 MCP tools + prompts, token revoke, user disable, CSV export, logout.
- [x] Real sheet imported locally: 188 leads (38 empty rows skipped, 2 duplicates flagged) → 53 hot / 112 warm / 23 cold.
- [x] UI checked in browser at 375px (iPhone) and 1280px: Home, Leads, Lead detail, Log Activity sheet, Today, Reports, Claude Connector.

- [x] **Ask AI chat** inside the app (2026-12-09): guards tested (no key → 503, bad input → 400, no CSRF → 403,
      signed out → 401); all 8 read tools run as admin and caller; chat UI tested at 375px with stubbed answers.
      **Not yet tested against the real Claude API** — needs `ANTHROPIC_API_KEY` in `.env` / hPanel.

Next (in priority order):
1. Deploy to Hostinger (follow `docs/DEPLOY_HOSTINGER.md`), create admin, import the 3 tabs, add telecallers.
2. Connect Claude Desktop for the boss using a token (Settings → Claude Connector).
3. **OAuth 2.1 for the MCP endpoint** so it can be added as a *custom connector* on claude.ai (web/mobile) for the whole team — today it works with Claude Desktop (via `mcp-remote`) and Claude Code (Bearer header).
4. **Meta Lead Ads webhook** → leads arrive automatically (needs Meta Business app + page access token).
5. WhatsApp templates / click-to-WhatsApp with pre-filled message per campaign.
6. Per-campaign custom stages (the `campaigns.settings` JSON column is reserved for this).
7. **Phase 2 — call recordings:** cloud dialer with recording API (e.g. Exotel/Ozonetel/Knowlarity) → store audio → speech-to-text (Hindi-English) → Claude API analysis (intent, objections, next step) → save to `activities.meta` and re-score.

Known limitations:
- Auto-assign handles 200 leads per tap.
- Reports group by ad/adset/platform; no spend/CPL yet (needs Meta Ads API).
- No email/password-reset flow (admin resets passwords in Team).

---

## 8. Decisions log (why things are the way they are)
- **MySQL not Postgres/Supabase** — the user deploys on Hostinger and wants its database.
- **No frontend framework/build** — fastest to ship today, trivially deployable on shared hosting, allows strict CSP. If the UI grows a lot, migrating views to a framework is straightforward because views are isolated modules.
- **Stateless MCP + Bearer tokens** — simplest secure option that works today in Claude Desktop/Code. OAuth is next (§7).
- **Rule score + Claude** — rules give a fast sortable number; Claude reads free text for judgement.
- **Answers as JSON** — lets every future campaign/form work without migrations.

## 9. Conventions for whoever continues
- Business logic goes in `src/services/*` — never directly in routes or MCP tools.
- New DB change = **append** a migration in `src/schema.js` (never edit an applied one).
- Every new route/tool: zod validation + `scope()` for lead access + `audit()` for sensitive writes.
- Frontend: build DOM with `h()`; never `innerHTML` with data; no inline `<script>`/`style=""` attributes (CSP) — set styles via `el.style` in JS or CSS classes.
- Keep mobile first: test at 375px width; tap targets ≥ 44px.
- Run `npm test` before committing. Update this file.

## 10. Prompt to start a NEW agent on this project

Copy-paste this as the first message to any new AI agent (Claude Code, etc.) opened in this folder:

```
You are continuing work on the "Sales Pipeline CRM" project in this folder.
First read HANDOFF.md completely (goal, data, architecture, security rules, status, conventions),
then read docs/DEPLOY_HOSTINGER.md if the task is about deployment.
Then look at the code map files relevant to the task before changing anything.

Rules:
- Keep all security measures in HANDOFF.md §6. Never weaken them.
- Business logic only in src/services; validate input with zod; use scope() for lead access.
- DB changes = append a new migration in src/schema.js.
- UI must stay iOS-style and fully mobile responsive (check 375px width), no innerHTML with data, no inline scripts/styles.
- Never commit lead exports or .env. Never print customer phone numbers/emails in chat unless I ask.
- Run `npm test` after changes, and test the real flow when a database is available.
- At the end, update HANDOFF.md §7 (Status) and §11 (Change log) with what you did and what is next.

My task for you now: <DESCRIBE THE TASK HERE>
```

## 11. Change log
- **2026-12-09** — v1.0: full CRM + MCP server + iOS UI + importer + docs built from scratch. Unit tests pass.
- **2026-12-09** — Tested against real MySQL 8.4. Fixes: `GROUP BY` for `ONLY_FULL_GROUP_BY` (campaign report);
  DB session `time_zone='+00:00'` on every connection (server-default timestamps were 5.5 h off on an IST server);
  `allowPublicKeyRetrieval` only for localhost DBs + optional `DB_SSL` for remote DBs; HTTPS redirect only when
  `X-Forwarded-Proto: http` (avoids loops behind Hostinger's proxy); dry-run import scores new campaigns;
  dark-mode segmented control highlight. Added smoke-test script and team user guide.
- **2026-12-09** — Login accepts an email **or a plain username** (owner asked for admin login `test`).
  `create-admin --email <username>` works; `--allow-weak` permits a short password **only when NODE_ENV is not
  production** (local testing). Production still enforces 10+ chars with letters + numbers.
- **2026-12-09** — Show/hide (eye) button on every password field (login, first-run setup, change password,
  add/edit team member) via `passwordField()` in `public/js/ui.js`; password is re-hidden on submit.
  Roles documented by who uses them; role permissions verified end-to-end.
- **2026-12-09** — Fixed iOS toggle switch inside form rows (label width rule stretched it, knob did not slide);
  added a visible "Add Team Member" button on Team for admins. Deploy bundle: `npm run bundle` → `deploy/sales-crm.zip`.
- **2026-12-09** — **Ask AI** chat tab: `src/services/assistant.js` (Claude API tool runner, `@anthropic-ai/sdk`),
  `POST /api/ai/ask`, `public/js/views/ask.js`. Read tools moved to `src/services/crm-tools.js` and shared with MCP
  (MCP behaviour unchanged; smoke test 43/43). New env `ANTHROPIC_API_KEY` (+ optional `AI_*`).
