#!/usr/bin/env python3
"""
Sales Pipeline CRM — call recording transcription worker.

Runs on any always-on computer (office PC, laptop, or a VPS) — NOT on Hostinger web hosting.
It asks the CRM for the next uploaded call recording, turns speech into text with Whisper
(faster-whisper, runs fully on this machine: no paid speech API, no API key), and sends the
transcript back.

Local AI verdict (no API key): with Ollama installed on this PC (https://ollama.com) the worker also
writes the verdict (hot / follow up / not interested, summary, next step) with a free local model and
sends it to the CRM, which logs the call on the lead. Set OLLAMA_MODEL (default qwen2.5:7b) and run
"ollama pull qwen2.5:7b" once. If the CRM is set to use Claude instead, the worker only transcribes.

Setup (once):
    python -m venv .venv
    .venv\\Scripts\\activate            (Windows)   |   source .venv/bin/activate   (Linux/Mac)
    pip install -r requirements.txt
    copy .env.example .env  → fill CRM_URL and WORKER_KEY (CRM → Settings → Call Recording)

Run:
    python transcribe.py            keep running, check every POLL_SECONDS
    python transcribe.py --once     do one round (upload new files + one recording) and exit — for testing

Auto-fetch (no manual upload): set WATCH_DIR to the folder where the phone's call recordings arrive
(e.g. phone → Autosync / FolderSync → Google Drive → "Google Drive for desktop" folder on this PC).
New recordings there are sent to the CRM automatically. Calls whose number is not on any lead
(personal calls) are dropped by the CRM and never stored.
"""
import argparse
import mimetypes
import uuid
import json
import os
import platform
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

VERSION = "1.1"
HERE = Path(__file__).resolve().parent


