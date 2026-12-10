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
   SETTINGS_SECRET=<32+ random characters>    # encrypts keys pasted in the app; set once, never change
   GROQ_API_KEY=<key>                         # free online AI for call recordings
   ```
   Do **not** set `PORT` unless Hostinger asks — it provides one.
5. Attach a (sub)domain, e.g. `crm.yourdomain.com`, and make sure **SSL is active** (hPanel → Security → SSL).
6. Deploy / Start.

### 3. First admin
- **Easiest:** set `ADMIN_LOGIN` (email or username) and `ADMIN_PASSWORD` (8+ characters, letters + numbers; write it in
  `"quotes"` if it contains `#`) in the environment variables and redeploy/restart. Sign in, then change the password in
  Settings → Change Password. Redeploys never overwrite a password changed in the app.
- **Locked out later?** Put a *different* `ADMIN_PASSWORD` and restart: that login works again with it.
- **Forgot password by email:** Settings → Password Reset Email → Gmail address + App Password → *Save & Send Test Email*.
  All reset links go to that one admin inbox. `APP_ORIGIN` must be the live address, because the links use it.

Other ways:
- Open `https://crm.yourdomain.com` → it shows **Create Admin** → enter the `SETUP_TOKEN`, your name, email, password.
- Then **remove `SETUP_TOKEN`** from the environment and restart. (Setup is also impossible once any user exists.)
- Alternative with SSH: `npm run create-admin -- --email you@company.com --name "Your Name"`
  (a plain username such as `--email admin` also works). In production the password must be 10+ characters
  with letters and numbers.

### 4. Import leads
- In Google Sheets: **File → Download → Microsoft Excel (.xlsx)** (keeps all monthly tabs).
- CRM → Settings → **Import Leads** → choose file → campaign → **Import** (the file is checked
  as soon as you choose it). One lead by hand: Leads → **+**.
- Re-importing the same file later is safe (existing leads are skipped), so you can import a fresh export every week.

- Start over: Settings → **Delete All Leads & Calls** (admin, type `DELETE`). Leads are in the database, never in the zip.

### 4b. Update to a new version
1. Upload the new `deploy/sales-crm.zip` to the same Node.js app (entry file `server.js`). Leads, team and settings are
   in MySQL and stay; new tables are created on start.
2. Add any new environment variables, then **Restart**. Hard-refresh the browser (Ctrl+F5).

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

## Call recordings (no PC needed)
Phones sync recordings into a Google Drive folder; the CRM on Hostinger takes them from there every 2 minutes and
gets the transcript + verdict from the free **Groq** online AI. Nothing runs on any PC.
1. Add `SETTINGS_SECRET=<32+ random chars>` to the environment (encrypts the keys pasted below; if it is missing the
   DB password is used — changing either later means pasting the keys again). Audio is kept in
   `~/crm-recordings` (outside the app folder, so redeploys keep it); set `RECORDINGS_DIR` only to use another folder.
2. **Google Drive** (one time): console.cloud.google.com → new project → APIs & Services → enable **Google Drive API**
   → IAM → Service accounts → Create → open it → Keys → Add key → JSON (downloads a file). In Google Drive, create the
   folder (e.g. **Client Calls**) and **Share** it with the service account's email as **Viewer**.
   CRM → Settings → **Call Recording Setup** → 1 · Google Drive folder → choose the JSON file, paste the folder link →
   **Connect Drive**. The CRM can read only that folder (read-only scope).
3. **Online AI**: console.groq.com → sign in → API Keys → Create → paste it in 2 · Online AI → **Save Key** (or set
   `GROQ_API_KEY` in the environment). Free plan: 25 MB per file, daily limits; when the limit is hit the CRM waits
   and continues by itself. Audio and transcripts are sent to Groq.
4. Add the company calling number(s). Keep *Transcript* and *AI verdict* on **Auto** (= Online AI once the key is set).
5. Each sales phone: see the steps at the bottom of the setup page (call recording **Always** + Autosync → the folder).
6. Optional — own PC instead of Groq: set Transcript = Worker PC and follow `worker/README.md` (Whisper + Ollama).
   Or set `ANTHROPIC_API_KEY` and choose Claude for the verdict (paid).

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
