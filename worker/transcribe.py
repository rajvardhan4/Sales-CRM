#!/usr/bin/env python3
"""
Sales Pipeline CRM — call recording transcription worker.

Runs on any always-on computer (office PC, laptop, or a VPS) — NOT on Hostinger web hosting.
It asks the CRM for the next uploaded call recording, turns speech into text with Whisper
(faster-whisper, runs fully on this machine: no paid speech API, no API key), and sends the
transcript back. The CRM then makes the AI verdict and logs the call on the lead.

Setup (once):
    python -m venv .venv
    .venv\\Scripts\\activate            (Windows)   |   source .venv/bin/activate   (Linux/Mac)
    pip install -r requirements.txt
    copy .env.example .env  → fill CRM_URL and WORKER_KEY (CRM → Settings → Call Recording)

Run:
    python transcribe.py            keep running, check every POLL_SECONDS
    python transcribe.py --once     do one recording (if any) and exit — handy for testing
"""
import argparse
import json
import os
import platform
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

VERSION = "1.0"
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
# Words that help Whisper spell your business terms right (brand names, products, cities).
PROMPT = os.environ.get("WHISPER_PROMPT", "Sales call in Hindi and English. Namaste, haan ji, website, WhatsApp, price, budget.")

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
    get_model()
    backoff = POLL_SECONDS
    while True:
        try:
            had_job = work_once()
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
