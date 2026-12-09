# Sales Pipeline CRM

Company CRM for ad-campaign leads with an iPhone-style mobile web app and a **Claude MCP connector**
(ask Claude about your pipeline, plan calls, log activities), plus an in-app **Ask AI** chat
(set `ANTHROPIC_API_KEY` to turn it on).

**Call recordings:** upload phone call recordings → matched to leads by number → transcribed by our own
Whisper worker ([worker/README.md](worker/README.md), no paid speech API) → AI verdict (hot / follow up /
not interested) by a free local model (Ollama on the worker PC) or Claude → logged on the lead.

- **Start here:** [HANDOFF.md](HANDOFF.md) — goal, architecture, security, status, and the prompt for new agents.
- **Deploy:** [docs/DEPLOY_HOSTINGER.md](docs/DEPLOY_HOSTINGER.md)

```bash
npm install && cp .env.example .env   # edit DB settings
npm run migrate && npm run create-admin -- --email you@company.com --name "You"
npm run dev                           # http://localhost:3000
npm test
```
