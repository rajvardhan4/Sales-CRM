# Deploying on Hostinger

The app is one Node.js process (`server.js`) + one MySQL database. It creates/updates its own tables on start.
Hostinger panel labels change from time to time — if a button is named slightly differently, look for the closest match.

## Option A — Hostinger Web Hosting with Node.js (Business / Cloud plans)

### 1. Create the database
1. hPanel → **Databases → MySQL Databases**.
2. Create a database + user with a **strong password** (20+ random chars). Note the full names Hostinger gives
   (e.g. `u123456789_crm`) and the **host** shown in the panel (often `localhost` for apps on the same plan).

### 2. Create the Node.js app
1. hPanel → **Websites → Add website → Node.js app** (or **Node.js** in the site's menu).
2. Choose **upload files** (zip) or **connect GitHub repository**.
   - If zipping: zip the project **without** `node_modules`, `.env` and any lead exports.
3. Settings:
   - Node version: **20 or newer** (22 LTS recommended)
   - Entry file: **`server.js`**
   - Build / install command: `npm install --omit=dev` (or leave default `npm install`)
   - Start command: `npm start`
4. **Environment variables** (same names as `.env.example`):
   ```
   NODE_ENV=production
   APP_ORIGIN=https://crm.yourdomain.com      # exact public URL, no trailing slash
   TRUST_PROXY=1
   DB_HOST=localhost                          # as shown in hPanel
   DB_PORT=3306
   DB_USER=u123456789_crm
   DB_PASSWORD=********
   DB_NAME=u123456789_crm
   SETUP_TOKEN=<32 random characters>         # only for first admin, remove afterwards
   ANTHROPIC_API_KEY=<key>                    # optional: turns on the in-app "Ask AI" chat
   RECORDINGS_DIR=/home/<user>/crm-recordings  # call recordings, OUTSIDE the app folder so redeploys keep them
   ```
   Do **not** set `PORT` unless Hostinger asks — it provides one.
5. Attach a (sub)domain, e.g. `crm.yourdomain.com`, and make sure **SSL is active** (hPanel → Security → SSL).
6. Deploy / Start.

### 3. First admin
- Open `https://crm.yourdomain.com` → it shows **Create Admin** → enter the `SETUP_TOKEN`, your name, email, password.
- Then **remove `SETUP_TOKEN`** from the environment and restart. (Setup is also impossible once any user exists.)
- Alternative with SSH: `npm run create-admin -- --email you@company.com --name "Your Name"`
  (a plain username such as `--email admin` also works). In production the password must be 10+ characters
  with letters and numbers.

### 4. Import leads
- In Google Sheets: **File → Download → Microsoft Excel (.xlsx)** (keeps all monthly tabs).
- CRM → Settings → **Import Leads** → choose file → campaign name → **Check File** → **Import**.
- Re-importing the same file later is safe (existing leads are skipped), so you can import a fresh export every week.

### 5. Add the team
Settings → **Team & Access** → `+` → name, email, role (Caller / Manager / Admin), temporary password.
Then **Auto-assign leads** on the same screen to distribute unassigned leads.

## Option B — Hostinger VPS
```bash
# Ubuntu VPS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs nginx mysql-server
sudo mysql -e "CREATE DATABASE crm CHARACTER SET utf8mb4; CREATE USER 'crm'@'localhost' IDENTIFIED BY '<strong>'; GRANT ALL ON crm.* TO 'crm'@'localhost';"
git clone <repo> /srv/crm && cd /srv/crm && npm ci --omit=dev && cp .env.example .env && nano .env
npm run create-admin -- --email you@company.com --name "You"
sudo npm i -g pm2 && pm2 start server.js --name crm && pm2 save && pm2 startup
```
nginx site (then `certbot --nginx` for HTTPS):
```nginx
server {
  server_name crm.yourdomain.com;
  client_max_body_size 10m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

## Call recordings (transcription worker)
The website stores recordings; speech-to-text runs on **your own always-on PC or a VPS** with `worker/transcribe.py`
(free Whisper, no API key). Hostinger web hosting cannot run it.
1. CRM → Settings → **Call Recording Setup**: add the company calling number(s), then **Create Worker Key**.
2. On the PC/VPS follow `worker/README.md` (install Python, `pip install -r requirements.txt`, paste the key in `worker/.env`).
3. AI verdict: install Ollama on the same PC and `ollama pull qwen2.5:7b` (free, no API key — see `worker/README.md`),
   and keep **AI verdict = Local AI** (or Auto) in Call Recording Setup. Or set `ANTHROPIC_API_KEY` on Hostinger and
   choose Claude (paid, better Hinglish).
4. Hostinger may cap upload size; recordings are usually 1–10 MB, which is fine.

## Connect Claude
1. CRM → Settings → **Claude Connector** → **Create Access Token** (each person creates their own).
2. **Claude Desktop:** Settings → Developer → Edit Config → paste the JSON shown in the CRM → restart Claude.
   (Needs Node.js on that computer because it uses `npx mcp-remote`.)
3. **Claude Code:** run the `claude mcp add …` command shown in the CRM.
4. Try: *"Use the sales pipeline: how many leads have we contacted this month and who should I call first today?"*

## Checks after deploy
- `https://crm.yourdomain.com/healthz` → `{"ok":true}`
- Login works, the cookie is `__Host-crm_sid` (Secure, HttpOnly).
- Hostinger restarts: the app re-runs migrations automatically on start (safe).

## Backups
Enable Hostinger's daily backups, and periodically export the database (hPanel → phpMyAdmin → Export).
The DB contains customer personal data: only admins should have hPanel access.
