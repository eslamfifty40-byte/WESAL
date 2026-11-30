#!/usr/bin/env python3
"""WESAL TV codes bot — always-on long-polling service.

Owner-only: serves a single locked chat id (owner.json).
Flow: /start (or «ابدأ») shows inline duration choices:
  ٢٤ ساعة -> code immediately (1 day)
  أيام   -> asks how many (preset buttons or a typed number)
  شهور   -> asks how many (preset buttons or a typed number; month = 30 days)
  سنين   -> asks how many (preset buttons or a typed number; year = 365 days)
Legacy text commands still work: «عايز كود» (+ شهري/سنوي/3 شهور),
«حالة كود <CODE>», «وقف كود <CODE>».
Codes are recorded in codes.json; pending questions live in state.json.
"""
import json
import os
import re
import secrets
import string
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.telegram-bot/bin")
from telegram_api import call  # noqa: E402

BASE = os.path.dirname(os.path.abspath(__file__))
STATE_PATH = os.path.join(BASE, "state.json")
CODES_PATH = os.path.join(BASE, "codes.json")
OWNER_PATH = os.path.join(BASE, "owner.json")
LOG_PATH = os.path.join(BASE, "bot.log")

CAIRO = timezone(timedelta(hours=2))
AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")


def log(msg: str) -> None:
    line = f"{datetime.now(CAIRO).isoformat(timespec='seconds')} {msg}"
    try:
        with open(LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except OSError:
        pass
    print(line, flush=True)


def load_json(path: str, default):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return default


def save_json(path: str, data) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def owner_id() -> int:
    return int(load_json(OWNER_PATH, {}).get("chat_id", 0))


def new_code(days: int) -> dict:
    codes = load_json(CODES_PATH, {})
    alphabet = string.ascii_uppercase + string.digits
    while True:
        code = "WTV-" + "".join(secrets.choice(alphabet) for _ in range(6))
        if code not in codes:
            break
    now = datetime.now(CAIRO)
    # Customer access fields: the code doubles as the Xtream-style username;
    # the token is the unguessable secret inside the customer's personal URLs.
    token_alphabet = string.ascii_letters + string.digits
    entry = {
        "days": days,
        "created": now.date().isoformat(),
        "expires": (now + timedelta(days=days)).date().isoformat(),
        "status": "active",
        "synced_to_panel": False,
        "token": "".join(secrets.choice(token_alphabet) for _ in range(20)),
        # Owner rule (2026-11-30): customer passwords are DIGITS ONLY (8),
        # easy to type with a TV remote — no mixed-case letters ever.
        "password": "".join(secrets.choice(string.digits) for _ in range(8)),
    }
    codes[code] = entry
    save_json(CODES_PATH, codes)
    return {"code": code, **entry}


REPO_DIR = "/home/hatch/workspace/WESAL"
PUBLISHED_CODES = os.path.join(REPO_DIR, "docs/codes.json")
MASTER_PLAYLIST = os.path.join(REPO_DIR, "docs/wesal-channels.m3u")
PAGES_BASE = "https://raw.githubusercontent.com/eslamfifty40-byte/WESAL/main/docs"
# Dynamic Xtream gateway (Supabase Edge Function) — the server customers enter.
GATEWAY = "https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/xtream"
EMPTY_PLAYLIST = "#EXTM3U\n"


def entry_is_live(entry: dict) -> bool:
    today = datetime.now(CAIRO).date().isoformat()
    return entry.get("status") == "active" and entry.get("expires", "") >= today


def write_registry(codes: dict) -> None:
    """Public registry for the dynamic Xtream gateway: username -> password
    hash + expiry + status. Hashes only — no plaintext passwords, no tokens."""
    import hashlib
    reg = {}
    for code, entry in codes.items():
        if not entry.get("token"):
            continue
        reg[code] = {
            "h": hashlib.sha256(entry.get("password", "").encode()).hexdigest(),
            "exp": entry.get("expires", ""),
            "st": entry.get("status", "active"),
        }
    path = os.path.join(REPO_DIR, "docs/registry.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(reg, fh, ensure_ascii=False)


def write_customer_files(codes: dict) -> None:
    """Per-customer access files under docs/u/<token>.m3u and docs/x/<token>/
    (player_api.php + get.php) so players can use either a direct M3U link or
    an Xtream-style server+username+password login. Live customers get the
    master playlist; disabled/expired customers get an empty playlist and an
    auth:0 response."""
    try:
        with open(MASTER_PLAYLIST, encoding="utf-8") as fh:
            master = fh.read()
    except OSError:
        master = EMPTY_PLAYLIST
    for code, entry in codes.items():
        token = entry.get("token")
        if not token:
            continue  # legacy codes (pre-customer system) have no files
        live = entry_is_live(entry)
        playlist = master if live else EMPTY_PLAYLIST
        exp_dt = datetime.fromisoformat(entry["expires"]).replace(
            hour=23, minute=59, second=59, tzinfo=CAIRO)
        api = {
            "user_info": {
                "username": code,
                "password": entry.get("password", ""),
                "message": "",
                "auth": 1 if live else 0,
                "status": "Active" if live else "Disabled",
                "exp_date": str(int(exp_dt.timestamp())),
                "is_trial": "0",
                "active_cons": "0",
                "created_at": str(int(datetime.fromisoformat(entry["created"]).replace(tzinfo=CAIRO).timestamp())),
                "max_connections": "1",
                "allowed_output_formats": ["m3u8", "ts"],
            },
            "server_info": {
                "url": "eslamfifty40-byte.github.io",
                "port": "443",
                "https_port": "443",
                "server_protocol": "https",
                "rtmp_port": "",
                "timestamp_now": int(datetime.now(CAIRO).timestamp()),
                "time_now": datetime.now(CAIRO).strftime("%Y-%m-%d %H:%M:%S"),
                "timezone": "Africa/Cairo",
            },
        }
        u_path = os.path.join(REPO_DIR, "docs/u", token + ".m3u")
        os.makedirs(os.path.dirname(u_path), exist_ok=True)
        with open(u_path, "w", encoding="utf-8") as fh:
            fh.write(playlist)
        x_dir = os.path.join(REPO_DIR, "docs/x", token)
        os.makedirs(x_dir, exist_ok=True)
        with open(os.path.join(x_dir, "get.php"), "w", encoding="utf-8") as fh:
            fh.write(playlist)
        with open(os.path.join(x_dir, "player_api.php"), "w", encoding="utf-8") as fh:
            json.dump(api, fh, ensure_ascii=False)


_PUB_LOCK = threading.Lock()


def publish_codes() -> None:
    """Push codes.json + per-customer files to GitHub Pages (git, background)."""
    def _run() -> None:
        if not _PUB_LOCK.acquire(blocking=False):
            return  # a publish is already running; it includes the latest state
        try:
            codes = load_json(CODES_PATH, {})
            live = {
                c: e["expires"]
                for c, e in codes.items()
                if entry_is_live(e)
            }
            env = dict(os.environ)
            ok = False
            for attempt in range(3):
                subprocess.run(["git", "pull", "--rebase", "origin", "main"], cwd=REPO_DIR, env=env, capture_output=True, timeout=120)
                with open(PUBLISHED_CODES, "w", encoding="utf-8") as fh:
                    json.dump(live, fh, ensure_ascii=False, indent=1)
                write_customer_files(codes)
                write_registry(codes)
                subprocess.run(["git", "add", "docs/codes.json", "docs/u", "docs/x", "docs/registry.json"], cwd=REPO_DIR, env=env, capture_output=True, timeout=60)
                subprocess.run(
                    ["git", "-c", "user.name=Muse", "-c", "user.email=muse@wesal",
                     "commit", "-m", "Update WESAL TV codes + customer access"],
                    cwd=REPO_DIR, env=env, capture_output=True, timeout=60, text=True,
                )
                rp = subprocess.run(["git", "push", "origin", "main"], cwd=REPO_DIR, env=env, capture_output=True, timeout=120, text=True)
                if rp.returncode == 0:
                    ok = True
                    break
                log(f"publish push failed (attempt {attempt+1}): {(rp.stderr or rp.stdout)[:200]}")
            if ok:
                log(f"published codes: {sorted(live)}")
            else:
                log("PUBLISH FAILED after 3 attempts")
        except Exception as exc:
            log(f"publish error: {exc!r}")
        finally:
            _PUB_LOCK.release()
    threading.Thread(target=_run, daemon=True).start()


def sweep_loop() -> None:
    """Every 10 min: republish when a code has newly expired or the master
    playlist changed, so customer files always mirror the current list."""
    import hashlib
    last_master = ""
    last_live = None
    while True:
        time.sleep(600)
        try:
            codes = load_json(CODES_PATH, {})
            live_now = sorted(c for c, e in codes.items() if entry_is_live(e))
            try:
                with open(MASTER_PLAYLIST, "rb") as fh:
                    master_hash = hashlib.md5(fh.read()).hexdigest()
            except OSError:
                master_hash = ""
            if live_now != last_live or master_hash != last_master:
                last_live, last_master = live_now, master_hash
                log("sweep: state changed, republishing")
                publish_codes()
        except Exception as exc:
            log(f"sweep error: {exc!r}")


def send(chat_id: int, text: str, keyboard=None) -> None:
    params = {"chat_id": str(chat_id), "text": text}
    if keyboard:
        params["reply_markup"] = json.dumps({"inline_keyboard": keyboard}, ensure_ascii=False)
    call("sendMessage", params)


def kb(rows):
    return [[{"text": label, "callback_data": data} for label, data in row] for row in rows]


DURATION_KB = kb([
    [("⏱ ٢٤ ساعة", "dur:1")],
    [("📅 أيام", "ask:days"), ("🗓 شهور", "ask:months")],
    [("📆 سنين", "ask:years")],
    [("♾️ مدى الحياة", "life")],
])
PRESETS = {
    "days": kb([[("٣ أيام", "num:3"), ("٧ أيام", "num:7")],
                [("١٥ يوم", "num:15"), ("٣٠ يوم", "num:30")]]),
    "months": kb([[("شهر", "num:1"), ("٣ شهور", "num:3")],
                  [("٦ شهور", "num:6"), ("١٢ شهر", "num:12")]]),
    "years": kb([[("سنة", "num:1"), ("سنتين", "num:2"), ("٣ سنين", "num:3")],
                  [("٤ سنين", "num:4"), ("٥ سنين", "num:5")]]),
}
ASK_TEXT = {
    "days": "كام يوم؟ دوس على اختيار أو اكتب الرقم بنفسك:",
    "months": "كام شهر؟ دوس على اختيار أو اكتب الرقم بنفسك:",
    "years": "كام سنة؟ دوس على اختيار أو اكتب الرقم بنفسك:",
}
UNIT_LABEL = {"days": "يوم", "months": "شهر", "years": "سنة"}
UNIT_DAYS = {"days": 1, "months": 30, "years": 365}

HELP = (
    "أهلاً بيك يا بشمهندس إسلام 👋\n"
    "أنا بوت أكواد Wesal TV — شغال على طول.\n\n"
    "دوس «كود جديد» واختار المدة: ٢٤ ساعة، أو عدد أيام، أو شهور، أو سنين، أو مدى الحياة.\n"
    "وكمان ينفع تكتب:\n"
    "• «سيرفر» أو server — أبعتلك لينك السيرفر بتاعنا\n"
    "• «حسابي» — أبعتلك بيانات حسابك الشخصي (اليوزر والباسورد) لو نسيتهم\n"
    "• «حالة كود WTV-XXXXXX» — تعرف حالته وفاضل له قد إيه\n"
    "• «وقف كود WTV-XXXXXX» — توقفه فورًا"
)
START_KB = kb([
    [("🔑 كود جديد", "menu:durations")],
    [("🔗 السيرفر", "info:server"), ("👤 حسابي", "info:account")],
])

# The owner's own fixed personal accounts in codes.json (username -> label).
PERSONAL_ACCOUNTS = [("246810", "الحساب السهل"), ("729384", "الحساب الأول")]


def send_server(chat_id: int) -> None:
    send(chat_id, "🔗 سيرفر Wesal TV بتاعنا — ده اللي بيتحط في خانة السيرفر:", START_KB)
    # The URL alone in its own message, so a long-press copies it cleanly.
    send(chat_id, GATEWAY)


def send_my_account(chat_id: int) -> None:
    codes = load_json(CODES_PATH, {})
    found = False
    send(chat_id, "👤 حساباتك الشخصية على سيرفر Wesal TV (مدى الحياة ♾️):", START_KB)
    send(chat_id, GATEWAY)
    for username, label in PERSONAL_ACCOUNTS:
        entry = codes.get(username)
        if not entry or not entry.get("password"):
            continue
        found = True
        send(chat_id, f"{label}\nاسم المستخدم: {username}\nكلمة المرور: {entry['password']}")
        # Username and password each alone too, for one-tap copy.
        send(chat_id, username)
        send(chat_id, entry["password"])
    if not found:
        send(chat_id, "ملقيتش حساب شخصي محفوظ عندي.")


def issue(chat_id: int, days: int, label: str) -> None:
    entry = new_code(days)
    exp_label = "مدى الحياة ♾️" if days >= 36500 else f"بينتهي: {entry['expires']}"
    send(
        chat_id,
        f"اشتراك جديد ({label}) ✅\n{exp_label}\n\n"
        "📋 بيانات العميل — ابعتها له زي ما هي:\n"
        f"السيرفر: {GATEWAY}\n"
        f"اسم المستخدم: {entry['code']}\n"
        f"كلمة المرور: {entry['password']}\n"
        f"أو لينك قائمة مباشر: {PAGES_BASE}/u/{entry['token']}.m3u",
        START_KB,
    )
    # Server URL and password each alone in their own message too, so a
    # long-press copies them cleanly (the block above wraps long URLs).
    send(chat_id, GATEWAY)
    send(chat_id, entry["password"])
    # The code alone in its own message, so a long-press copies just the code.
    send(chat_id, entry["code"])
    log(f"issued {entry['code']} ({days}d)")
    publish_codes()


def get_pending(state: dict):
    return state.get("pending")


def set_pending(state: dict, unit) -> None:
    if unit:
        state["pending"] = {"unit": unit}
    else:
        state.pop("pending", None)
    save_json(STATE_PATH, state)


def handle_message(state: dict, chat_id: int, text: str) -> None:
    if chat_id != owner_id():
        send(chat_id, "البوت ده خاص بصاحب الخدمة بس.")
        log(f"rejected chat {chat_id}")
        return
    t = text.strip()
    low = t.lower()
    codes = load_json(CODES_PATH, {})

    # A bare number answers a pending "how many?" question.
    pending = get_pending(state)
    num_match = re.fullmatch(r"\d{1,3}", t.translate(AR_DIGITS))
    if pending and num_match:
        n = int(num_match.group())
        if 1 <= n <= 100:
            unit = pending["unit"]
            set_pending(state, None)
            issue(chat_id, n * UNIT_DAYS[unit], f"{n} {UNIT_LABEL[unit]}")
            return
        send(chat_id, "الرقم لازم يكون بين ١ و ١٠٠. جرّب تاني:")
        return
    if pending and t not in ("ابدأ", "ابدء", "أبدأ") and low != "/start":
        set_pending(state, None)  # any other text cancels the question

    if low == "/start" or t in ("ابدأ", "ابدء", "أبدأ"):
        send(chat_id, HELP, START_KB)
        return
    if low in ("server", "servers") or "سيرفر" in t or "السيرفر" in t or "خادم" in t:
        send_server(chat_id)
        return
    if ("حسابي" in t or "حسابى" in t or "كودي" in t or "كودى" in t
            or "بياناتي" in t or "بياناتى" in t or "وكيل" in t):
        send_my_account(chat_id)
        return
    if "وقف كود" in t or "الغي كود" in t or "إلغاء كود" in t:
        code = t.split()[-1].upper()
        if code in codes:
            codes[code]["status"] = "disabled"
            save_json(CODES_PATH, codes)
            send(chat_id, f"اتوقف الكود {code} ✅")
            publish_codes()
        else:
            send(chat_id, "الكود ده مش موجود عندي.")
        return
    if "حالة كود" in t or "حاله كود" in t:
        code = t.split()[-1].upper()
        entry = codes.get(code)
        if not entry:
            send(chat_id, "الكود ده مش موجود عندي.")
            return
        if int(entry.get("days", 0)) >= 36500:
            st0 = "شغال" if entry["status"] == "active" else "واقف/منتهي"
            send(chat_id, f"الكود {code}\nالحالة: {st0}\nمدى الحياة ♾️ — مش بينتهي")
            return
        exp = datetime.fromisoformat(entry["expires"]).date()
        left = (exp - datetime.now(CAIRO).date()).days
        st = "شغال" if entry["status"] == "active" and left >= 0 else "واقف/منتهي"
        send(chat_id, f"الكود {code}\nالحالة: {st}\nبينتهي: {entry['expires']} (فاضل {max(left, 0)} يوم)")
        return
    if "عايز كود" in t or "عاوز كود" in t or low == "/code" or t in ("كود", "كود جديد"):
        if "سنوي" in t or "سنة" in t or "سنه" in t:
            issue(chat_id, 365, "سنوي")
        elif "3" in t or "٣" in t or "تلات" in t or "ثلاث" in t:
            issue(chat_id, 90, "٣ شهور")
        elif "شهري" in t or "شهر" in t:
            issue(chat_id, 30, "شهري")
        else:
            send(chat_id, "اختار مدة الكود:", DURATION_KB)
        return
    send(chat_id, "مفهمتش دي. دوس «كود جديد» أو اكتب «ابدأ».", START_KB)


def handle_callback(state: dict, chat_id: int, data: str, cb_id: str) -> None:
    try:
        call("answerCallbackQuery", {"callback_query_id": cb_id})
    except Exception:
        pass
    if chat_id != owner_id():
        return
    if data == "info:server":
        send_server(chat_id)
    elif data == "info:account":
        send_my_account(chat_id)
    elif data == "life":
        set_pending(state, None)
        issue(chat_id, 36500, "مدى الحياة")
    elif data == "menu:durations":
        send(chat_id, "اختار مدة الكود:", DURATION_KB)
    elif data.startswith("dur:"):
        days = int(data.split(":")[1])
        set_pending(state, None)
        issue(chat_id, days, "٢٤ ساعة" if days == 1 else f"{days} يوم")
    elif data.startswith("ask:"):
        unit = data.split(":")[1]
        set_pending(state, unit)
        send(chat_id, ASK_TEXT[unit], PRESETS[unit])
    elif data.startswith("num:"):
        pending = get_pending(state)
        if not pending:
            send(chat_id, "الاختيار ده انتهى. دوس «كود جديد» وابدأ من الأول.", START_KB)
            return
        n = int(data.split(":")[1])
        unit = pending["unit"]
        set_pending(state, None)
        issue(chat_id, n * UNIT_DAYS[unit], f"{n} {UNIT_LABEL[unit]}")


def main() -> None:
    state = load_json(STATE_PATH, {"offset": 0})
    offset = int(state.get("offset", 0))
    log(f"bot started, owner={owner_id()}, offset={offset}")
    threading.Thread(target=sweep_loop, daemon=True).start()
    while True:
        try:
            result = call("getUpdates", {"offset": str(offset), "timeout": "20"})
            for upd in result.get("result", []):
                offset = int(upd["update_id"]) + 1
                state["offset"] = offset
                save_json(STATE_PATH, state)
                cb = upd.get("callback_query")
                if cb:
                    chat = ((cb.get("message") or {}).get("chat") or {}).get("id")
                    if chat:
                        threading.Thread(target=handle_callback, args=(state, int(chat), cb.get("data") or "", cb.get("id")), daemon=True).start()
                    continue
                msg = upd.get("message") or {}
                chat = (msg.get("chat") or {}).get("id")
                text = msg.get("text") or ""
                if chat and text:
                    threading.Thread(target=handle_message, args=(state, int(chat), text), daemon=True).start()
        except Exception as exc:  # keep the loop alive no matter what
            log(f"poll error: {exc!r}")
            time.sleep(3)


if __name__ == "__main__":
    main()
