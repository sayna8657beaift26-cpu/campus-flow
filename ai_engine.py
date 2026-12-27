from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score
from sklearn.model_selection import train_test_split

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


def get_features(zone, dt):
    zone_number = int(zone[-1])

    return [
        zone_number,
        dt.hour,
        dt.minute,
        dt.weekday(),
        dt.month,
        int(dt.weekday() >= 5),
        int(dt.hour in [12, 13]),
        int(dt.hour in [9, 10, 11, 14, 15])
    ]


def train_campus_model(reports):

    X = []
    y = []

    for report in reports:

        zone = report.get("zone")
        crowd = report.get("crowd")
        created_at = report.get("created_at")

        if zone not in ZONES or crowd not in SCORES:
            continue

        try:
            dt = datetime.fromisoformat(
                created_at.replace("Z", "+00:00")
            ).astimezone(IST)
        except Exception:
            continue

        X.append(get_features(zone, dt))
        y.append(SCORES[crowd])

    if len(X) < 30 or len(set(y)) < 2:
        return None, {
            "status": "insufficient_data",
            "training_reports": len(X),
            "message": "More historical reports are required."
        }

    model = RandomForestClassifier(
        n_estimators=150,
        max_depth=8,
        min_samples_leaf=2,
        random_state=42,
        class_weight="balanced"
    )

    accuracy = None

    if len(X) >= 50:
        X_train, X_test, y_train, y_test = train_test_split(
            X,
            y,
            test_size=0.20,
            random_state=42,
            stratify=y
        )

        test_model = RandomForestClassifier(
            n_estimators=150,
            max_depth=8,
            min_samples_leaf=2,
            random_state=42,
            class_weight="balanced"
        )

        test_model.fit(X_train, y_train)

        accuracy = round(
            accuracy_score(y_test, test_model.predict(X_test)) * 100,
            2
        )

    model.fit(X, y)

    return model, {
        "status": "trained",
        "training_reports": len(X),
        "accuracy": accuracy,
        "model": "Random Forest Classifier"
    }


def predict_future(model, minutes_ahead=15):

    now = datetime.now(IST)
    target = now + timedelta(minutes=minutes_ahead)

    predictions = []

    for zone in ZONES:

        features = [get_features(zone, target)]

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
