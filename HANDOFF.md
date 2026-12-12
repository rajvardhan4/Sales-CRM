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
src/schema.js              Migrations (append-only list). Tables: users, sessions, api_tokens, campaigns, leads, activities, audit_log,
                           app_settings, call_recordings (migration 2), drive_files (migration 5)
src/migrate.js             Runs pending migrations (also on every server start)
src/constants.js           Stages, outcomes, activity types, score labels, auto stage-transition rules
src/security.js            Login (bcrypt + lockout), sessions (hashed), CSRF, roles, API tokens (hashed), audit log
src/routes/api.js          REST API for the web app (auth, setup, dashboard, leads, import, campaigns, users, tokens, audit)
src/routes/calls.js        /api/calls/* — recordings upload/list/detail/audio/assign/retry/delete + admin settings & worker key
src/routes/worker.js       /worker/* — transcription worker API (Bearer crmw_ key, no cookies): next job, audio, transcript, fail
src/mcp.js                 MCP server: 10 tools + 2 prompts, runs as the token's user
src/services/crm-tools.js  The 8 READ-ONLY tools, shared by MCP and Ask AI (one definition, same scoping)
src/services/assistant.js  In-app "Ask AI": Claude API tool runner over the read-only tools, as the signed-in user
src/services/score-levels.js  Hot/Warm limits set by an admin (app_settings `score_levels`, default 70/50, 10 s cache); the score itself is scoring.js
src/static-app.js             Serves public/ under /v/<content hash>/ (cached 1 year) + modulepreload; index.html is always fresh
src/services/assistant-online.js  Ask AI on Groq (tool loop, null-tolerant schemas, trimmed results, backup model)
src/services/leads.js      ALL lead/pipeline logic + role scoping (shared by API and MCP)
src/services/importer.js   CSV/XLSX → leads: column aliasing, Meta prefix cleanup, answers JSON, dedupe, scoring
src/services/xlsx.js       Safe in-memory .xlsx reader (zip-bomb guard)
src/services/scoring.js    Rule-based 0–100 score with reasons
src/services/time.js       "Today" in Asia/Kolkata while DB is UTC
src/services/cleanup.js    Admin-only permanent deletes: lead, campaign + leads, team member, all data (with audio files)
src/services/calls.js      Call recordings: settings, worker key, file-name parsing (number + time), lead matching, queue, cleanup
src/services/call-analysis.js  Verdict on a transcript: online AI (Groq), Claude, or local AI (Ollama on the worker PC) jobs; logs the call on the lead
src/services/call-pipeline.js  Server-side pipeline (no PC): Google Drive folder fetch + online transcription queue (tickCalls, every 2 min)
src/services/google-drive.js   Read-only Drive client with a service account (JWT RS256 → token; list folder, download)
src/services/online-ai.js      Groq: Whisper large-v3 transcription + JSON-schema verdict, 429 back-off
src/services/phone-contacts.js Contacts export (.vcf) parser: contact name → number, in memory only
src/services/secrets.js        AES-256-GCM for keys pasted in the app (key from SETTINGS_SECRET, else DB_PASSWORD)
worker/transcribe.py       Python worker (faster-whisper + optional Ollama verdict, runs on our own PC/VPS — no paid API). See worker/README.md
public/index.html          SPA shell (no inline scripts/styles — CSP)
public/css/app.css         iOS-style design system (light + dark, blur materials, SF type scale)
public/js/app.js           Boot, router, tab bar / sidebar
public/js/api.js           fetch wrapper (CSRF header), app state
public/js/ui.js            Safe DOM builder h(), icons, sheets, toasts, formatters
public/js/views/*.js       Screens: auth, home, leads, lead, reports, ask (Ask AI chat), calls (recordings + setup), import, campaigns, settings, components, frame
scripts/                   migrate, create-admin, import-file (CLI), smoke-test (43 end-to-end checks vs a running server)
docs/USER_GUIDE.md         Hinglish guide for telecallers/managers (share with the team)
docs/COMPANY_SETUP.md      Hinglish steps to move call recording from the owner's number/Gmail to the company SIM/Gmail
tests/core.test.js         Unit tests for importer, scoring, pipeline rules, xlsx reader, timezones
tests/calls.test.js        Unit tests for recording file-name parsing + local AI schema
tests/online.test.js       Unit tests for secret encryption, Drive folder links, service-account key checks
docs/DEPLOY_HOSTINGER.md   Step-by-step deployment
android/                   The Android app. Own git repo (github.com/rajvardhan4/Sales-CRM-APP), ignored by this repo. See android/README.md
```

### Data model (key ideas)
- `campaigns` — one per offer / lead form / ad campaign group. New campaign = new row, no code change.
- `leads` — fixed contact fields + **`answers` JSON (every form question as-is)** + `source_meta` JSON (ad ids).
  This is what makes different campaigns/forms "just work".
- `activities` — every call/WhatsApp/email/note/stage change/assignment, with who, when, outcome, notes, `via` (`app`/`claude`/`local_ai`).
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
- Engine: Claude when `ANTHROPIC_API_KEY` is set, else the free Groq model (`assistant-online.js`, same key as call recordings); off with
  neither (`/api/meta` → `aiEnabled`; tab hidden for non-admins when off). Groq free plan = 8000 tokens/min per model, so results are
  trimmed (`fitResult`) and a second model takes over on 429; many questions in one minute still end in "try again in a minute".
- Env: `ANTHROPIC_API_KEY`, optional `AI_MODEL`, `AI_EFFORT`, `AI_QUESTIONS_PER_HOUR` (default 30 per user).
- Server-side refusal fallback is on (`fallbacks: "default"`). Chat history is kept only in page memory.

### Call recordings (`src/services/calls.js`, `call-analysis.js`, `worker/`, `public/js/views/calls.js`)
Owner's decision (2026-12-09, "Option A"): telecallers call from an **Android phone with a normal SIM** (owner's own
number now, a new company SIM later) with the phone's **automatic call recording** on. WhatsApp comes later on the
same number. Transcription must be **self-hosted** (no paid speech-to-text API).
1. Recordings are uploaded in **Settings → Call Recordings** (managers/admins, up to 20 files × 60 MB; m4a/mp3/amr/wav/ogg/3gp…).
   Files go to `RECORDINGS_DIR` on disk (default `~/crm-recordings` in production, `data/recordings` in dev; an unusable path falls back to `data/recordings` instead of stopping the app; never public); SHA-256 dedupe.
2. The customer number + call time are read from the file name (`parseRecordingName`); the admin's own company
   numbers (Settings → Call Recording Setup) are ignored. Matched to `leads.phone_normalized`; unmatched ones can be
   linked by hand. "Test only" uploads skip writing on the lead. An optional number field overrides the file name.
3. `worker/transcribe.py` (faster-whisper, on an always-on PC or VPS — Hostinger web hosting cannot run it) polls
   `POST /worker/next`, downloads the audio, posts the transcript. 3 attempts, then `failed`. Stale claims (30 min) are re-queued.
4. On transcript, `processRecording` asks Claude (structured JSON via `zodOutputFormat`, no tools — transcript is
   untrusted) for verdict `hot|follow_up|not_interested|no_answer|wrong_number|unclear`, outcome, Hinglish summary,
   key points, objections, next step, follow-up days, interest 0–100. Near-empty transcripts are `no_answer` without AI.
   Then `logActivity(type 'call', via 'claude', meta {recording_id…})` → stage moves + follow-up set as usual.
5. **Verdict engine** (setting `ai_engine`, Settings → Call Recording Setup → AI verdict): `local` = Ollama on the
   worker PC (owner's choice 2026-12-09: free, no API key), `claude` = Claude API, `auto` (default) = Claude if
   `ANTHROPIC_API_KEY` is set else local. Local flow: `processRecording` leaves calls with real talk in `transcribed`;
   the worker calls `POST /worker/next-analysis` (claims one: `status='analyzing'`, `ai_attempts+1`, max 3) and gets
   `{system, prompt, schema}` built in `call-analysis.js` (JSON schema from the same zod `CallAnalysis`, fields
   reordered so small models write summary/points before the verdict); it runs Ollama `/api/chat` with
   `format: schema`, then `POST /worker/recordings/:id/analysis` → zod-validated + clamped → stored with
   `by: 'local:<model>'` → logged with `via 'local_ai'`. Failures → `/analysis-fail` (retry after 10 min, 3rd → failed).
   Claude engine without a key: transcripts still work; the AI step waits (Retry after adding the key, or the 2-min sweep).
6. Audio is deleted after `keep_audio_days` (default 30; hourly job); transcript + analysis stay.
7. **Auto-fetch** (owner wants no manual upload): phone → Autosync/FolderSync → Google Drive → Drive for desktop on the
   worker PC → worker `WATCH_DIR` scan → `POST /worker/upload` (worker key, `source='auto'`, `uploaded_by` NULL).
   Setting `auto_only_leads` (default on): auto files with no matching lead are deleted at once (personal calls on the
   owner's own number). Worker only sends files modified after its first run (`WATCH_SINCE` overrides), waits 30 s
   for syncing to settle, remembers sent files in `worker/.watch-state.json`. Auto calls are logged as the lead's
   owner (else first admin).
8. **Server-side pipeline, no PC (owner's final choice 2026-12-10, "Option A"):** phone → Autosync → Google Drive
   folder (e.g. *Client Calls*) → the CRM itself reads that folder with a Google **service account** shared on the
   folder as Viewer (`drive.readonly`; key JSON pasted by the admin, stored AES-GCM encrypted in `app_settings.drive`)
   every 2 min (`tickCalls` in `call-pipeline.js`; also after uploads/retry and on "Check now"). Files changed in the
   last 7 days (and after `since` = connect time − 24 h) in the folder + 2 levels of sub-folders; non-audio / >60 MB
   ignored; files younger than 30 s wait; each Drive file id is remembered in `drive_files` so nothing is taken twice;
   `source='drive'` + `auto_only_leads`. Files without a lead's number (phone saved the call under a contact name) stay
   `skipped` and, for 7 days, are listed to **admins only** on Call Recordings → *Calls not linked to a lead* →
   Choose Lead (`GET/POST /api/calls/skipped`, `takeSkipped`); a skipped file whose number becomes a lead later is
   taken automatically. Then **online transcription** (`transcribe_by`: auto/online/worker; auto =
   online when a Groq key exists): Groq `whisper-large-v3` `verbose_json` → `[mm:ss]` lines (no `prompt`: on unclear audio Whisper echoes it as the
   transcript; invented segments are dropped by `isRealSpeech`; unreadable calls of 20 s+ get verdict `unclear`, no outcome); 3 per run; 429/5xx/network
   → back to `pending` without using an attempt + pause (retry-after, 30 s–30 min); 413/415 (>25 MB, amr/3gp) → failed
   with a message (use the worker for those). Verdict engine `online` = Groq `openai/gpt-oss-120b` with
   `response_format: json_schema strict` (same `localAnalysisSchema`, transcript capped at 12k chars), zod-validated,
   `by: 'online:<model>'`, activity `via 'online_ai'`. `ai_engine` auto = Claude key → claude, else Groq key → online,
   else local. When transcription is online, `/worker/next` returns 204 (worker idles). Key: `GROQ_API_KEY` env wins,
   else the encrypted `groq_key` setting (checked against Groq's `/models` before saving; only the last 4 chars shown).
   Contacts file: newest `.vcf` directly in the Drive folder → name → number → lead (`numberFromContacts`); also re-checks older skipped calls.
   A lead picked by hand for that contact (`contact_links`) wins over the file.
   Call button time: `POST /api/leads/:id/call-tap` (scoped) stores the press in `call_taps`; a Drive/worker file with only a contact name
   goes to the lead pressed ≤75 s before the time in its name, or ≤15 min when the name also fits the lead (`pickTap`). Two possible
   leads → no match. One press = one recording. `match_status='time'`; the contact is remembered at once if the name fits, else the
   second time. Order: number in name → remembered contact → contacts file → Call button.
   Hinglish: `romanizeTranscript` rewrites only lines with Hindi/Urdu letters in Roman script (line count checked, else the original stays);
   original in `transcript_original`. `romanizeQueue` converts older transcripts, 2 per run, max 3 tries each.
Statuses: `pending → transcribing → transcribed → analyzing → done` (or `failed`).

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
# End-to-end (server running, synthetic data only — deletes everything it created at the end):
SMOKE_EMAIL=you@company.com SMOKE_PASSWORD=... node scripts/smoke-test.js http://localhost:3000
```
No Docker? Download the official MySQL ZIP (cdn.mysql.com → mysql-8.4.x-winx64.zip), then
`mysqld --initialize-insecure --datadir=<dir>` and `mysqld --datadir=<dir> --port=3307 --bind-address=127.0.0.1`.
Local test credentials go in `.env.local` (git-ignored), never in docs.

Deployment: **see `docs/DEPLOY_HOSTINGER.md`.**

---

## 6. Security (what is in place — do not weaken)

- Passwords: bcrypt cost 12, min 10 chars with letters + numbers (only exception: the temporary `ADMIN_PASSWORD` env value, 8+, which shows a "change it" notice); account lock 15 min after 8 failures; login rate limit 10/15 min/IP; constant-time login for unknown emails.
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
- Ask AI on Groq uses the same read-only tools, zod checks and scope; the question and the lead data it looks up (names, phones,
  notes) go to Groq when no Claude key is set.
- Phone contacts (.vcf in the Drive folder) are personal data: parsed in memory only, size-capped, never written to the database or
  logs; only a number that is already on exactly one lead is used. Two people with one name → not matched.
- Call recordings: managers/admins only; audio stored outside `public/` with random file names, streamed only through
  the authenticated API; extension allow-list, 60 MB cap, 20 files per upload; content hash dedupe. Worker key `crmw_`
  + 256-bit random, only SHA-256 stored (constant-time compare), shown once, rotating replaces it; the worker can only
  claim jobs, fetch the audio of a job it claimed and post transcripts (no lead/user access); own rate limit 120/min.
  Transcripts go to Claude / the local model with no tools and a fixed JSON output shape (prompt-injection on a call
  cannot act); the local model's answer is untrusted input: zod-validated and length-clamped before use. The worker
  gets a review prompt only for a call it claimed (`status='analyzing'`), and can only answer that one.
  Audio auto-deleted after the retention period. Auto-fetched personal calls (no lead) are never stored. Settings + key changes + uploads + deletes are audited.
- Keys pasted in the app (Groq API key, Google service-account JSON): admin-only routes, zod-validated, checked with
  the provider before saving, stored **AES-256-GCM encrypted** (key from `SETTINGS_SECRET`, else `DB_PASSWORD`),
  never returned to the browser (only the last 4 chars / the service-account email). Drive access is read-only and
  only to the one folder shared with the service account; in production the key's `token_uri` must be Google's.
  Drive downloads are size-capped while streaming. Audio + transcripts go to Groq only when the online engine is used.
- Forgot password: same answer for known/unknown logins and the email is sent after the answer; 5 requests/15 min/IP and
  3 links/hour/member; token 256-bit, only SHA-256 stored, single use, 30 min; link built from `APP_ORIGIN` (never the
  Host header) with the token in the `#` part; a reset signs the member out everywhere. All links go to the one admin
  inbox. Mailbox password stored encrypted; only fixed mail providers (no free host field).
- `ADMIN_LOGIN`/`ADMIN_PASSWORD` env: applied once per value (`app_settings.env_admin` keeps a bcrypt hash of it), audited.
- First admin: those two env values, CLI `npm run create-admin`, or browser setup that works **only** while no users exist **and** `SETUP_TOKEN` (16+ chars) is set.

---

## 7. Status (update every session)

**Date:** 2026-12-10 — v1.0 + call recordings without any PC (Drive folder + online AI).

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
- [x] **Call recordings (Option A)** (2026-12-09): upload → number/time from file name → lead match → own Whisper
      worker → Claude verdict → logged on the lead. Tested locally end-to-end with the real Python worker
      (faster-whisper 1.2.1, `base` model, CPU): TTS sample transcribed word-perfect in 3–4 s; silent recording →
      `no_answer` without AI → lead moved New → Attempted with an 11:00 follow-up; corrupt file → 3 attempts → Failed;
      duplicate upload detected; AI step simulated (follow_up → Qualified, logged once). Security checks: caller 403,
      no CSRF 403, bad/missing worker key 401, worker cannot fetch audio it did not claim (404), bad number 400.
      Unit tests 11/11, smoke test 43/43. UI checked at 375px (setup, list, detail with audio, link-to-lead, lead page).
      **The Claude verdict call itself is untested against the real API** (no key locally).
- [x] **Auto-fetch** (2026-12-09): worker watch-folder mode tested with a fake synced folder: lead call uploaded,
      transcribed and logged; personal-number call skipped and not stored; `.txt` ignored; a just-written file held
      back until settled; nothing re-sent on the next run; bad worker key 401; setting round-trips.
- [x] **Local AI verdict with Ollama** (2026-12-09, owner chose free/no API key): tested locally end-to-end with the
      real worker + Ollama 0.40 on this PC (12 GB RAM, RTX 2050): TTS sales call → Whisper → `llama3.2:3b` verdict
      (Hot, interest 80, 7 s warm) → logged on the lead (`via local_ai`), stage + follow-up set. Retry re-runs local AI;
      waiting state when the model is missing; engine switch clears waiting errors; wrong-shape answer → 422 + retry;
      no key 401, unclaimed 409, invalid engine 400. Unit tests 12/12. Default `qwen2.5:7b` on the same call: Hot,
      interest 80, follow-up tomorrow, 4 correct key points, 79 s (incl. model load). Still to check on the real worker
      PC with 5–10 real Hindi/Hinglish calls (the test call was English TTS).
      Auto-fetch tested on this PC with the real Google Drive for desktop folder (`G:\My Drive\Client Calls`): file
      dropped in → worker picked it up → lead matched → Whisper → qwen verdict → logged, no manual upload. Qwen once
      returned interest 3 for a Hot call (1–5 scale); the local prompt now spells out the 0–100 scale (re-run: 80).

- [x] **Option A — no PC: Google Drive folder → CRM → Groq online AI** (2026-12-10): tested locally end-to-end with a
      mock Google OAuth/Drive + Groq server (signed JWT accepted, folder listed, files downloaded; chat answered by a
      real local model behind the mock): Drive file → matched lead → transcript → verdict Hot / interest 85 → logged
      `via online_ai`, stage Qualified, follow-up tomorrow 11:00; personal number skipped and not stored; `.txt`
      ignored; nothing taken twice; secrets not in any response and stored encrypted; bad key 400, not-a-key 400,
      unshared folder 404. Unit tests 15/15. UI checked at 375px. **Not yet tested against the real Google and Groq
      APIs** (no keys locally) — first real test on Hostinger with the owner's Drive folder + Groq key.

- [x] **Real Google Drive + real Groq tested** (2026-12-10, owner's own Gmail — temporary until the company Gmail):
      Google Cloud project `Sales CRM` (No organization), Drive API on, service account `crm-reader` (no roles), JSON
      key; Drive folder *Client Calls* shared with it as Viewer. Local CRM: Connect Drive 200, Check now OK; a test
      upload went transcript → verdict (follow_up, interest 80, Hinglish summary) via Groq in 6 s. Owner's Drive is
      96% full — recordings will stop syncing when it is full.
- [x] Setup page simplified (2026-12-10): status card (3 steps Done/To do), 1 Drive folder (styled key-file picker,
      folder link, Check now / Change / Disconnect), 2 Online AI key, 3 company number, phone steps; engines,
      retention and the worker PC moved under "Show Advanced Settings".

- [x] **Import screen fixed** (2026-12-10): the file input was never added to the page (passed as `section()` options), so
      "Choose…" did nothing for real users; earlier tests only used the API. Now clicked through in the browser.
- [x] **Add one lead by hand** (2026-12-10): Leads → + → name, number, campaign (`POST /api/leads`, managers/admins;
      a number that is already a lead opens that lead).

- [x] **Real phone path tested** (2026-12-10): a real Samsung call went phone → Autosync → Drive → local CRM → Groq → lead
      history. That call's audio was too unclear to transcribe (marked *unclear*); a clear synthetic Hinglish call
      transcribed and was judged correctly. Still open: a clear real call, and the same on the live site.

- [x] **Admin deletes** (2026-12-10): lead, campaign with its leads, team member, and Settings → *Delete All Leads & Calls*
      (server also requires `confirm: 'DELETE'`). Local sheet data cleared on the owner's request (JSON backup in the
      git-ignored `data/backups/`); the owner imports the sheet again on the live site.

- [x] **Admin login from env + Forgot password by email** (2026-12-10): tested locally on a separate MySQL with a fake mail
      server (first start, redeploy keeps the in-app password, new env value = recovery, cut-off value ignored, unknown
      login, single-use link, sessions ended); unit 20/20, smoke test passed, screens checked at 375px. **Not yet tested
      with real Gmail or on the live site** (Hostinger must allow outgoing port 465).

- [x] **Remembered contacts + designed sheets** (2026-12-10): picking a lead for a Drive call saved under a contact name now
      remembers that contact, so its next calls go to the lead by themselves; import finds the header under a title and
      totals. Tested with a fake Drive on a separate MySQL; unit 22/22, smoke test passed.
      First real call on the live site worked: number in the file name → transcript → verdict on the lead.
- [x] **Free Ask AI, Hinglish transcripts, contacts file** (2026-12-10): tested locally with the real Groq API (8 questions: 7 answered,
      1 hit the free per-minute limit; Hindi → Hinglish; a synthetic English call stays English) and a mock Drive (.vcf matching, personal
      contacts stay out of the database). Unit 26/26, smoke test passed, 375px checked. **Not tested:** a real phone's .vcf, a new real
      Hindi call through the whole path. Not deployed yet.
- [x] **Recordings matched by the Call button time** (2026-12-10): mock Drive e2e 11/11, unit 27/27, smoke test passed, button checked at
      375px. **Not tested:** a real phone. Unknown: whether Samsung writes the START or END time of the call in the file name. If it is
      the end, only contacts whose name fits the lead match (others wait for Choose Lead). Check with the first real call. Not deployed yet.
- [x] **Admin Hot/Warm/Cold limits, faster app, UI pass** (2026-12-10): limits tested through the API (bad values 400, caller 403, list/home/
      reports/Ask AI/MCP use them); 17 screens without sideways scroll at 320/375/768/1024 px, light + dark; production mode checked locally.
      Live finding: Hostinger's CDN rewrites /js and /css to `max-age=604800`, so old screens stayed up to 7 days after a deploy; versioned
      addresses fix that. Live since 2026-12-10 (`dfaf07f`): `/v/<hash>/` served, CDN HIT, 12 screens open without errors.
- [x] **Due now, skipped-call delete, Ask AI layout** (2026-12-10): Today's "Due now" = follow-ups due + leads tried but not reached
      (`view=due`: stage attempted, last outcome no answer/busy/switched off, or Call button pressed 10+ min ago without a recording), also for
      attempted leads with a later call-back date; Home and the tab badge use the same list. Tested with made-up data and the real Groq key.
      Live check of `7b62a65` done (2026-12-10): right files served, screens open, filters keep the scroll, owner used the delete, Ask AI layout right.
- [x] **Security Log keep time** (2026-12-12, owner asked): admin picks Always / 30 / 60 / 90 / 180 days / 1 year in Settings → Security Log
  (web and app). `src/services/audit-retention.js`, `GET/PUT /api/audit/settings` (admin, zod, logged), hourly cleanup in `server.js`.
  Shortest is 30 days so nobody can wipe their own traces. Default Always. Not yet run on real MySQL; needs a deploy to Hostinger.
- [x] **Android app 2.3**: the keep-time choice (hidden until the CRM offers it), greeting with date that follows the phone clock, skeleton rows while loading.
- [x] **Android app 2.2** (2026-12-12): transcripts, AI review and history notes only in Roman letters (the CRM's Hinglish version; Hindi or Urdu
  script still waiting for it is converted on the phone, Urdu roughly). Lead page shows its recordings near the top with summary and Listen. Glass look
  (see-through cards on a soft colour background). Open: iPhone app needs a Mac.
- [x] **Android app 2.1** (2026-12-12): Dialer is its own tab; the app never shows the CRM address (built in at build time; login has no address field,
  Settings and the Claude connector page show none). All buttons and the Admin, Manager and Caller views checked on the emulator with made-up data.
- [x] **Android app 2.0 "Sales Pipeline"** (`android/`, 2026-12-12): owner wants it like the web, without Drive. Same 6 tabs and all pages of the web
  (Home, Today, Leads, Reports, Ask AI, Settings; recordings, import, export, campaigns, team, connector, password, score levels, recording setup,
  reset email, security log, deletes), own colours and logo, light/dark switch. Checked on an emulator with made-up data only, **not** on the live CRM or a real phone.
- [x] **Sales Dialer 1.0, full Android app** (`android/`, 2026-12-11): own UI, **English only** (owner), no Drive, no folder picker, no WebView. Login,
      Home, leads, lead page (stage, owner, follow-up, note, WhatsApp), SIM calling, sending queue, unknown numbers, result sheet, transcript, Ask AI, reports,
      phone check, sign out. Uses only the existing API; the web project was not changed. APK: `deploy/sales-dialer-1.0*.apk` (git-ignored, signed).
      Tested on an Android 14 emulator against a **mock CRM with made-up data** (Docker did not start, so not against the real server): sign-in right
      and wrong, call → phone's file → CRM with the same bytes, a lost server answer for a recording and for a result → still one entry, offline +
      app killed → goes on by itself, unknown number → new lead → sent, caller role.
- [ ] **Open for the app:** (1) both voices on real phones: ask the owner for Phone check → Share report; (2) first sign-in and upload against the live
      CRM; (3) own recorder + .m4a packing + upload worked on the emulator,
      but its sound there is artificial: voice quality is unknown until a real phone is tried; (4) `/api/calls/*` is admin/manager only, so a **Caller's
      recordings cannot be sent** and the app asks for the result instead. **Owner decided 2026-12-11:
      telecallers get the Manager role** (set by the owner in Team & Access), no web change;
      (5) transcript and AI summary come from the server in Hinglish; (6) incoming calls and calls made in another dialer are not followed.

Next (in priority order):
1. Deploy to Hostinger (follow `docs/DEPLOY_HOSTINGER.md`), create admin, import the 3 tabs, add telecallers.
2. Connect Claude Desktop for the boss using a token (Settings → Claude Connector).
3. **OAuth 2.1 for the MCP endpoint** so it can be added as a *custom connector* on claude.ai (web/mobile) for the whole team — today it works with Claude Desktop (via `mcp-remote`) and Claude Code (Bearer header).
4. **Meta Lead Ads webhook** → leads arrive automatically (needs Meta Business app + page access token).
5. WhatsApp templates / click-to-WhatsApp with pre-filled message per campaign.
6. Per-campaign custom stages (the `campaigns.settings` JSON column is reserved for this).
7. **Owner's next step:** upload the new zip to Hostinger with `SETTINGS_SECRET`, `GROQ_API_KEY`,
   then connect Drive + company number on the live setup page; later switch to the company SIM/Gmail with
   docs/COMPANY_SETUP.md.
   **Call recordings — go live (no PC):** set `SETTINGS_SECRET` on Hostinger, then Call Recording
   Setup: connect the Drive folder (service account, see docs/DEPLOY_HOSTINGER.md), paste the Groq key, add the
   company number; set up each phone (steps on the page). Test with 2–3 real calls: check the phone's file names match
   `parseRecordingName` (add a pattern + unit test if not) and that the format is one Groq accepts (m4a/mp3/wav/ogg —
   not amr/3gp). Check 5–10 real Hinglish verdicts. The worker PC (Whisper + Ollama) remains an optional fallback.
8. **Own Android helper app** (optional, later): would replace Autosync + Google Drive with a direct upload to
   `/worker/upload`-style endpoint per phone. iPhone cannot record calls through apps.
9. **WhatsApp** on the same company number (owner's plan): WhatsApp Business API / Cloud API → messages logged as activities.

Known limitations:
- Auto-assign handles 200 leads per tap.
- Reports group by ad/adset/platform; no spend/CPL yet (needs Meta Ads API).
- Reset emails need a mailbox connected in Settings → Password Reset Email (Gmail App Password or Hostinger Email).
- Call recordings: phones store recordings in brand-specific places and names; numbers saved only as a contact name
  (no digits in the file name) cannot be matched automatically — link them by hand or type the number on upload.
- The worker processes one recording at a time; run a second copy on another machine for more throughput.
- Online AI (Groq free plan): 25 MB per file, no amr/3gp, daily limits (the queue pauses and continues by itself).
  Drive fetch looks back 7 days only; if the server was off longer, older files are not taken.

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
- **2026-12-09** — **Call recordings (Option A: Android phone + SIM with auto call recording; owner's number now,
  company SIM later; WhatsApp later).** Migration 2 (`app_settings`, `call_recordings`); `src/services/calls.js`,
  `src/services/call-analysis.js` (Claude structured output, no tools), `src/routes/calls.js` (`/api/calls/*`),
  `src/routes/worker.js` (`/worker/*`, `crmw_` key), background sweep (2 min) + audio cleanup (hourly) in `server.js`;
  `logActivity` now stores `meta` and returns `activityId`. Python worker `worker/transcribe.py` (faster-whisper;
  pins `av<16`; CPU default with GPU→CPU fallback). UI: Settings → Call Recordings / Call Recording Setup, recording
  detail, recordings on the lead page. New env `RECORDINGS_DIR`. Docs: worker/README.md, deploy guide, user guide.
- **2026-12-09** — **Auto-fetch for call recordings** (owner: "upload nahi, khud fetch kare"). `POST /worker/upload`
  (worker key), migration 3 (`call_recordings.source`), setting `auto_only_leads` (drop personal calls), worker
  `WATCH_DIR` / `WATCH_SINCE` folder-watch mode, "Auto" chip, setup steps + toggle on Call Recording Setup, UTF-8
  upload file names. Auto calls are logged as the lead's owner.
- **2026-12-09** — **Local AI verdict (Ollama, no API key)** — owner does not want a paid key: the worker PC runs the
  verdict with Ollama (`OLLAMA_MODEL`, default `qwen2.5:7b`). Migration 4 (`call_recordings.ai_attempts`); setting
  `ai_engine` (auto/local/claude) on the setup page; `/worker/next-analysis`, `/worker/recordings/:id/analysis`,
  `/analysis-fail`; prompt + JSON schema built server-side, answer zod-validated; activity `via 'local_ai'`; review
  footer shows which AI wrote it. Worker v1.1. Only the worker PC installs anything; the team just uses the website.
- **2026-12-09** — Local AI prompt states the 0–100 interest scale (qwen2.5:7b once answered on a 1–5 scale).
  Auto-fetch verified end-to-end through a real Google Drive for desktop folder.
- **2026-12-10** — **Call recordings without any PC (owner: "phone ya PC mein koi setup nahi").** The CRM server reads
  the Google Drive folder itself (service account, `src/services/google-drive.js`, migration 5 `drive_files`) and gets
  the transcript + verdict from the free Groq online AI (`src/services/online-ai.js`); pipeline in
  `src/services/call-pipeline.js` (every 2 min + "Check now"). Settings `transcribe_by` (auto/online/worker),
  `stt_language`, `ai_engine` gains `online`. Admin-pasted keys stored encrypted (`src/services/secrets.js`,
  `SETTINGS_SECRET`). Routes `PUT/DELETE /api/calls/drive`, `PUT/DELETE /api/calls/online-key`, `POST /api/calls/check-now`.
  Setup page: Drive folder + Online AI sections at the top, phone steps, worker marked optional; "Drive" chip.
  `/worker/next` returns 204 while transcription is online.
- **2026-12-10** — Real Google Drive (service account) + Groq tested from the local CRM. Call Recording Setup page
  simplified (status card, 3 numbered steps, advanced settings hidden). `docs/COMPANY_SETUP.md`: steps to move to the
  company SIM + company Gmail later.
- **2026-12-10** — Fixed the Import Leads screen (file picker did not open); the file is now checked as soon as it is
  chosen. New "Add Lead" sheet on Leads (`createLead`, `POST /api/leads`, default campaign "Added by hand"). Recordings
  folder defaults to `~/crm-recordings` in production and a bad `RECORDINGS_DIR` no longer stops the app at start.
- **2026-12-10** — Drive calls saved under a contact name are no longer dropped silently: admins pick the lead on Call
  Recordings. Skipped calls are re-checked when their number becomes a lead. Transcription: removed the Whisper prompt
  (it was echoed as a fake transcript), drop invented segments, new rule verdict *unclear*.
- **2026-12-10** — Admin-only permanent deletes (`src/services/cleanup.js`; `DELETE /api/leads/:id`, `/campaigns/:id`,
  `/users/:id`, `POST /api/data/delete-all`), all audited; `drive_files` rows stay so deleted calls are not fetched
  again. Smoke test cleans up after itself. `docs/COMPANY_SETUP.md` rewritten from the real phone setup.
- **2026-12-10** — **Admin login from env + forgot password.** `src/services/admin-login.js` (`ADMIN_LOGIN`, `ADMIN_PASSWORD`),
  `src/services/mailer.js` (nodemailer; Gmail / Hostinger), `src/services/password-reset.js`, migration 6 (`password_resets`,
  `users.temp_password`). Routes `POST /api/auth/forgot`, `POST /api/auth/reset`, `GET/PUT/DELETE /api/mail` (admin).
  UI: Forgot password on the sign-in page, `#/reset/<token>`, Settings → Password Reset Email. Live site moved to the
  `kind-saddlebrown-grasshopper-03` Hostinger domain.
- **2026-12-10** — **Remembered contacts:** migration 7 (`contact_links`), `contactKey`/`rememberContact`/`listContacts`/
  `forgetContact` in `src/services/calls.js`, `match_status='contact'`, `DELETE /api/calls/contacts/:id` (admin). Only calls
  arriving after the choice are taken; older skipped ones may be personal and stay. Lead picker also tries single words of
  the contact name. Importer: `findHeaderRow`. New `docs/TELECALLER_SCRIPT.md`.
- **2026-12-10** — **Free Ask AI** on Groq when there is no Claude key (`assistant-online.js`). **Hinglish transcripts**: migration 8
  (`transcript_original`, `roman_tries`), `romanizeTranscript`/`romanizeQueue`, Original/Hinglish switch on the recording. **Contacts
  file**: `.vcf` in the Drive folder matches contact-named calls by number (`phone-contacts.js`). `tests/hinglish.test.js`.
- **2026-12-10** — **Call button time matching:** migration 9 (`call_taps`), `recordCallTap`/`pickTap`/`findLeadByTap`/`learnContact` in
  `src/services/calls.js`, `POST /api/leads/:id/call-tap`, `keepalive` option in `public/js/api.js`. Contacts file is now optional.
  Gemini's free API was considered for Ask AI and not used: its terms allow people to read unpaid input and say not to send personal data.
- **2026-12-10** — **Hot/Warm/Cold limits** for admins (`src/services/score-levels.js`, `GET/PUT /api/score-levels`, `#/settings/scores`, audited);
  never hard-code 70/50 again, use `scoreLevels()` / `state.meta.scoreLevels`. **Speed:** versioned static files (`src/static-app.js`), meta comes
  with `/auth/me`, parallel queries, list queries without form answers, page stays until the next is ready, back keeps the scroll position.
  **UI:** two-column lead page and extra list columns on wide screens, larger touch targets, small-phone and tablet rules, sheets close on navigation.
- **2026-12-10** — Owner feedback round: **delete** for "Calls not linked to a lead" (`POST /api/calls/skipped/dismiss`, admin, audited; only marks
  `drive_files.status = 'dismissed'`, Drive is read-only). Call Recordings filters change the list **in place** (`replaceHash()` in `app.js`; use it for
  filters instead of `navigate()`, which loads the page again and scrolls to the top). New list view `due` and tool `contact_log` ("kis kis se baat hui").
  **Ask AI**: always Hinglish, never Devanagari (prompt + `romanizeTranscript` as a safety net), fixed layout (`LAYOUT` in `assistant.js`, drawn by
  `public/js/answer.js` + `ask.js`), tool times already in India time (`localTimes`). No new environment variables, no new migration.
- **2026-12-11** — **Sales Dialer** Android test app in `android/` (Kotlin, Compose; README there). Own recorder = a small program started as the
  phone's shell user through wireless debugging, reached over 127.0.0.1 with an HMAC handshake. Build tools and signing key are in `C:\Android`
  (back up `C:\Android\keys`). `.gitattributes` keeps `android/` out of the Hostinger zip. No change to the web app.
- **2026-12-11** — **Sales Dialer 1.0**: the test app became the full app (see §7 and `android/README.md`). One call = one entry: `core/Outbox.kt`
  decides between recording OR typed result; uploads are repeated byte for byte (server dedupes by hash), results are checked in the lead's
  history before a second try. Session encrypted with an Android Keystore key, password never stored. Live address is read at build time from
  `C:/Android/keys/app.properties` (not in git). No change to the web app.
- **2026-12-12** — **Android app 2.0**: name on the phone is now "Sales Pipeline" (package unchanged, so it installs over 1.0). UI follows the web on the
  owner's wish, only colours differ. New: `ui/WorkScreens.kt`, `ui/SettingsScreens.kt`; `CrmApi.get/items/write/upload/exportLeads`. Release builds are
  shrunk by R8 and hold only ARM code (7 MB). No change to the web app.
- **2026-12-12** — **Android app 2.1**: Dialer tab, no CRM address anywhere in the app (owner). No change to the web app.
- **2026-12-12** — **Android app 2.2**: Roman-letter transcripts (`roman()` in `ui/Theme.kt`), recordings on the lead page, calmer call button, glass look. No change to the web app.
- **2026-12-12** — **Security Log keep time** chosen by admin (web + server + app 2.3); app greeting with date, skeleton loading.
- **2026-12-12** — **App moved to its own repo** (owner): `android/` is now its own git repo, `Sales-CRM-APP` (history kept), and this repo ignores it.
  Also fixed: the app's `data/` folder had never been committed because this repo ignores `data/`. Commit app changes inside `android/`.
