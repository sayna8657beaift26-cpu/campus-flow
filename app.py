from flask import Flask, request, jsonify, render_template
import sqlite3
import os
from datetime import datetime, timedelta

app = Flask(__name__)

DATABASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "campusflow.db")


# Database connection
def connect_db():
    conn = sqlite3.connect(DATABASE)
    conn.row_factory = sqlite3.Row
    return conn


# Create database table
def create_table():
    conn = connect_db()

    conn.execute("""
        CREATE TABLE IF NOT EXISTS reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            zone TEXT NOT NULL,
            crowd TEXT NOT NULL,
            note TEXT,
            created_at TEXT NOT NULL
        )
    """)

    conn.commit()
    conn.close()


# Ensure the database table exists when deployed with Gunicorn (not only when run directly).
create_table()


# Homepage
@app.route('/')
def home():
    return render_template("index.html")


# Submit crowd report
@app.route("/api/reports", methods=["POST"])
def add_report():
    data = request.get_json(silent=True) or {}

    zone = data.get("zone")
    crowd = data.get("crowd")
    note = data.get("note", "")

    if zone not in ["Z01", "Z02", "Z03", "Z04"]:
        return jsonify({"error": "Invalid zone"}), 400

    if crowd not in ["Low", "Medium", "High"]:
        return jsonify({"error": "Invalid crowd level"}), 400

    conn = connect_db()

    conn.execute(
        """INSERT INTO reports (zone, crowd, note, created_at)
        VALUES (?, ?, ?, ?)""",
        (zone, crowd, note, datetime.now().isoformat())
    )

    conn.commit()
    conn.close()

    return jsonify({"message": "Report saved successfully!"}), 201


# Get all reports
@app.route("/api/reports", methods=["GET"])
def get_reports():
    conn = connect_db()

    reports = conn.execute(
        "SELECT * FROM reports ORDER BY id DESC"
    ).fetchall()

    conn.close()

    return jsonify([dict(report) for report in reports])
# Get latest crowd status for all zones
@app.route("/api/zones/status", methods=["GET"])
def get_zone_status():
    """
    Crowd Intelligence 2.0:
    - Aggregate reports from the last 60 minutes.
    - Convert Low/Medium/High to 1/2/3 and average them.
    - Mark older reports as stale instead of presenting them as current.
    """
    zones = ["Z01", "Z02", "Z03", "Z04"]
    now = datetime.now()
    freshness_window_minutes = 60
    score_map = {"Low": 1, "Medium": 2, "High": 3}
    result = []

    conn = connect_db()

    for zone in zones:
        reports = conn.execute(
            """
            SELECT crowd, created_at
            FROM reports
            WHERE zone = ?
            ORDER BY id DESC
            """,
            (zone,)
        ).fetchall()

        recent_reports = []
        latest_report = None

        for report in reports:
            try:
                created = datetime.fromisoformat(report["created_at"])
            except (TypeError, ValueError):
                continue

            if latest_report is None:
                latest_report = (report, created)

            age_minutes = max(0, (now - created).total_seconds() / 60)
            if age_minutes <= freshness_window_minutes:
                recent_reports.append({
                    "crowd": report["crowd"],
                    "created_at": report["created_at"],
                    "age_minutes": round(age_minutes)
                })

        if recent_reports:
            average_score = sum(score_map[item["crowd"]] for item in recent_reports) / len(recent_reports)
            if average_score < 1.5:
                crowd = "Low"
            elif average_score < 2.5:
                crowd = "Medium"
            else:
                crowd = "High"

            latest_recent = recent_reports[0]
            result.append({
                "zone": zone,
                "crowd": crowd,
                "status": "recent",
                "reports_count": len(recent_reports),
                "average_score": round(average_score, 2),
                "last_updated": latest_recent["created_at"],
                "age_minutes": latest_recent["age_minutes"],
                "latest_report_crowd": latest_recent["crowd"],
                "freshness_window_minutes": freshness_window_minutes
            })
        elif latest_report:
            report, created = latest_report
            age_minutes = max(0, round((now - created).total_seconds() / 60))
            result.append({
                "zone": zone,
                "crowd": "No recent reports",
                "status": "stale",
                "reports_count": 0,
                "average_score": None,
                "last_updated": report["created_at"],
                "age_minutes": age_minutes,
                "latest_report_crowd": report["crowd"],
                "freshness_window_minutes": freshness_window_minutes
            })
        else:
            result.append({
                "zone": zone,
                "crowd": "No reports",
                "status": "none",
                "reports_count": 0,
                "average_score": None,
                "last_updated": None,
                "age_minutes": None,
                "latest_report_crowd": None,
                "freshness_window_minutes": freshness_window_minutes
            })

    conn.close()
    return jsonify(result)


# Schedule-based crowd prediction

def schedule_estimate(zone, when):
    """Return the project's rule-based estimate for a given future datetime."""
    day = when.weekday()  # Monday = 0, Sunday = 6
    hour = when.hour
    month = when.month
    is_weekday = day < 5
    is_weekend = day >= 5
    is_winter = month in [12, 1, 2]

    crowd = "No schedule estimate"
    reason = ""

    if zone == "Z01":
        if is_weekday and 12 <= hour < 14:
            crowd, reason = "High", "Weekday lunch-time peak"
    elif zone == "Z02":
        if is_weekend:
            crowd, reason = "Low", "Weekend crowd is usually low"
        elif is_winter and is_weekday and 12 <= hour < 14:
            crowd, reason = "High", "Winter weekday peak"
    elif zone == "Z03":
        crowd = "High"
        reason = ("Peak crowd time: 12 PM - 4 PM" if 12 <= hour < 16
                  else "Usually high crowd throughout the year")
    elif zone == "Z04":
        if is_weekend:
            crowd, reason = "Off", "Academic blocks are off on weekends"
        elif is_weekday and 12 <= hour < 14:
            crowd, reason = "High", "Lunch-time high crowd"
        elif is_weekday and 9 <= hour < 16:
            crowd, reason = "Medium", "Normal working-hour crowd"

    return crowd, reason


