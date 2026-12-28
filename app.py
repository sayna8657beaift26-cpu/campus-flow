from flask import Flask, request, jsonify, render_template, session
from supabase import create_client, Client
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import os
import hmac
import secrets
import threading
import time
from ai_engine import train_campus_model, predict_future
app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY")
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax", SESSION_COOKIE_SECURE=True)
IST = ZoneInfo("Asia/Kolkata")
ZONES = ["Z01", "Z02", "Z03", "Z04"]
SCORE_MAP = {"Low": 1, "Medium": 2, "High": 3}
LEVEL_MAP = {1: "Low", 2: "Medium", 3: "High"}
SPECIAL_ZONES = {"Z02", "Z03"}
# Reports created before this rollout are interpreted using the previous
# Alpha Zone / Sportitorium labels. Their raw records remain untouched.
LEGACY_CROWD_CUTOFF = datetime(2026, 12, 28, 17, 38, 45, tzinfo=IST)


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


def is_legacy_special_report(row):
    if row.get("zone") not in SPECIAL_ZONES:
        return False
    created = parse_created_at(row.get("created_at"))
    return bool(created and created.astimezone(IST) < LEGACY_CROWD_CUTOFF)


def normalize_special_level(row):
    """Translate old Z02/Z03 labels to the new scale without editing stored data."""
    level = row.get("crowd")
    if row.get("zone") not in SPECIAL_ZONES:
        return level
    if is_legacy_special_report(row):
        return {"Low": "Very Low", "Medium": "Medium", "High": "High"}.get(level)
    return level


def special_level_score(level):
    """Ordinal score for Z02/Z03 historical crowd-level predictions."""
    return {"Very Low": 1, "Medium": 2, "High": 3}.get(level)


def reports_for_ai_model(reports):
    """Keep legacy High reports out of student-level training; keep share counts raw."""
    prepared = []
    for row in reports:
        copy = dict(row)
        if row.get("zone") in SPECIAL_ZONES:
            level = normalize_special_level(row)
            # Legacy High contributes to historical report-share/percentage
            # calculations, but must not train the new student-estimate model.
            if is_legacy_special_report(row) and row.get("crowd") == "High":
                continue
            # The existing model has a three-class Low/Medium/High vocabulary.
            # Very Low is represented as its lowest class only inside the model.
            copy["crowd"] = "Low" if level == "Very Low" else level
        prepared.append(copy)
    return prepared


# ------------------------------------------------------------
# AI MODEL CACHE
# Reuse the trained model instead of training on every request.
# ------------------------------------------------------------

AI_MODEL_CACHE = {
    "model": None,
    "status": None,
    "created_at": 0.0
}

AI_MODEL_CACHE_TTL = 300  # seconds (5 minutes)
AI_MODEL_LOCK = threading.Lock()


def get_cached_ai_model(reports):
    """Reuse the trained model until it expires or a report is submitted."""
    now = time.time()

    with AI_MODEL_LOCK:
        cache_age = now - AI_MODEL_CACHE["created_at"]

        if (
            AI_MODEL_CACHE["created_at"] > 0
            and cache_age < AI_MODEL_CACHE_TTL
        ):
            return AI_MODEL_CACHE["model"], AI_MODEL_CACHE["status"]

        model, model_status = get_cached_ai_model(reports)

        AI_MODEL_CACHE["model"] = model
        AI_MODEL_CACHE["status"] = model_status
        AI_MODEL_CACHE["created_at"] = time.time()

        return model, model_status


