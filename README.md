# Sales Pipeline CRM

Company CRM for ad-campaign leads with an iPhone-style mobile web app and a **Claude MCP connector**
(ask Claude about your pipeline, plan calls, log activities), plus an in-app **Ask AI** chat
(set `ANTHROPIC_API_KEY` to turn it on).

**Call recordings:** phones sync recordings to a Google Drive folder → the CRM takes new ones every 2 min →
matched to leads by number → transcript + AI verdict (hot / follow up / not interested) by the free Groq online AI
from the server (no PC) → logged on the lead. Alternatives: own Whisper + Ollama worker
([worker/README.md](worker/README.md)) or Claude. Manual upload still works.

- **Start here:** [HANDOFF.md](HANDOFF.md) — goal, architecture, security, status, and the prompt for new agents.
- **Deploy:** [docs/DEPLOY_HOSTINGER.md](docs/DEPLOY_HOSTINGER.md)

```bash
npm install && cp .env.example .env   # edit DB settings
npm run migrate && npm run create-admin -- --email you@company.com --name "You"
npm run dev                           # http://localhost:3000
npm test
```