@app.route("/api/predictions", methods=["GET"])
def get_predictions():
    now = datetime.now()
    zones = ["Z01", "Z02", "Z03", "Z04"]
    horizons = [15, 30, 60]
    score_map = {"Low": 1, "Medium": 2, "High": 3}
    level_map = {1: "Low", 2: "Medium", 3: "High"}
    predictions = []
    future_predictions = []

    conn = connect_db()

    # Keep the existing current-time schedule estimates for compatibility.
    for zone in zones:
        crowd, reason = schedule_estimate(zone, now)
        predictions.append({
            "zone": zone,
            "predicted_crowd": crowd,
            "reason": reason,
            "prediction_type": "Schedule-based estimate"
        })

        zone_rows = conn.execute(
            "SELECT crowd, created_at FROM reports WHERE zone = ?",
            (zone,)
        ).fetchall()

        parsed_rows = []
        for row in zone_rows:
            try:
                observed_at = datetime.fromisoformat(row["created_at"])
            except (TypeError, ValueError):
                continue
            if row["crowd"] in score_map and observed_at < now:
                parsed_rows.append((row["crowd"], observed_at))

        for minutes in horizons:
            target_time = now + timedelta(minutes=minutes)
            # Compare with reports from earlier dates on the same weekday,
            # near the target clock time (within a 30-minute window).
            matching_scores = []
            matching_dates = set()
            for level, observed_at in parsed_rows:
                if observed_at.date() >= now.date():
                    continue
                if observed_at.weekday() != target_time.weekday():
                    continue
                observed_minute = observed_at.hour * 60 + observed_at.minute
                target_minute = target_time.hour * 60 + target_time.minute
                difference = abs(observed_minute - target_minute)
                difference = min(difference, 1440 - difference)
                if difference <= 30:
                    matching_scores.append(score_map[level])
                    matching_dates.add(observed_at.date())

            sample_count = len(matching_scores)
            distinct_days = len(matching_dates)
            if sample_count >= 3 and distinct_days >= 3:
                average = sum(matching_scores) / sample_count
                rounded_level = max(1, min(3, int(round(average))))
                predicted = level_map[rounded_level]
                source = "Historical reports"
                reason_text = (
                    f"Based on {sample_count} matching reports across "
                    f"{distinct_days} previous days."
                )
                confidence = "Early estimate"
            else:
                predicted, schedule_reason = schedule_estimate(zone, target_time)
                source = "Schedule fallback"
                reason_text = (
                    f"Not enough historical data yet ({sample_count} matching "
                    f"reports across {distinct_days} previous days). "
                    f"{schedule_reason or 'No schedule pattern is defined for this time.'}"
                )
                confidence = "Insufficient history"

            future_predictions.append({
                "zone": zone,
                "minutes_ahead": minutes,
                "target_time": target_time.strftime("%I:%M %p"),
                "predicted_crowd": predicted,
                "source": source,
                "reason": reason_text,
                "confidence": confidence,
                "historical_reports": sample_count,
                "historical_days": distinct_days
            })

    conn.close()
    return jsonify({
        "date": now.strftime("%Y-%m-%d"),
        "time": now.strftime("%I:%M %p"),
        "predictions": predictions,
        "future_predictions": future_predictions,
        "prediction_note": (
            "Historical estimates require at least 3 matching reports from "
            "3 different previous days. Otherwise, the app shows a clearly "
            "labelled schedule-based fallback."
        )
    })


# Analytics Dashboard API
@app.route("/api/analytics", methods=["GET"])
def get_analytics():

    conn = connect_db()

    # Total reports
    total = conn.execute(
        "SELECT COUNT(*) FROM reports"
    ).fetchone()[0]

    # Crowd level statistics
    crowd_data = conn.execute("""
        SELECT crowd, COUNT(*) as count
        FROM reports
        GROUP BY crowd
    """).fetchall()

    # Zone-wise statistics
    zone_data = conn.execute("""
        SELECT zone, COUNT(*) as count
        FROM reports
        GROUP BY zone
    """).fetchall()

    # Daily reports
    daily_data = conn.execute("""
        SELECT DATE(created_at) as date, COUNT(*) as count
        FROM reports
        GROUP BY DATE(created_at)
        ORDER BY date
    """).fetchall()

    conn.close()

    return jsonify({
        "total_reports": total,
        "crowd_statistics": {
            "Low": 0,
            "Medium": 0,
            "High": 0,
            **{row["crowd"]: row["count"] for row in crowd_data}
        },
        "zone_statistics": {
            row["zone"]: row["count"] for row in zone_data
        },
        "daily_reports": [
            dict(row) for row in daily_data
        ]
    })
# Service Worker Route
@app.route("/service-worker.js")
def service_worker():
    response = app.send_static_file("service-worker.js")
    response.headers["Content-Type"] = "application/javascript"
    return response
if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
