from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score

IST = ZoneInfo("Asia/Kolkata")

ZONES = ["Z01", "Z02", "Z03", "Z04"]

SCORES = {
    "Low": 1,
    "Medium": 2,
    "High": 3
}

LEVELS = {
    1: "Low",
    2: "Medium",
    3: "High"
}


def parse_time(value):
    try:
        dt = datetime.fromisoformat(
            value.replace("Z", "+00:00")
        )

        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)

        return dt.astimezone(IST)

    except Exception:
        return None


def base_features(zone, dt):
    return [
        int(zone[-1]),
        dt.hour,
        dt.minute,
        dt.weekday(),
        dt.month,
        int(dt.weekday() >= 5),
        int(dt.hour in [12, 13]),
        int(dt.hour in [9, 10, 11, 14, 15]),
        int(dt.hour < 9 or dt.hour >= 16)
    ]


def prepare_reports(reports):
    cleaned = []

    for report in reports:
        zone = report.get("zone")
        crowd = report.get("crowd")
        created_at = report.get("created_at")

        if zone not in ZONES or crowd not in SCORES:
            continue

        dt = parse_time(created_at or "")

        if dt is None:
            continue

        cleaned.append({
            "zone": zone,
            "crowd": crowd,
            "score": SCORES[crowd],
            "time": dt
        })

    cleaned.sort(key=lambda x: x["time"])

    return cleaned


def history_features(zone, target_time, history):
    same_zone = [
        row for row in history
        if row["zone"] == zone
        and row["time"] < target_time
    ]

    recent = [
        row for row in same_zone
        if target_time - row["time"] <= timedelta(minutes=90)
    ]

    matching_slot = [
        row for row in same_zone
        if row["time"].weekday() == target_time.weekday()
        and row["time"].hour == target_time.hour
    ]

    recent_avg = (
        sum(row["score"] for row in recent) / len(recent)
        if recent else 0
    )

    slot_avg = (
        sum(row["score"] for row in matching_slot)
        / len(matching_slot)
        if matching_slot else 0
    )

    last_score = (
        same_zone[-1]["score"]
        if same_zone else 0
    )

    return [
        recent_avg,
        len(recent),
        slot_avg,
        len(matching_slot),
        last_score
    ]


def make_features(zone, dt, history):
    return (
        base_features(zone, dt)
        + history_features(zone, dt, history)
    )


def train_campus_model(reports):

    cleaned = prepare_reports(reports)

    if len(cleaned) < 30:
        return None, {
            "status": "insufficient_data",
            "training_reports": len(cleaned),
            "message": "At least 30 valid reports are required."
        }

    if len(set(row["score"] for row in cleaned)) < 2:
        return None, {
            "status": "insufficient_data",
            "training_reports": len(cleaned),
            "message": "More than one crowd level is required."
        }

    X = []
    y = []

    # Each report uses only earlier reports as historical context.
    for index, row in enumerate(cleaned):
        previous_reports = cleaned[:index]

        features = make_features(
            row["zone"],
            row["time"],
            previous_reports
        )

        X.append(features)
        y.append(row["score"])

    accuracy = None

    # Chronological validation: older data trains,
    # newer data tests the model.
    split = int(len(X) * 0.80)

    if split > 0 and split < len(X):
        X_train = X[:split]
        X_test = X[split:]

        y_train = y[:split]
        y_test = y[split:]

        if len(set(y_train)) >= 2 and len(set(y_test)) >= 2:

            test_model = RandomForestClassifier(
                n_estimators=200,
                max_depth=10,
                min_samples_leaf=2,
                random_state=42,
                class_weight="balanced"
            )

            test_model.fit(X_train, y_train)

            accuracy = round(
                accuracy_score(
                    y_test,
                    test_model.predict(X_test)
                ) * 100,
                2
            )

    model = RandomForestClassifier(
        n_estimators=200,
        max_depth=10,
        min_samples_leaf=2,
        random_state=42,
        class_weight="balanced"
    )

    model.fit(X, y)

    # Keep historical data available for future predictions.
    model.campus_history = cleaned

    return model, {
        "status": "trained",
        "training_reports": len(cleaned),
        "accuracy": accuracy,
        "model": "Random Forest with Historical Features",
        "features": [
            "Zone",
            "Hour and minute",
            "Weekday and month",
            "Lunch-time indicator",
            "Class-hours indicator",
            "Recent 90-minute crowd average",
            "Same weekday and hour average",
            "Last known crowd level"
        ]
    }


def predict_future(model, minutes_ahead=15):

    now = datetime.now(IST)

    target = now + timedelta(minutes=minutes_ahead)

    history = getattr(model, "campus_history", [])

    predictions = []

    for zone in ZONES:

        features = [
            make_features(zone, target, history)
        ]

        probabilities = model.predict_proba(features)[0]

        classes = model.classes_

        best_index = probabilities.argmax()

        predicted_score = int(classes[best_index])

        predictions.append({
            "zone": zone,
            "minutes_ahead": minutes_ahead,
            "target_time": target.strftime("%I:%M %p"),
            "predicted_crowd": LEVELS[predicted_score],
            "confidence": round(
                float(probabilities[best_index]) * 100,
                1
            ),
            "source": "Random Forest AI",
            "experimental": True
        })

    return predictions
