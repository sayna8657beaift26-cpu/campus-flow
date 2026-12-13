from flask import Flask, request, jsonify, render_template
from supabase import create_client, Client
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import os

app = Flask(__name__)
IST = ZoneInfo("Asia/Kolkata")
ZONES = ["Z01", "Z02", "Z03", "Z04"]
SCORE_MAP = {"Low": 1, "Medium": 2, "High": 3}
LEVEL_MAP = {1: "Low", 2: "Medium", 3: "High"}


def get_supabase() -> Client:
    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SECRET_KEY")
    if not url or not key:
        raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SECRET_KEY.")
    return create_client(url, key)


def get_all_reports():
    response = get_supabase().table("reports").select(
        "id, zone, crowd, note, created_at"
    ).order("created_at", desc=True).execute()
    return response.data or []


def parse_created_at(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError, AttributeError):
        return None


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/api/reports", methods=["POST"])
def add_report():
    data = request.get_json(silent=True) or {}
    zone, crowd = data.get("zone"), data.get("crowd")
    note = data.get("note", "")
    if zone not in ZONES:
        return jsonify({"error": "Invalid zone"}), 400
    if crowd not in SCORE_MAP:
        return jsonify({"error": "Invalid crowd level"}), 400
    try:
        payload = {
            "zone": zone,
            "crowd": crowd,
            "note": str(note)[:500],
            "created_at": datetime.now(timezone.utc).isoformat()
        }
        response = get_supabase().table("reports").insert(payload).execute()
        saved = (response.data or [{}])[0]
        return jsonify({"message": "Report saved successfully!", "report": saved}), 201
    except Exception as exc:
        app.logger.exception("Could not save report to Supabase")
        return jsonify({"error": "Could not save report", "details": str(exc)}), 500


@app.route("/api/reports", methods=["GET"])
def get_reports():
    try:
        return jsonify(get_all_reports())
    except Exception as exc:
        app.logger.exception("Could not fetch reports from Supabase")
        return jsonify({"error": "Could not fetch reports", "details": str(exc)}), 500


@app.route("/api/zones/status", methods=["GET"])
def get_zone_status():
    try:
        reports = get_all_reports()
        now = datetime.now(timezone.utc)
        freshness = 60
        result = []
        for zone in ZONES:
            zone_reports = [r for r in reports if r.get("zone") == zone]
            recent, latest = [], None
            for report in zone_reports:
                created = parse_created_at(report.get("created_at"))
                if created is None:
                    continue
                if latest is None:
                    latest = (report, created)
                age = max(0, (now - created).total_seconds() / 60)
                if age <= freshness and report.get("crowd") in SCORE_MAP:
                    recent.append({
                        "crowd": report["crowd"],
                        "created_at": report.get("created_at"),
                        "age_minutes": round(age)
                    })
            if recent:
                avg = sum(SCORE_MAP[x["crowd"]] for x in recent) / len(recent)
                crowd = "Low" if avg < 1.5 else "Medium" if avg < 2.5 else "High"
                newest = recent[0]
                result.append({
                    "zone": zone, "crowd": crowd, "status": "recent",
                    "reports_count": len(recent), "average_score": round(avg, 2),
                    "last_updated": newest["created_at"], "age_minutes": newest["age_minutes"],
                    "latest_report_crowd": newest["crowd"],
                    "freshness_window_minutes": freshness
                })
            elif latest:
                report, created = latest
                result.append({
                    "zone": zone, "crowd": "No recent reports", "status": "stale",
                    "reports_count": 0, "average_score": None,
                    "last_updated": report.get("created_at"),
                    "age_minutes": max(0, round((now - created).total_seconds() / 60)),
                    "latest_report_crowd": report.get("crowd"),
                    "freshness_window_minutes": freshness
                })
            else:
                result.append({
                    "zone": zone, "crowd": "No reports", "status": "none",
                    "reports_count": 0, "average_score": None, "last_updated": None,
                    "age_minutes": None, "latest_report_crowd": None,
                    "freshness_window_minutes": freshness
                })
        return jsonify(result)
    except Exception as exc:
        app.logger.exception("Could not calculate zone status")
        return jsonify({"error": "Could not load crowd status", "details": str(exc)}), 500


