from flask import Flask, request, jsonify, render_template
from supabase import create_client, Client
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import os
from ai_engine import train_campus_model, predict_future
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