def invalidate_ai_model_cache():
    """Force the next AI request to rebuild the model."""
    with AI_MODEL_LOCK:
        AI_MODEL_CACHE["created_at"] = 0.0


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
    allowed_crowds = {"Very Low", "Medium", "High"} if zone in SPECIAL_ZONES else {"Low", "Medium", "High"}
    if crowd not in allowed_crowds:
        return jsonify({"error": "Invalid crowd level for this zone"}), 400
    try:
        payload = {
            "zone": zone,
            "crowd": crowd,
            "note": str(note)[:500],
            "created_at": datetime.now(timezone.utc).isoformat()
        }
        response = get_supabase().table("reports").insert(payload).execute()
        saved = (response.data or [{}])[0]

        # A new report changes the AI training data.
        invalidate_ai_model_cache()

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
                valid_level = (report.get("crowd") in {"Very Low", "Medium", "High"}
                               if zone in SPECIAL_ZONES else report.get("crowd") in SCORE_MAP)
                if age <= freshness and valid_level:
                    recent.append({
                        "crowd": report["crowd"],
                        "created_at": report.get("created_at"),
                        "age_minutes": round(age)
                    })
            if recent:
                if zone in SPECIAL_ZONES:
                    avg = sum(special_level_score(x["crowd"]) for x in recent) / len(recent)
                    crowd = "Very Low" if avg < 1.5 else "Medium" if avg < 2.5 else "High"
                else:
                    avg = sum(SCORE_MAP[x["crowd"]] for x in recent) / len(recent)
                    crowd = "Low" if avg < 1.5 else "Medium" if avg < 2.5 else "High"
                newest = recent[0]
                result.append({
                    "zone": zone, "crowd": crowd, "status": "recent",
                    "reports_count": len(recent), "average_score": round(avg, 2),
                    "last_updated": newest["created_at"], "age_minutes": newest["age_minutes"],
                    "latest_report_crowd": newest["crowd"],
                    "estimated_students": (
                        {"High": "70–80", "Medium": "50–55", "Very Low": "30–35"}.get(crowd)
                        if zone in SPECIAL_ZONES else
                        {"High": "300–400" if datetime.now(IST).weekday() < 5 and 12 <= datetime.now(IST).hour < 14 else "200–250",
                         "Medium": "130–150", "Low": "80–100"}.get(crowd)
                    ),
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
                if row.get("zone") == zone:
                    dt = parse_created_at(row.get("created_at"))
                    if dt:
                        level = normalize_special_level(row) if zone in SPECIAL_ZONES else row.get("crowd")
                        if (special_level_score(level) is not None if zone in SPECIAL_ZONES
                                else level in SCORE_MAP):
                            history.append((level, dt.astimezone(IST)))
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
                        score = special_level_score(level) if zone in SPECIAL_ZONES else SCORE_MAP[level]
                        scores.append(score)
                        days.add(observed.date())
                if len(scores) >= 3 and len(days) >= 3:
                    avg = sum(scores) / len(scores)
                    if zone in SPECIAL_ZONES:
                        predicted = {1: "Very Low", 2: "Medium", 3: "High"}[max(1, min(3, int(round(avg))))]
                    else:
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


@app.route("/api/ai/predictions", methods=["GET"])
def get_ai_predictions():
    try:
        reports = get_all_reports()

        model, model_status = get_cached_ai_model(reports)

        if model is None:
            return jsonify({
                "status": "insufficient_data",
                "message": model_status.get(
                    "message", "More historical reports are required."
                ),
                "training_reports": model_status.get("training_reports", 0),
                "predictions": []
            })

        predictions = predict_future(model, minutes_ahead=15)

        return jsonify({
            "status": "experimental",
            "model": model_status,
            "predictions": predictions,
            "note": "Experimental AI predictions based on submitted campus reports."
        })

    except Exception as exc:
        app.logger.exception("Could not generate AI predictions")
        return jsonify({
            "error": "Could not generate AI predictions",
            "details": str(exc)
        }), 500


@app.route("/api/ai/current-predictions", methods=["GET"])
def get_ai_current_predictions():
    """Return an immediate estimate for the current moment (zero-minute horizon)."""
    try:
        now = datetime.now(IST)
        reports = get_all_reports()
        model, model_status = get_cached_ai_model(reports)
        model_predictions = {}
        source = "Schedule and historical pattern fallback"

        if model is not None:
            instant_results = predict_future(model, minutes_ahead=0)
            model_predictions = {
                item.get("zone"): item for item in (instant_results or [])
                if item.get("zone") in ZONES
            }
            source = "Random Forest current-time estimate"

        # Keep the agreed weekday lunch peak rule consistent across all four zones.
        special_peak = now.weekday() < 5 and 12 <= now.hour < 14
        total_reports = sum(1 for row in reports if row.get("zone") in ZONES)
        zone_counts = {
            zone: sum(1 for row in reports if row.get("zone") == zone)
            for zone in ZONES
        }

        results = []
        for zone in ZONES:
            item = model_predictions.get(zone, {})
            level = item.get("predicted_crowd") or item.get("crowd")
            if special_peak:
                level = "High"
            valid_level = (level in {"Very Low", "Medium", "High"}
                           if zone in SPECIAL_ZONES else level in SCORE_MAP)
            if not valid_level:
                scheduled, _reason = schedule_estimate(zone, now)
                level = scheduled if (scheduled in ({"Very Low", "Medium", "High"} if zone in SPECIAL_ZONES else SCORE_MAP)) else None

            # Historical fallback uses the translated scale for Z02/Z03.
            valid_level = (level in {"Very Low", "Medium", "High"}
                           if zone in SPECIAL_ZONES else level in SCORE_MAP)
            if not valid_level:
                historical_scores = []
                for row in reports:
                    if row.get("zone") != zone:
                        continue
                    # Legacy High is historical-only: never use it as a
                    # fallback input for current crowd/student estimates.
                    if zone in SPECIAL_ZONES and is_legacy_special_report(row) and row.get("crowd") == "High":
                        continue
                    normalized = normalize_special_level(row)
                    if zone in SPECIAL_ZONES:
                        score = special_level_score(normalized)
                    else:
                        score = SCORE_MAP.get(normalized)
                    if score is not None:
                        historical_scores.append(score)
                if historical_scores:
                    average = sum(historical_scores) / len(historical_scores)
                    if zone in SPECIAL_ZONES:
                        level = "Very Low" if average < 1.5 else "Medium" if average < 2.5 else "High"
                    else:
                        level = "Low" if average < 1.5 else "Medium" if average < 2.5 else "High"

            # Old Z02/Z03 High records are excluded from model/student estimates;
            # they remain included in total report-share percentages.
            if zone in SPECIAL_ZONES and level == "Low":
                level = "Very Low"

            percentage = (zone_counts[zone] / total_reports * 100) if total_reports else 0.0
            students = None
            if zone in SPECIAL_ZONES:
                students = {"High": "70–80", "Medium": "50–55", "Very Low": "30–35"}.get(level)
            elif level == "High":
                students = "300–400" if special_peak else "200–250"
            elif level == "Medium":
                students = "130–150"
            elif level == "Low":
                students = "80–100"

            results.append({
                "zone": zone,
                "predicted_crowd": level or "Unavailable",
                "estimated_students": students or "Not available",
                "zone_percentage": round(percentage, 1),
                "prediction_source": source if model is not None else "Campus pattern fallback"
            })

        return jsonify({
            "status": "available",
            "time": now.strftime("%I:%M %p"),
            "special_peak": special_peak,
            "model_status": model_status,
            "predictions": results,
            "percentage_basis": "Each zone's share of all submitted crowd reports, consistent with the Insights zone distribution."
        })
    except Exception as exc:
        app.logger.exception("Could not generate current campus predictions")
        return jsonify({"error": "Could not generate current campus predictions", "details": str(exc)}), 500



# ---------------------------------------------------------------------
# AI PREDICTION VALIDATION — server-side storage shared across devices
# Run the SQL in supabase_ai_validation.sql before using these endpoints.
# ---------------------------------------------------------------------

@app.route("/api/ai/validation/predictions", methods=["POST"])
def save_ai_validation_prediction():
    data = request.get_json(silent=True) or {}
    zone = data.get("zone")
    crowd = data.get("predicted_crowd")
    target_at = data.get("target_at")
    predicted_at = data.get("predicted_at")

    if zone not in ZONES or crowd not in (SCORE_MAP if zone not in SPECIAL_ZONES else {"Very Low", "Medium", "High"}):
        return jsonify({"error": "Invalid zone or predicted crowd level"}), 400
    validation_crowd = "Low" if zone in SPECIAL_ZONES and crowd == "Very Low" else crowd

    target_dt = parse_created_at(target_at)
    predicted_dt = parse_created_at(predicted_at) or datetime.now(timezone.utc)
    if not target_dt:
        return jsonify({"error": "A valid target_at timestamp is required"}), 400

    try:
        payload = {
            "zone": zone,
            "predicted_crowd": validation_crowd,
            "predicted_at": predicted_dt.isoformat(),
            "target_at": target_dt.isoformat()
        }
        result = get_supabase().table("ai_prediction_validation").upsert(
            payload, on_conflict="zone,target_at"
        ).execute()
        saved = (result.data or [{}])[0]
        return jsonify({"message": "Prediction recorded", "prediction": saved}), 201
    except Exception as exc:
        app.logger.exception("Could not save AI validation prediction")
        return jsonify({"error": "Could not save prediction", "details": str(exc)}), 500


@app.route("/api/ai/validation/stats", methods=["GET"])
def get_ai_validation_stats():
    try:
        supabase = get_supabase()
        prediction_result = supabase.table("ai_prediction_validation").select(
            "id, zone, predicted_crowd, predicted_at, target_at"
        ).order("predicted_at", desc=True).limit(300).execute()
        predictions = prediction_result.data or []
        reports = get_all_reports()
        now = datetime.now(timezone.utc)

        checked = []
        pending = 0
        no_report = 0
        for prediction in predictions:
            target = parse_created_at(prediction.get("target_at"))
            if not target:
                continue

            if now < target + timedelta(minutes=10):
                prediction["status"] = "pending"
                pending += 1
                continue

            matching = []
            for report in reports:
                if report.get("zone") != prediction.get("zone"):
                    continue
                submitted = parse_created_at(report.get("created_at"))
                if (submitted and target <= submitted <= target + timedelta(minutes=10)
                        and report.get("crowd") in SCORE_MAP):
                    matching.append(report)

            if not matching:
                prediction["status"] = "no-report"
                no_report += 1
                continue

            counts = {}
            for report in matching:
                counts[report["crowd"]] = counts.get(report["crowd"], 0) + 1
            actual = sorted(counts.items(), key=lambda item: item[1], reverse=True)[0][0]
            prediction["status"] = "checked"
            prediction["actual_crowd"] = actual
            prediction["correct"] = actual == prediction.get("predicted_crowd")
            checked.append(prediction)

        correct = sum(1 for item in checked if item["correct"])
        total_checked = len(checked)
        return jsonify({
            "total_predictions": len(predictions),
            "checked": total_checked,
            "correct": correct,
            "match_rate": round(correct / total_checked * 100, 1) if total_checked else None,
            "pending": pending,
            "no_report": no_report,
            "predictions": predictions,
            "note": "Match rate is based only on predictions with student-submitted reports; these reports are not verified ground truth."
        })
    except Exception as exc:
        app.logger.exception("Could not calculate AI validation stats")
        return jsonify({"error": "Could not load validation stats", "details": str(exc)}), 500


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



def build_report_analytics(reports):
    """Build detailed historical analytics using India local time."""
    hourly = {}
    zone_hourly = {}
    weekday_weekend = {
        "Weekday": {"total": 0, "Low": 0, "Medium": 0, "High": 0},
        "Weekend": {"total": 0, "Low": 0, "Medium": 0, "High": 0}
    }
    day_zone = {}

    for row in reports:
        zone = row.get("zone")
        crowd = row.get("crowd")
        created = parse_created_at(row.get("created_at"))
        if not created or crowd not in SCORE_MAP:
            continue

        local = created.astimezone(IST)
        hour = local.hour
        day_type = "Weekend" if local.weekday() >= 5 else "Weekday"

        h = hourly.setdefault(str(hour), {"total": 0, "Low": 0, "Medium": 0, "High": 0})
        h["total"] += 1
        h[crowd] += 1

        zh_key = f"{zone}_{hour:02d}"
        zh = zone_hourly.setdefault(
            zh_key, {"zone": zone, "hour": hour, "total": 0,
                     "Low": 0, "Medium": 0, "High": 0}
        )
        zh["total"] += 1
        zh[crowd] += 1

        wd = weekday_weekend[day_type]
        wd["total"] += 1
        wd[crowd] += 1

        day_name = local.strftime("%A")
        dz_key = f"{day_name}_{zone}"
        dz = day_zone.setdefault(
            dz_key, {"day": day_name, "zone": zone, "total": 0,
                     "Low": 0, "Medium": 0, "High": 0}
        )
        dz["total"] += 1
        dz[crowd] += 1

    return {
        "timezone": "Asia/Kolkata",
        "hourly": [
            {"hour": int(hour), **values}
            for hour, values in sorted(hourly.items(), key=lambda item: int(item[0]))
        ],
        "zone_hourly": sorted(zone_hourly.values(), key=lambda x: (x["zone"], x["hour"])),
        "weekday_weekend": weekday_weekend,
        "day_zone": sorted(day_zone.values(), key=lambda x: (x["day"], x["zone"]))
    }


@app.route("/api/analytics/detailed", methods=["GET"])
def get_detailed_analytics():
    """Detailed hourly, zone-wise and weekday/weekend analysis."""
    try:
        reports = get_all_reports()
        return jsonify({
            "total_reports": len(reports),
            **build_report_analytics(reports)
        })
    except Exception as exc:
        app.logger.exception("Could not load detailed analytics")
        return jsonify({"error": "Could not load detailed analytics", "details": str(exc)}), 500


def historical_level_for_slot(reports, zone, target, window_minutes=60):
    """
    Estimate a future slot from earlier reports for the same zone,
    weekday and nearby time. Requires observations on at least 2
    distinct previous dates; this is a transparent heuristic, not ML.
    """
    scores = []
    observed_days = set()
    target_minute = target.hour * 60 + target.minute

    for row in reports:
        if row.get("zone") != zone or row.get("crowd") not in SCORE_MAP:
            continue
        observed = parse_created_at(row.get("created_at"))
        if not observed:
            continue
        observed = observed.astimezone(IST)

        if observed.date() >= target.date() or observed.weekday() != target.weekday():
            continue

        observed_minute = observed.hour * 60 + observed.minute
        gap = abs(observed_minute - target_minute)
        if min(gap, 1440 - gap) <= window_minutes:
            scores.append(SCORE_MAP[row["crowd"]])
            observed_days.add(observed.date())

    if len(observed_days) < 2 or len(scores) < 2:
        return None

    average = sum(scores) / len(scores)
    level_number = max(1, min(3, int(round(average))))
    confidence = "Moderate" if len(observed_days) >= 4 and len(scores) >= 6 else "Low"
    return {
        "crowd": LEVEL_MAP[level_number],
        "source": "Historical reports",
        "confidence": confidence,
        "matching_reports": len(scores),
        "matching_days": len(observed_days),
        "average_score": round(average, 2)
    }


@app.route("/api/forecast/7-days", methods=["GET"])
def get_seven_day_forecast():
    """
    Return transparent daily time-slot estimates for the next 7 days.
    Historical data is preferred; existing schedule rules are fallback.
    """
    try:
        reports = get_all_reports()
        today = datetime.now(IST).date()
        slots = [9, 12, 14, 16, 19, 22]
        forecast = []

        for day_offset in range(1, 8):
            target_date = today + timedelta(days=day_offset)
            day_entries = []

            for zone in ZONES:
                zone_entries = []
                for hour in slots:
                    target = datetime(
                        target_date.year, target_date.month, target_date.day,
                        hour, 0, tzinfo=IST
                    )
                    historical = historical_level_for_slot(reports, zone, target)

                    if historical:
                        estimate = historical
                    else:
                        scheduled, reason = schedule_estimate(zone, target)
                        if scheduled == "Off":
                            estimate = {
                                "crowd": "Off", "source": "Schedule fallback",
                                "confidence": "Low", "matching_reports": 0,
                                "matching_days": 0, "reason": reason
                            }
                        elif scheduled in SCORE_MAP:
                            estimate = {
                                "crowd": scheduled, "source": "Schedule fallback",
                                "confidence": "Low", "matching_reports": 0,
                                "matching_days": 0, "reason": reason
                            }
                        else:
                            estimate = {
                                "crowd": "Insufficient data",
                                "source": "No reliable estimate",
                                "confidence": "Unavailable",
                                "matching_reports": 0, "matching_days": 0,
                                "reason": "Not enough matching historical reports or a defined schedule."
                            }

                    zone_entries.append({
                        "time": target.strftime("%I:%M %p"),
                        "hour": hour,
                        **estimate
                    })

                day_entries.append({"zone": zone, "slots": zone_entries})

            forecast.append({
                "date": target_date.isoformat(),
                "day": target_date.strftime("%A"),
                "zones": day_entries
            })

        return jsonify({
            "generated_at": datetime.now(IST).isoformat(),
            "timezone": "Asia/Kolkata",
            "method": "Historical weekday/time matching with schedule fallback; not a trained ML model.",
            "forecast": forecast
        })
    except Exception as exc:
        app.logger.exception("Could not generate seven-day forecast")
        return jsonify({"error": "Could not generate seven-day forecast", "details": str(exc)}), 500


# ---------------------------------------------------------------------------
# CAMPUS SCHEDULE MANAGER (ADMIN ONLY) + 10-DAY PUBLIC FORECAST
# Required Render variables: ADMIN_USERNAME, ADMIN_PASSWORD, SECRET_KEY
# Required Supabase table: campus_schedule (SQL supplied separately).
# ---------------------------------------------------------------------------

def admin_authenticated():
    return session.get("campusflow_admin") is True

def admin_csrf_valid():
    supplied = request.headers.get("X-CSRF-Token", "")
    expected = session.get("campusflow_csrf", "")
    return bool(supplied and expected and hmac.compare_digest(supplied, expected))

def schedule_table():
    return get_supabase().table("campus_schedule")

def schedule_records():
    response = schedule_table().select("*").order("created_at", desc=True).execute()
    return response.data or []

@app.route("/api/admin/status", methods=["GET"])
def admin_status():
    if admin_authenticated():
        token = session.get("campusflow_csrf")
        if not token:
            token = secrets.token_urlsafe(32)
            session["campusflow_csrf"] = token
        return jsonify({"authenticated": True, "csrf_token": token})
    return jsonify({"authenticated": False})

@app.route("/api/admin/login", methods=["POST"])
def admin_login():
    username = os.environ.get("ADMIN_USERNAME", "")
    password = os.environ.get("ADMIN_PASSWORD", "")
    secret = os.environ.get("SECRET_KEY", "")
    if not username or not password or not secret:
        return jsonify({"error": "Admin login is not configured. Set ADMIN_USERNAME, ADMIN_PASSWORD and SECRET_KEY in Render."}), 503
    data = request.get_json(silent=True) or {}
    supplied_user = str(data.get("username", ""))
    supplied_pass = str(data.get("password", ""))
    valid_user = hmac.compare_digest(supplied_user, username)
    valid_pass = hmac.compare_digest(supplied_pass, password)
    if not (valid_user and valid_pass):
        return jsonify({"error": "Incorrect username or password."}), 401
    session.clear()
    session["campusflow_admin"] = True
    session["campusflow_csrf"] = secrets.token_urlsafe(32)
    return jsonify({"message": "Admin login successful.", "csrf_token": session["campusflow_csrf"]})

@app.route("/api/admin/logout", methods=["POST"])
def admin_logout():
    if not admin_authenticated() or not admin_csrf_valid():
        return jsonify({"error": "Unauthorized request."}), 401
    session.clear()
    return jsonify({"message": "Logged out."})

@app.route("/api/admin/schedule", methods=["GET", "POST"])
def admin_schedule():
    if not admin_authenticated():
        return jsonify({"error": "Admin login required."}), 401
    if request.method == "GET":
        try:
            return jsonify(schedule_records())
        except Exception:
            app.logger.exception("Could not load campus schedule")
            return jsonify({"error": "Could not load schedule. Check Supabase table setup."}), 500

    if not admin_csrf_valid():
        return jsonify({"error": "Session security check failed. Refresh admin page and try again."}), 403
    data = request.get_json(silent=True) or {}
    kind = data.get("schedule_type")
    if kind not in ("timetable", "holiday", "event"):
        return jsonify({"error": "Invalid schedule type."}), 400
    title = str(data.get("title", "")).strip()[:120]
    if not title:
        return jsonify({"error": "Please enter a title or activity name."}), 400
    zone = data.get("zone") or None
    if zone is not None and zone not in ZONES:
        return jsonify({"error": "Invalid zone."}), 400
    payload = {
        "schedule_type": kind, "title": title, "zone": zone,
        "day_of_week": data.get("day_of_week"),
        "start_date": data.get("start_date") or None,
        "end_date": data.get("end_date") or None,
        "start_time": data.get("start_time") or None,
        "end_time": data.get("end_time") or None,
        "expected_crowd": data.get("expected_crowd") or None,
        "is_full_closure": bool(data.get("is_full_closure", False)),
        "description": str(data.get("description", ""))[:500]
    }
    try:
        if kind == "timetable":
            day = payload["day_of_week"]
            if day is None or not isinstance(day, int) or day < 0 or day > 6 or not zone or not payload["start_time"] or not payload["end_time"]:
                return jsonify({"error": "Timetable requires weekday, zone, start time and end time."}), 400
        else:
            if not payload["start_date"]:
                return jsonify({"error": "A start date is required."}), 400
            datetime.strptime(payload["start_date"], "%Y-%m-%d")
            if payload["end_date"]:
                datetime.strptime(payload["end_date"], "%Y-%m-%d")
            if kind == "event" and not zone:
                return jsonify({"error": "Choose the event zone."}), 400
        response = schedule_table().insert(payload).execute()
        return jsonify({"message": "Schedule saved.", "record": (response.data or [{}])[0]}), 201
    except ValueError:
        return jsonify({"error": "Please enter valid dates in YYYY-MM-DD format."}), 400
    except Exception:
        app.logger.exception("Could not save campus schedule")
        return jsonify({"error": "Could not save schedule. Check Supabase table and permissions."}), 500

@app.route("/api/admin/schedule/<record_id>", methods=["DELETE"])
def delete_admin_schedule(record_id):
    if not admin_authenticated() or not admin_csrf_valid():
        return jsonify({"error": "Unauthorized request."}), 401
    try:
        schedule_table().delete().eq("id", record_id).execute()
        return jsonify({"message": "Schedule item deleted."})
    except Exception:
        app.logger.exception("Could not delete campus schedule item")
        return jsonify({"error": "Could not delete schedule item."}), 500

@app.route("/api/forecast/10-days", methods=["GET"])
def forecast_ten_days():
    try:
        today = datetime.now(IST).date()
        reports = get_all_reports()
        schedules = schedule_records()
        forecast = []
        # Exactly the next 10 calendar days (tomorrow through day 10).
        # Keep the dates visible even when the admin has not entered a schedule.
        for offset in range(1, 11):
            target = today + timedelta(days=offset)
            day_items = []
            for zone in ZONES:
                applicable = []
                for item in schedules:
                    item_zone = item.get("zone")
                    if item_zone and item_zone != zone:
                        continue
                    kind = item.get("schedule_type")
                    if kind == "timetable" and item.get("day_of_week") == target.weekday():
                        applicable.append(item)
                    elif kind in ("holiday", "event"):
                        start = item.get("start_date")
                        end = item.get("end_date") or start
                        if start and start <= target.isoformat() <= end:
                            applicable.append(item)

                # Insights forecast is admin-schedule-only: do not invent baseline
                # forecasts from historical reports when no admin entry applies.
                # Keep the date in the rolling window, but leave this zone blank.
                zone_name = {
                    "Z01": "Square One", "Z02": "Alpha Zone",
                    "Z03": "Sportitorium", "Z04": "Academic Blocks"
                }[zone]
                if not applicable:
                    day_items.append({
                        "zone": zone, "name": zone_name,
                        "level": "", "status": "No timetable", "reason": ""
                    })
                    continue

                holiday = next((x for x in applicable if x.get("schedule_type") == "holiday"), None)
                event = next((x for x in applicable if x.get("schedule_type") == "event"), None)
                weekday_reports = []
                for report in reports:
                    if report.get("zone") != zone or report.get("crowd") not in SCORE_MAP:
                        continue
                    created = parse_created_at(report.get("created_at"))
                    if created and created.astimezone(IST).weekday() == target.weekday():
                        weekday_reports.append(SCORE_MAP[report["crowd"]])
                if holiday and holiday.get("is_full_closure"):
                    level, reason = "Low", "Full closure entered by campus admin"
                    status = "Campus closed"
                elif holiday:
                    base_score = max(1, min(3, round(sum(weekday_reports) / len(weekday_reports)))) if weekday_reports else 2
                    level = LEVEL_MAP[max(1, base_score - 1)]
                    reason, status = "Partial closure entered by campus admin; estimate reduced", "Partial closure"
                elif event and event.get("expected_crowd") in SCORE_MAP:
                    level, reason = event["expected_crowd"], "Admin-entered campus event"
                    status = event.get("title", "Campus event")
                elif weekday_reports:
                    avg = sum(weekday_reports) / len(weekday_reports)
                    level = LEVEL_MAP[max(1, min(3, round(avg)))]
                    reason = "Historical reports from matching weekdays"
                    status = "Estimated"
                    if any(x.get("schedule_type") == "timetable" for x in applicable) and level == "Low":
                        level, reason = "Medium", "Timetable activity adjustment + weekday history"
                elif any(x.get("schedule_type") == "timetable" for x in applicable):
                    level, reason, status = "Medium", "Admin-entered weekly timetable", "Scheduled activity"
                else:
                    level, reason, status = "Medium", "Baseline estimate; limited matching history", "Estimated"
                day_items.append({
                    "zone": zone, "name": zone_name,
                    "level": level, "status": status, "reason": reason
                })
            # Include every date in the rolling window once at least one admin
            # schedule exists. Unscheduled zones/dates remain visibly blank.
            forecast.append({"date": target.isoformat(), "day": target.strftime("%A"), "zones": day_items})
        return jsonify({
            "generated_at": datetime.now(IST).isoformat(),
            "timezone": "Asia/Kolkata",
            "window_start": (today + timedelta(days=1)).isoformat(),
            "window_end": (today + timedelta(days=10)).isoformat(),
            "method": "Next 10 calendar days. Forecast entries appear only where admin timetable, holiday or event data applies; unscheduled zones remain blank. Not a guaranteed or trained ML prediction.",
            "forecast": forecast
        })
    except Exception:
        app.logger.exception("Could not generate ten-day forecast")
        return jsonify({"error": "Could not generate ten-day forecast. Check Supabase connection and campus_schedule table."}), 500



@app.route("/service-worker.js")
def service_worker():
    response = app.send_static_file("service-worker.js")
    response.headers["Content-Type"] = "application/javascript"
    return response


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