def schedule_estimate(zone, when):
    day, hour, month = when.weekday(), when.hour, when.month
    weekday, weekend = day < 5, day >= 5
    winter = month in [12, 1, 2]
    crowd, reason = "No schedule estimate", ""
    if zone == "Z01":
        if weekday and 12 <= hour < 14:
            crowd, reason = "High", "Weekday lunch-time peak"
    elif zone == "Z02":
        if weekend:
            crowd, reason = "Low", "Weekend crowd is usually low"
        elif winter and weekday and 12 <= hour < 14:
            crowd, reason = "High", "Winter weekday peak"
    elif zone == "Z03":
        crowd = "High"
        reason = "Peak crowd time: 12 PM - 4 PM" if 12 <= hour < 16 else "Usually high crowd throughout the year"
    elif zone == "Z04":
        if weekend:
            crowd, reason = "Off", "Academic blocks are off on weekends"
        elif 12 <= hour < 14:
            crowd, reason = "High", "Lunch-time high crowd"
        elif 9 <= hour < 16:
            crowd, reason = "Medium", "Normal working-hour crowd"
    return crowd, reason


@app.route("/api/predictions", methods=["GET"])
def get_predictions():
    try:
        now = datetime.now(IST)
        reports = get_all_reports()
        predictions, future = [], []
        for zone in ZONES:
            crowd, reason = schedule_estimate(zone, now)
            predictions.append({
                "zone": zone, "predicted_crowd": crowd, "reason": reason,
                "prediction_type": "Schedule-based estimate"
            })
            history = []
            for row in reports:
                if row.get("zone") == zone and row.get("crowd") in SCORE_MAP:
                    dt = parse_created_at(row.get("created_at"))
                    if dt:
                        history.append((row["crowd"], dt.astimezone(IST)))
            for minutes in [15, 30, 60]:
                target = now + timedelta(minutes=minutes)
                scores, days = [], set()
                for level, observed in history:
                    if observed.date() >= now.date() or observed.weekday() != target.weekday():
                        continue
                    old_minute = observed.hour * 60 + observed.minute
                    target_minute = target.hour * 60 + target.minute
                    gap = abs(old_minute - target_minute)
                    if min(gap, 1440 - gap) <= 30:
                        scores.append(SCORE_MAP[level])
                        days.add(observed.date())
                if len(scores) >= 3 and len(days) >= 3:
                    avg = sum(scores) / len(scores)
                    predicted = LEVEL_MAP[max(1, min(3, int(round(avg))))]
                    source, confidence = "Historical reports", "Early estimate"
                    reason_text = f"Based on {len(scores)} matching reports across {len(days)} previous days."
                else:
                    predicted, schedule_reason = schedule_estimate(zone, target)
                    source, confidence = "Schedule fallback", "Insufficient history"
                    reason_text = (
                        f"Not enough historical data yet ({len(scores)} matching reports across "
                        f"{len(days)} previous days). "
                        f"{schedule_reason or 'No schedule pattern is defined for this time.'}"
                    )
                future.append({
                    "zone": zone, "minutes_ahead": minutes,
                    "target_time": target.strftime("%I:%M %p"),
                    "predicted_crowd": predicted, "source": source,
                    "reason": reason_text, "confidence": confidence,
                    "historical_reports": len(scores), "historical_days": len(days)
                })
        return jsonify({
            "date": now.strftime("%Y-%m-%d"), "time": now.strftime("%I:%M %p"),
            "predictions": predictions, "future_predictions": future,
            "prediction_note": (
                "Historical estimates require at least 3 matching reports from "
                "3 different previous days. Otherwise, the app shows a clearly "
                "labelled schedule-based fallback."
            )
        })
    except Exception as exc:
        app.logger.exception("Could not load predictions")
        return jsonify({"error": "Could not load predictions", "details": str(exc)}), 500


@app.route("/api/analytics", methods=["GET"])
def get_analytics():
    try:
        reports = get_all_reports()
        crowd_stats = {"Low": 0, "Medium": 0, "High": 0}
        zone_stats, daily = {}, {}
        for row in reports:
            crowd, zone = row.get("crowd"), row.get("zone")
            if crowd in crowd_stats:
                crowd_stats[crowd] += 1
            if zone:
                zone_stats[zone] = zone_stats.get(zone, 0) + 1
            created = parse_created_at(row.get("created_at"))
            if created:
                day = created.astimezone(IST).date().isoformat()
                daily[day] = daily.get(day, 0) + 1
        return jsonify({
            "total_reports": len(reports),
            "crowd_statistics": crowd_stats,
            "zone_statistics": zone_stats,
            "daily_reports": [{"date": d, "count": c} for d, c in sorted(daily.items())]
        })
    except Exception as exc:
        app.logger.exception("Could not load analytics")
        return jsonify({"error": "Could not load analytics", "details": str(exc)}), 500


@app.route("/service-worker.js")
def service_worker():
    response = app.send_static_file("service-worker.js")
    response.headers["Content-Type"] = "application/javascript"
    return response


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
