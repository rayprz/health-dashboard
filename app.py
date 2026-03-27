#!/usr/bin/env python3
"""
Health Dashboard v2 — Multi-user with gamification
Oura Ring + Ultrahuman Ring (CSV upload)
Flask version for cloud deployment (Render, etc.)
"""
import json, sqlite3, os, csv, io, hashlib, base64
import urllib.request, urllib.error
from datetime import datetime, timedelta

from flask import Flask, request, jsonify, send_from_directory, render_template

app = Flask(__name__, static_folder="static", template_folder="templates")

PORT = int(os.environ.get("PORT", 8080))
OURA_BASE = "https://api.ouraring.com/v2/usercollection"
DIR = os.path.dirname(os.path.abspath(__file__))
# On Render, use persistent disk; locally, use same directory as app
DATA_DIR = os.environ.get("RENDER_DISK_PATH", DIR)
DB_PATH = os.path.join(DATA_DIR, "health.db")
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

# ── Database ─────────────────────────────────────────────────────────────────

def get_db():
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    return db

def init_db():
    db = get_db()
    db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            device TEXT NOT NULL DEFAULT 'oura',
            oura_token TEXT,
            avatar TEXT DEFAULT '👤',
            sleep_goal REAL DEFAULT 8.0,
            steps_goal INTEGER DEFAULT 10000,
            created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS health_data (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            date TEXT NOT NULL,
            sleep_score INTEGER,
            sleep_hours REAL,
            deep_sleep_hours REAL,
            rem_sleep_hours REAL,
            light_sleep_hours REAL,
            sleep_efficiency INTEGER,
            sleep_latency_min REAL,
            readiness_score INTEGER,
            steps INTEGER,
            active_calories INTEGER,
            total_calories INTEGER,
            high_activity_min INTEGER,
            medium_activity_min INTEGER,
            low_activity_min INTEGER,
            hr_avg REAL,
            hr_lowest REAL,
            hrv_avg REAL,
            rhr REAL,
            temperature_deviation REAL,
            spo2 REAL,
            breath_avg REAL,
            source TEXT DEFAULT 'api',
            UNIQUE(user_id, date),
            FOREIGN KEY (user_id) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS streaks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            streak_type TEXT NOT NULL,
            current_count INTEGER DEFAULT 0,
            best_count INTEGER DEFAULT 0,
            last_date TEXT,
            UNIQUE(user_id, streak_type),
            FOREIGN KEY (user_id) REFERENCES users(id)
        );
    """)
    db.commit()
    db.close()

# ── Token obfuscation ────────────────────────────────────────────────────────

_OBF_SECRET = os.environ.get("TOKEN_SECRET", "health-dash-default-secret")
_KEY = hashlib.sha256(_OBF_SECRET.encode()).digest()

def _obfuscate(token):
    b = token.encode()
    out = bytes(b[i] ^ _KEY[i % len(_KEY)] for i in range(len(b)))
    return base64.b64encode(out).decode()

def _deobfuscate(stored):
    b = base64.b64decode(stored.encode())
    return bytes(b[i] ^ _KEY[i % len(_KEY)] for i in range(len(b))).decode()

# ── Oura API ─────────────────────────────────────────────────────────────────

def oura_fetch(path, token, params={}):
    url = f"{OURA_BASE}/{path}"
    if params:
        url += "?" + "&".join(f"{k}={v}" for k,v in params.items())
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/json"
    })
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read())

def sync_oura(user_id, token, days=30):
    db = get_db()
    start = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")
    end = datetime.now().strftime("%Y-%m-%d")
    p = {"start_date": start, "end_date": end}

    daily_sleep_data = oura_fetch("daily_sleep", token, p).get("data", [])
    sleep_data = [s for s in oura_fetch("sleep", token, p).get("data", []) if s.get("type") == "long_sleep"]
    ready_data = oura_fetch("daily_readiness", token, p).get("data", [])
    act_data   = oura_fetch("daily_activity", token, p).get("data", [])

    daily_sleep_by = {d["day"]: d for d in daily_sleep_data}
    sleep_by       = {s["day"]: s for s in sleep_data}
    ready_by       = {r["day"]: r for r in ready_data}
    act_by         = {a["day"]: a for a in act_data}

    all_days = sorted(set(
        [d["day"] for d in daily_sleep_data] +
        [s["day"] for s in sleep_data] +
        [r["day"] for r in ready_data] +
        [a["day"] for a in act_data]
    ))

    for day in all_days:
        ds = daily_sleep_by.get(day, {})
        s  = sleep_by.get(day, {})
        r  = ready_by.get(day, {})
        a  = act_by.get(day, {})
        c  = r.get("contributors", {})

        sleep_score = ds.get("score") or s.get("score")

        # Temperature deviation in °C
        s_readiness = s.get("readiness", {})
        temp_dev = (
            s_readiness.get("temperature_delta")
            or s_readiness.get("temperature_deviation")
            or s.get("temperature_delta")
            or s.get("temperature_deviation")
        )

        db.execute("""
            INSERT OR REPLACE INTO health_data
            (user_id, date, sleep_score, sleep_hours, deep_sleep_hours, rem_sleep_hours,
             light_sleep_hours, sleep_efficiency, sleep_latency_min, readiness_score,
             steps, active_calories, total_calories, high_activity_min, medium_activity_min,
             low_activity_min, hr_avg, hr_lowest, hrv_avg, rhr,
             temperature_deviation, spo2, breath_avg, source)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """, (
            user_id, day,
            sleep_score,
            round(s.get("total_sleep_duration",0)/3600, 2) if s.get("total_sleep_duration") else None,
            round(s.get("deep_sleep_duration",0)/3600, 2) if s.get("deep_sleep_duration") else None,
            round(s.get("rem_sleep_duration",0)/3600, 2) if s.get("rem_sleep_duration") else None,
            round(s.get("light_sleep_duration",0)/3600, 2) if s.get("light_sleep_duration") else None,
            s.get("efficiency"),
            round(s.get("latency",0)/60, 1) if s.get("latency") else None,
            r.get("score"),
            a.get("steps"),
            a.get("active_calories"),
            a.get("total_calories"),
            round(a.get("high_activity_time",0)/60) if a.get("high_activity_time") else None,
            round(a.get("medium_activity_time",0)/60) if a.get("medium_activity_time") else None,
            round(a.get("low_activity_time",0)/60) if a.get("low_activity_time") else None,
            s.get("average_heart_rate"),
            s.get("lowest_heart_rate"),
            s.get("average_hrv"),
            c.get("resting_heart_rate"),
            temp_dev,
            s.get("average_spo2") or s.get("spo2_percentage"),
            s.get("average_breath"),
            "oura"
        ))

    db.commit()
    update_streaks(db, user_id)
    db.close()
    return len(sleep_data)

# ── CSV Parser for Ultrahuman ────────────────────────────────────────────────

def parse_ultrahuman_csv(user_id, csv_bytes):
    db = get_db()
    text = csv_bytes.decode("utf-8-sig", errors="ignore")
    reader = csv.DictReader(io.StringIO(text))
    count = 0

    for row in reader:
        date = (row.get("Date") or row.get("date") or row.get("Day") or
                row.get("day") or row.get("timestamp", "")).strip()
        if not date: continue
        for fmt in ["%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%Y-%m-%dT%H:%M:%S"]:
            try:
                date = datetime.strptime(date[:10], fmt).strftime("%Y-%m-%d")
                break
            except: pass

        def g(keys, transform=None):
            for k in keys:
                v = row.get(k)
                if v and v.strip() and v.strip() not in ("-", "N/A", "null", ""):
                    try:
                        val = float(v.strip())
                        return transform(val) if transform else val
                    except: pass
            return None

        db.execute("""
            INSERT OR REPLACE INTO health_data
            (user_id, date, sleep_score, sleep_hours, deep_sleep_hours, rem_sleep_hours,
             light_sleep_hours, sleep_efficiency, readiness_score,
             steps, active_calories, total_calories,
             hr_avg, hr_lowest, hrv_avg, rhr,
             temperature_deviation, spo2, source)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """, (
            user_id, date,
            g(["Sleep Score", "sleep_score", "Sleep Index", "sleep_index"]),
            g(["Sleep Duration", "sleep_duration", "Total Sleep", "total_sleep",
               "Sleep Hours", "sleep_hours"], lambda v: v if v < 24 else v/60),
            g(["Deep Sleep", "deep_sleep", "Deep Sleep Duration"], lambda v: v if v < 24 else v/60),
            g(["REM Sleep", "rem_sleep", "REM Sleep Duration"], lambda v: v if v < 24 else v/60),
            g(["Light Sleep", "light_sleep"], lambda v: v if v < 24 else v/60),
            g(["Sleep Efficiency", "sleep_efficiency"]),
            g(["Recovery Score", "recovery_score", "Readiness", "readiness_score",
               "Movement Index", "movement_index"]),
            g(["Steps", "steps", "Step Count"]),
            g(["Active Calories", "active_calories", "Calories Burned"]),
            g(["Total Calories", "total_calories"]),
            g(["Avg HR", "avg_hr", "Average Heart Rate", "heart_rate_avg"]),
            g(["Lowest HR", "lowest_hr", "Min Heart Rate"]),
            g(["HRV", "hrv", "Heart Rate Variability", "hrv_avg", "HRV Average"]),
            g(["Resting HR", "resting_hr", "Resting Heart Rate", "rhr"]),
            g(["Temperature", "temperature_deviation", "Skin Temperature",
               "skin_temp", "Body Temperature"]),
            g(["SpO2", "spo2", "Blood Oxygen", "oxygen_saturation"]),
            "ultrahuman_csv"
        ))
        count += 1

    db.commit()
    update_streaks(db, user_id)
    db.close()
    return count

# ── Streaks ──────────────────────────────────────────────────────────────────

def update_streaks(db, user_id):
    user = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    if not user: return

    sleep_goal = user["sleep_goal"] or 7
    steps_goal = user["steps_goal"] or 8000

    data = db.execute("""
        SELECT date, sleep_hours, steps, sleep_score
        FROM health_data WHERE user_id=? ORDER BY date DESC
    """, (user_id,)).fetchall()

    def calc_streak(rows, check_fn):
        count = 0
        for row in rows:
            if check_fn(row): count += 1
            else: break
        return count

    streaks = {
        "sleep_hours": calc_streak(data, lambda r: r["sleep_hours"] and r["sleep_hours"] >= sleep_goal),
        "steps":       calc_streak(data, lambda r: r["steps"] and r["steps"] >= steps_goal),
        "sleep_score": calc_streak(data, lambda r: r["sleep_score"] and r["sleep_score"] >= 75),
    }

    for stype, current in streaks.items():
        existing = db.execute("SELECT best_count FROM streaks WHERE user_id=? AND streak_type=?",
                              (user_id, stype)).fetchone()
        best = max(current, existing["best_count"] if existing else 0)
        db.execute("""
            INSERT OR REPLACE INTO streaks (user_id, streak_type, current_count, best_count, last_date)
            VALUES (?,?,?,?,?)
        """, (user_id, stype, current, best, data[0]["date"] if data else None))
    db.commit()

# ── Flask Routes ─────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return render_template("index.html")

@app.route("/api/users", methods=["GET"])
def get_users():
    db = get_db()
    users = db.execute("SELECT id,name,device,avatar,sleep_goal,steps_goal,(oura_token IS NOT NULL) as has_token FROM users").fetchall()
    result = [dict(u) for u in users]
    db.close()
    return jsonify(result)

@app.route("/api/users", methods=["POST"])
def create_user():
    body = request.get_json()
    db = get_db()
    cur = db.execute(
        "INSERT INTO users (name, device, avatar, sleep_goal, steps_goal) VALUES (?,?,?,?,?)",
        (body["name"], body.get("device","oura"), body.get("avatar","👤"),
         body.get("sleep_goal",8), body.get("steps_goal",10000))
    )
    uid = cur.lastrowid
    db.commit(); db.close()
    return jsonify({"ok": True, "id": uid})

@app.route("/api/users/token", methods=["POST"])
def save_token():
    body = request.get_json()
    uid = body["user_id"]
    token = body["token"].strip()
    try:
        oura_fetch("personal_info", token)
    except:
        return jsonify({"error": "Token inválido"}), 401
    db = get_db()
    db.execute("UPDATE users SET oura_token=? WHERE id=?", (_obfuscate(token), uid))
    db.commit(); db.close()
    return jsonify({"ok": True})

@app.route("/api/users/update", methods=["POST"])
def update_user():
    body = request.get_json()
    db = get_db()
    db.execute("""
        UPDATE users SET name=?, avatar=?, sleep_goal=?, steps_goal=?
        WHERE id=?
    """, (body["name"], body.get("avatar","👤"),
          body.get("sleep_goal",8), body.get("steps_goal",10000), body["id"]))
    db.commit(); db.close()
    return jsonify({"ok": True})

@app.route("/api/users/<int:uid>", methods=["DELETE"])
def delete_user(uid):
    db = get_db()
    db.execute("DELETE FROM health_data WHERE user_id=?", (uid,))
    db.execute("DELETE FROM streaks WHERE user_id=?", (uid,))
    db.execute("DELETE FROM users WHERE id=?", (uid,))
    db.commit(); db.close()
    return jsonify({"ok": True})

@app.route("/api/sync", methods=["POST"])
def sync():
    body = request.get_json()
    uid = body["user_id"]
    days = body.get("days", 30)
    db = get_db()
    user = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    db.close()
    if not user or not user["oura_token"]:
        return jsonify({"error": "No hay token"}), 400
    try:
        real_token = _deobfuscate(user["oura_token"])
        count = sync_oura(uid, real_token, days)
        return jsonify({"ok": True, "synced": count})
    except Exception as e:
        return jsonify({"error": str(e)}), 502

@app.route("/api/dashboard")
def dashboard():
    db = get_db()
    user_id = request.args.get("user_id", "all")
    days = int(request.args.get("days", 30))
    since = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")

    where = "WHERE date >= ?"
    params = [since]
    if user_id != "all":
        where += " AND user_id = ?"
        params.append(int(user_id))

    data = db.execute(f"""
        SELECT h.*, u.name, u.avatar, u.device FROM health_data h
        JOIN users u ON h.user_id = u.id
        {where} ORDER BY h.date
    """, params).fetchall()

    streak_where = "" if user_id == "all" else "WHERE user_id = ?"
    streak_params = [] if user_id == "all" else [int(user_id)]
    streaks = db.execute(f"""
        SELECT s.*, u.name, u.avatar FROM streaks s
        JOIN users u ON s.user_id = u.id
        {streak_where}
    """, streak_params).fetchall()

    week_ago = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d")
    ranking = db.execute("""
        SELECT u.id, u.name, u.avatar,
            ROUND(AVG(h.sleep_score),1) as avg_sleep,
            ROUND(AVG(h.sleep_hours),1) as avg_hours,
            ROUND(AVG(h.steps),0) as avg_steps,
            ROUND(AVG(h.hrv_avg),0) as avg_hrv,
            ROUND(AVG(h.readiness_score),1) as avg_readiness
        FROM health_data h JOIN users u ON h.user_id = u.id
        WHERE h.date >= ? GROUP BY u.id
    """, (week_ago,)).fetchall()

    db.close()
    return jsonify({
        "data": [dict(d) for d in data],
        "streaks": [dict(s) for s in streaks],
        "ranking": [dict(r) for r in ranking],
    })

@app.route("/api/upload-csv", methods=["POST"])
def upload_csv():
    uid = request.args.get("user_id", "1")
    f = request.files.get("file")
    if not f:
        return jsonify({"error": "No file"}), 400
    try:
        file_data = f.read()
        count = parse_ultrahuman_csv(int(uid), file_data)
        return jsonify({"ok": True, "rows": count})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ── Main ─────────────────────────────────────────────────────────────────────

init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=PORT, debug=False)
