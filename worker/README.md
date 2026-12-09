# Call recording transcription worker

`transcribe.py` turns uploaded call recordings into text with **Whisper running on your own
computer** ([faster-whisper](https://github.com/SYSTRAN/faster-whisper)). No paid speech API and no
API key are needed. The CRM then makes the AI verdict and logs the call on the lead.

```
Phone (auto call recording) ──upload──▶ CRM (Hostinger) ◀──polls── this worker (office PC / VPS)
                                         │                         downloads audio → Whisper → text
                                         └── Claude verdict → lead history + follow-up
```

Hostinger web hosting cannot run Whisper. Run the worker on any **always-on** machine:
an office PC or laptop that stays on, or a small VPS (4 GB RAM is enough for `small`).
It only makes outgoing HTTPS calls to the CRM, so no ports, router changes or public IP are needed.

## Auto-fetch: recordings reach the CRM by themselves

No manual upload: the phone syncs its call-recording folder to Google Drive, Google Drive for desktop brings it to
the worker PC, and the worker sends every new recording to the CRM.

```
Phone call ─▶ phone records it ─▶ Autosync/FolderSync ─▶ Google Drive ─▶ Drive for desktop (worker PC)
           ─▶ transcribe.py (WATCH_DIR) ─▶ CRM: match lead ─▶ Whisper text ─▶ Claude verdict ─▶ lead history
```

1. **Phone** (Samsung / Xiaomi / Redmi / Realme / Oppo / OnePlus): Phone app → Settings → **Call recording → Always**.
   Phones with the Google Phone app (Pixel, Motorola, Nokia) keep recordings inside the app — they cannot be synced.
2. **Phone:** install **Autosync for Google Drive** (or FolderSync). New pair: local folder = the call recordings folder
   (Samsung: `Recordings/Call`, Xiaomi: `MIUI/sound_recorder/call_rec`, others: search for "call" in Files),
   remote = a Drive folder such as `CallRecordings`, mode **upload only**, sync instantly, allow mobile data,
   turn off battery optimisation for the app.
3. **Worker PC:** install **Google Drive for desktop**, sign in with the same Google account, choose **Mirror files**.
4. In `worker/.env` set `WATCH_DIR` to that folder, e.g. `WATCH_DIR=G:\My Drive\CallRecordings`, then run the worker.

Details:
- Only recordings changed **after the worker's first run** are sent (old personal history is never uploaded).
  Set `WATCH_SINCE=YYYY-MM-DD` to send older ones too.
- With **Only lead calls** on (CRM → Settings → Call Recording Setup, default on), a recording whose number is not on
  any lead (family, friends, personal calls) is **deleted by the CRM at once and never stored**.
- Do not save leads as phone contacts: many phones then write the contact *name* instead of the number in the file
  name, and the CRM cannot match it.
- A file must be unchanged for 30 seconds before it is sent (so half-synced files are skipped). Sent files are
  remembered in `worker/.watch-state.json`; deleting that file makes the worker check everything again (the CRM
  ignores duplicates).

## Setup (Windows)

1. Install Python 3.10+ from python.org (tick "Add Python to PATH").
2. In this `worker` folder:
   ```powershell
   python -m venv .venv
   .venv\Scripts\activate
   pip install -r requirements.txt
   copy .env.example .env
   ```
3. In the CRM: **Settings → Call Recording Setup → Create Worker Key**. Copy the two lines it shows
   (`CRM_URL=…` and `WORKER_KEY=…`) into `worker\.env`.
4. Test: `python transcribe.py --once` (the first run downloads the Whisper model once: `small` ≈ 500 MB).
5. Keep it running: `python transcribe.py`. To start it with Windows, create a Task Scheduler task
   "At log on" → program `C:\path\to\worker\.venv\Scripts\python.exe`, arguments `transcribe.py`,
   start in `C:\path\to\worker`.

## Setup (Linux VPS)

```bash
sudo apt install python3-venv
cd worker && python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt && cp .env.example .env && nano .env
python transcribe.py --once
```

Run it as a service (`/etc/systemd/system/crm-worker.service`):

```ini
[Unit]
Description=CRM call transcription worker
After=network-online.target

[Service]
WorkingDirectory=/opt/crm/worker
ExecStart=/opt/crm/worker/.venv/bin/python transcribe.py
Restart=always
User=crm

[Install]
WantedBy=multi-user.target
```

`sudo systemctl enable --now crm-worker` · logs: `journalctl -u crm-worker -f`

## Choosing the model

| WHISPER_MODEL | RAM | Speed on a normal CPU (5-min call) | Hindi / Hinglish quality |
|---|---|---|---|
| `base` | 1 GB | ~30 s | rough |
| `small` (default) | 2 GB | ~1–2 min | OK |
| `medium` | 5 GB | ~4–6 min | good |
| `large-v3` | 10 GB / GPU | GPU recommended | best |

Start with `small`; switch to `medium` if the transcripts miss too much. With an NVIDIA GPU set
`WHISPER_DEVICE=cuda` and use `large-v3`. `WHISPER_LANGUAGE=hi` can help when most calls are Hindi.

## Notes

- The worker key can only fetch queued recordings and send transcripts back. It cannot read leads.
  Creating a new key in the CRM disables the old one.
- A recording that fails is retried up to 3 times, then shown as **Failed** in the CRM with the error
  (press Retry there).
- Phone audio formats (m4a, mp3, amr, 3gp, ogg, wav…) are decoded by the bundled FFmpeg libraries;
  nothing else needs installing.