def load_env_file(path: Path) -> None:
    """Minimal .env reader (KEY=value lines). Real environment variables win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env_file(HERE / ".env")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")  # harmless Windows cache warning

CRM_URL = os.environ.get("CRM_URL", "").rstrip("/")
WORKER_KEY = os.environ.get("WORKER_KEY", "")
MODEL = os.environ.get("WHISPER_MODEL", "small")          # tiny / base / small / medium / large-v3
LANGUAGE = os.environ.get("WHISPER_LANGUAGE", "") or None  # "hi", "en" … empty = auto-detect
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")           # cpu / cuda (NVIDIA GPU) / auto
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "default")  # default / int8 / float16
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "20"))
# Auto-fetch: folder(s) to watch, separated by ";". Empty = off.
WATCH_DIRS = [Path(p.strip()).expanduser() for p in os.environ.get("WATCH_DIR", "").split(";") if p.strip()]
# Only files changed on/after this date (YYYY-MM-DD) are sent. Empty = from the first time the worker ran.
WATCH_SINCE = os.environ.get("WATCH_SINCE", "").strip()
STATE_FILE = HERE / ".watch-state.json"
AUDIO_EXT = {".mp3", ".m4a", ".mp4", ".aac", ".wav", ".amr", ".awb", ".ogg", ".opus", ".oga", ".3gp", ".3gpp", ".flac", ".webm"}
MAX_BYTES = 60 * 1024 * 1024
SETTLE_SECONDS = 30  # a file must be unchanged this long (still syncing otherwise)
# Words that help Whisper spell your business terms right (brand names, products, cities).
PROMPT = os.environ.get("WHISPER_PROMPT", "Sales call in Hindi and English. Namaste, haan ji, website, WhatsApp, price, budget.")

# Local AI verdict with Ollama (https://ollama.com). OLLAMA_MODEL=off → this PC only transcribes.
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434").rstrip("/")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5:7b").strip()
OLLAMA_NUM_CTX = int(os.environ.get("OLLAMA_NUM_CTX", "8192"))
LOCAL_AI = OLLAMA_MODEL.lower() not in ("", "off", "none", "0", "false")
OLLAMA_RECHECK_SECONDS = 300

HEADERS = {
    "Authorization": f"Bearer {WORKER_KEY}",
    "User-Agent": f"crm-transcribe/{VERSION}",
    "X-Worker-Info": f"v{VERSION} {platform.node()[:40]} {MODEL}",
}


def log(*args) -> None:
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *args, flush=True)


def request(method: str, path: str, body=None, timeout=60):
    data = None
    headers = dict(HEADERS)
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(CRM_URL + path, data=data, method=method, headers=headers)
    return urllib.request.urlopen(req, timeout=timeout)


def download(path: str, dest: Path) -> None:
    with request("GET", path, timeout=300) as res, open(dest, "wb") as f:
        while True:
            chunk = res.read(1 << 16)
            if not chunk:
                break
            f.write(chunk)


# ---------------- auto-fetch (watch folder) ----------------
def load_state() -> dict:
    try:
        state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        state = {}
    state.setdefault("files", {})
    if WATCH_SINCE:
        state["since"] = time.mktime(time.strptime(WATCH_SINCE, "%Y-%m-%d"))
    state.setdefault("since", time.time())  # first run: only calls from now on, not the old history
    return state


def save_state(state: dict) -> None:
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state), encoding="utf-8")
    tmp.replace(STATE_FILE)


def upload_file(path: Path) -> dict:
    boundary = uuid.uuid4().hex
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    safe_name = path.name.replace('"', "").replace("\r", "").replace("\n", "")
    crlf = "\r\n"
    parts = [
        f'--{boundary}{crlf}Content-Disposition: form-data; name="modified"{crlf}{crlf}{int(path.stat().st_mtime * 1000)}{crlf}'.encode(),
        f'--{boundary}{crlf}Content-Disposition: form-data; name="file"; filename="{safe_name}"{crlf}Content-Type: {mime}{crlf}{crlf}'.encode("utf-8"),
        path.read_bytes(),
        f"{crlf}--{boundary}--{crlf}".encode(),
    ]
    headers = dict(HEADERS)
    headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    req = urllib.request.Request(CRM_URL + "/worker/upload", data=b"".join(parts), method="POST", headers=headers)
    with urllib.request.urlopen(req, timeout=300) as res:
        return json.loads(res.read().decode("utf-8"))


def scan_and_upload(state: dict, limit: int = 20) -> int:
    """Send new recordings from WATCH_DIR to the CRM. Returns how many were sent."""
    now = time.time()
    sent = 0
    for folder in WATCH_DIRS:
        if not folder.is_dir():
            log(f"WATCH_DIR not found: {folder}")
            continue
        for path in sorted(folder.rglob("*")):
            if sent >= limit:
                return sent
            if path.suffix.lower() not in AUDIO_EXT or not path.is_file():
                continue
            try:
                st = path.stat()
            except OSError:
                continue
            key = str(path)
            sig = f"{st.st_size}:{int(st.st_mtime)}"
            if state["files"].get(key) == sig or st.st_mtime < state["since"] or now - st.st_mtime < SETTLE_SECONDS:
                continue
            if st.st_size == 0 or st.st_size > MAX_BYTES:
                state["files"][key] = sig
                continue
            try:
                result = upload_file(path)
            except urllib.error.HTTPError as e:
                if e.code in (400, 413, 415):  # the CRM will never accept this file
                    log(f"Auto-fetch: {path.name} refused (HTTP {e.code})")
                    state["files"][key] = sig
                    save_state(state)
                    continue
                raise
            state["files"][key] = sig
            save_state(state)
            sent += 1
            status = result.get("status")
            if status == "created":
                lead = result.get("lead")
                log(f"Auto-fetch: {path.name} → {'lead #' + str(lead['id']) if lead else 'no lead (link it in the CRM)'}")
            elif status == "skipped":
                log(f"Auto-fetch: {path.name} skipped ({result.get('reason')})")
            elif status == "duplicate":
                log(f"Auto-fetch: {path.name} already in the CRM")
            else:
                log(f"Auto-fetch: {path.name} → {status}")
    return sent


_model = None
_device = DEVICE


def get_model():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel  # imported here so --help works without it

        log(f"Loading Whisper model '{MODEL}' on {_device} (first time downloads it once) …")
        _model = WhisperModel(MODEL, device=_device, compute_type=COMPUTE_TYPE)
        log("Model ready.")
    return _model


def is_gpu_library_error(e: Exception) -> bool:
    text = str(e).lower()
    return any(k in text for k in ("cublas", "cudnn", "cuda", "libcudart"))


def fmt_ts(seconds: float) -> str:
    m, s = divmod(int(seconds), 60)
    return f"{m:02d}:{s:02d}"


def transcribe(file: Path) -> dict:
    global _model, _device
    try:
        return _transcribe(file)
    except RuntimeError as e:
        # "auto" picked the GPU but its CUDA libraries are missing → use the CPU from now on.
        if _device != "cpu" and is_gpu_library_error(e):
            log(f"GPU not usable ({e}); switching to CPU.")
            _model, _device = None, "cpu"
            return _transcribe(file)
        raise


def _transcribe(file: Path) -> dict:
    segments, info = get_model().transcribe(
        str(file),
        language=LANGUAGE,
        vad_filter=True,               # skip silence / ringing
        beam_size=5,
        initial_prompt=PROMPT or None,
        condition_on_previous_text=False,  # fewer repeated-phrase loops on noisy phone audio
    )
    lines = []
    for seg in segments:
        text = seg.text.strip()
        if text:
            lines.append(f"[{fmt_ts(seg.start)}] {text}")
    return {
        "text": "\n".join(lines),
        "language": info.language,
        "duration_sec": round(float(info.duration or 0), 1),
    }


# ---------------- local AI verdict (Ollama) ----------------
_ollama = {"ok": False, "checked": 0.0, "said": ""}


def ollama_ready() -> bool:
    """Is Ollama running here with OLLAMA_MODEL pulled? Checked at most every few minutes."""
    if not LOCAL_AI:
        return False
    if _ollama["ok"] or time.time() - _ollama["checked"] < OLLAMA_RECHECK_SECONDS:
        return _ollama["ok"]
    _ollama["checked"] = time.time()
    try:
        with urllib.request.urlopen(OLLAMA_URL + "/api/tags", timeout=10) as res:
            names = {m.get("name", "") for m in json.loads(res.read().decode("utf-8")).get("models", [])}
        want = OLLAMA_MODEL if ":" in OLLAMA_MODEL else OLLAMA_MODEL + ":latest"
        ok = want in names
        msg = "" if ok else f"Local AI: model '{OLLAMA_MODEL}' is not in Ollama yet. Run: ollama pull {OLLAMA_MODEL}"
    except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as e:
        ok, msg = False, f"Local AI: Ollama is not running at {OLLAMA_URL} ({e}). Start Ollama, or set OLLAMA_MODEL=off."
    if ok and not _ollama["ok"]:
        log(f"Local AI ON: Ollama {OLLAMA_MODEL} writes the call verdicts")
    if msg and msg != _ollama["said"]:
        log(msg)
    _ollama.update(ok=ok, said=msg)
    HEADERS["X-Worker-Info"] = f"v{VERSION} {platform.node()[:40]} {MODEL}" + (f" + {OLLAMA_MODEL}" if ok else "")
    return ok


def ollama_chat(system: str, prompt: str, schema: dict) -> dict:
    body = {
        "model": OLLAMA_MODEL,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
        "format": schema,          # Ollama forces the answer into this JSON shape
        "stream": False,
        "keep_alive": "10m",
        "options": {"temperature": 0, "num_ctx": OLLAMA_NUM_CTX},
    }
    req = urllib.request.Request(
        OLLAMA_URL + "/api/chat", data=json.dumps(body).encode("utf-8"), method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=900) as res:
        out = json.loads(res.read().decode("utf-8"))
    return json.loads(out["message"]["content"])


def analyze_once() -> bool:
    """Review one transcribed call with the local model. Returns True if there was one."""
    if not ollama_ready():
        return False
    with request("POST", "/worker/next-analysis", body={}) as res:
        if res.status == 204:
            return False
        job = json.loads(res.read().decode("utf-8"))
    rid = job["id"]
    log(f"Recording #{rid}: local AI review ({OLLAMA_MODEL}), attempt {job.get('attempt')}")
    started = time.time()
    stage = "ollama"
    try:
        try:
            analysis = ollama_chat(job["system"], job["prompt"], job["schema"])
        except (ValueError, KeyError):  # not valid JSON — rare with "format"; try once more
            analysis = ollama_chat(job["system"], job["prompt"], job["schema"])
        stage = "crm"
        with request("POST", f"/worker/recordings/{rid}/analysis", body={"analysis": analysis, "model": OLLAMA_MODEL}):
            pass
        log(f"  verdict {analysis.get('verdict')} · interest {analysis.get('interest')} · {time.time() - started:.0f}s ✓")
    except Exception as e:  # report and move on; the CRM retries up to 3 times
        if stage == "ollama" and isinstance(e, (urllib.error.URLError, ConnectionError, TimeoutError)):
            _ollama.update(ok=False, checked=time.time())  # Ollama went away; re-check later
        msg = f"{type(e).__name__}: {e}"[:380]
        log(f"  local AI FAILED: {msg}")
        try:
            with request("POST", f"/worker/recordings/{rid}/analysis-fail", body={"error": msg}):
                pass
        except Exception as e2:
            log(f"  could not report the failure: {e2}")
    return True


def work_once() -> bool:
    """Process one recording. Returns True if there was one."""
    with request("POST", "/worker/next", body={}) as res:
        if res.status == 204:
            return False
        job = json.loads(res.read().decode("utf-8"))
    rid = job["id"]
    suffix = Path(job.get("file_name") or "audio").suffix or ".audio"
    log(f"Recording #{rid}: {job.get('file_name')} ({int(job.get('size_bytes') or 0) // 1024} KB), attempt {job.get('attempts')}")
    tmp = Path(tempfile.mkdtemp(prefix="crm-rec-")) / f"rec{suffix}"
    try:
        download(job["audio_url"], tmp)
        started = time.time()
        result = transcribe(tmp)
        log(f"  transcribed in {time.time() - started:.0f}s · {result['duration_sec']}s audio · lang {result['language']} · {len(result['text'])} chars")
        with request("POST", f"/worker/recordings/{rid}/transcript", body=result):
            pass
        log("  sent to CRM ✓")
    except Exception as e:  # report and move on; the CRM retries up to 3 times
        msg = f"{type(e).__name__}: {e}"[:480]
        log(f"  FAILED: {msg}")
        try:
            with request("POST", f"/worker/recordings/{rid}/fail", body={"error": msg}):
                pass
        except Exception as e2:
            log(f"  could not report the failure: {e2}")
    finally:
        try:
            tmp.unlink(missing_ok=True)
            tmp.parent.rmdir()
        except OSError:
            pass
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="CRM call recording transcription worker")
    parser.add_argument("--once", action="store_true", help="process at most one recording, then exit")
    args = parser.parse_args()

    if not CRM_URL.startswith(("https://", "http://localhost", "http://127.0.0.1")):
        log("Set CRM_URL in worker/.env (must be https://…, e.g. https://your-crm-site.com)")
        return 2
    if not WORKER_KEY.startswith("crmw_"):
        log("Set WORKER_KEY in worker/.env (CRM → Settings → Call Recording → Create worker key)")
        return 2

    log(f"CRM worker v{VERSION} → {CRM_URL} · model {MODEL} · language {LANGUAGE or 'auto'}")
    if not LOCAL_AI:
        log("Local AI off (OLLAMA_MODEL=off): this PC only transcribes.")
    ollama_ready()
    state = None
    if WATCH_DIRS:
        state = load_state()
        save_state(state)
        since = time.strftime("%Y-%m-%d %H:%M", time.localtime(state["since"]))
        log(f"Auto-fetch ON: watching {', '.join(str(d) for d in WATCH_DIRS)} (calls since {since})")
    get_model()
    backoff = POLL_SECONDS
    while True:
        try:
            if state is not None:
                scan_and_upload(state)
            had_job = work_once()
            had_job = analyze_once() or had_job
            backoff = POLL_SECONDS
            if args.once:
                if not had_job:
                    log("No recordings waiting.")
                return 0
            if had_job:
                continue  # more may be waiting
        except urllib.error.HTTPError as e:
            if e.code == 401:
                log("The CRM rejected the WORKER_KEY. Create a new key in CRM → Settings → Call Recording.")
                return 3
            log(f"CRM answered HTTP {e.code}; retrying later")
            backoff = min(backoff * 2, 600)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            log(f"Cannot reach the CRM ({e}); retrying later")
            backoff = min(backoff * 2, 600)
        if args.once:
            return 1
        time.sleep(backoff)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        log("Stopped.")
