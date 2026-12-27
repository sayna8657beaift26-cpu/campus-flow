// CAMPUSFLOW — AI PREDICTION VALIDATION

(() => {
    const STORAGE_KEY = "campusflow_ai_predictions_v1";
    const ZONES = ["Z01", "Z02", "Z03", "Z04"];

    const ZONE_NAMES = {
        Z01: "Square One",
        Z02: "Alpha Zone",
        Z03: "Sportitorium",
        Z04: "Academic Blocks"
    };

    const VALID_LEVELS = ["Low", "Medium", "High"];

    function getSaved() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
        } catch {
            return [];
        }
    }

    function saveSaved(data) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.slice(-200)));
    }

    function createPanel() {
        if (document.getElementById("aiValidationPanel")) return;

        const aiHeading = [...document.querySelectorAll("h2")]
            .find(el => el.textContent.trim() === "AI Crowd Predictions");

        if (!aiHeading) return;

        const aiCard = aiHeading.closest(".panel-section, .section-block, section");

        if (!aiCard) return;

        const panel = document.createElement("section");
        panel.id = "aiValidationPanel";
        panel.className = "panel-section";
        panel.style.marginTop = "24px";

        panel.innerHTML = `
            <div class="section-heading">
                <div>
                    <div class="eyebrow">MODEL PERFORMANCE</div>
                    <h2>Prediction vs Actual</h2>
                    <p>Compare AI forecasts with student-submitted reports.</p>
                </div>
                <span class="map-badge">AI VALIDATION</span>
            </div>

            <div class="analytics-cards">
                <div class="analytics-card">
                    <span>Predictions checked</span>
                    <p id="aiChecked">0</p>
                </div>

                <div class="analytics-card">
                    <span>Correct predictions</span>
                    <p id="aiCorrect">0</p>
                </div>

                <div class="analytics-card">
                    <span>Match rate</span>
                    <p id="aiMatchRate">—</p>
                </div>

                <div class="analytics-card">
                    <span>Waiting for reports</span>
                    <p id="aiPending">0</p>
                </div>
            </div>

            <div id="aiValidationRows" class="reports-grid">
                Waiting for AI predictions...
            </div>

            <p class="map-disclaimer">
                Validation uses reports available to this browser's saved
                prediction history. A missing report is not counted as an
                incorrect prediction. This is an experimental comparison,
                not verified crowd-count accuracy.
            </p>
        `;

        aiCard.after(panel);
    }

    function recordPredictions(predictions) {
        const saved = getSaved();
        const now = Date.now();

        predictions.forEach(item => {
            if (!ZONES.includes(item.zone)) return;
            if (!VALID_LEVELS.includes(item.predicted_crowd)) return;

            const duplicate = saved.some(entry =>
                entry.zone === item.zone &&
                entry.predicted_at > now - 60000
            );

            if (duplicate) return;

            saved.push({
                zone: item.zone,
                predicted: item.predicted_crowd,
                predicted_at: now,
                target_at: now + (item.minutes_ahead || 15) * 60000,
                actual: null,
                report_id: null,
                checked: false
            });
        });

        saveSaved(saved);
    }

    async function checkActualReports() {
        const saved = getSaved();

        if (!saved.length) {
            renderResults(saved);
            return;
        }

        try {
            const response = await fetch("/api/reports");

            if (!response.ok) throw new Error("Reports unavailable");

            const reports = await response.json();

            saved.forEach(entry => {
                if (entry.checked) return;

                const target = entry.target_at;

                const matchingReports = reports
                    .filter(report => {
                        if (report.zone !== entry.zone) return false;
                        if (!VALID_LEVELS.includes(report.crowd)) return false;

                        const reportTime = new Date(report.created_at).getTime();

                        if (!Number.isFinite(reportTime)) return false;

                        // Allow reports within 10 minutes of forecast target.
                        return Math.abs(reportTime - target) <= 10 * 60000;
                    })
                    .sort((a, b) =>
                        Math.abs(new Date(a.created_at).getTime() - target) -
                        Math.abs(new Date(b.created_at).getTime() - target)
                    );

                if (matchingReports.length) {
                    const report = matchingReports[0];

                    entry.actual = report.crowd;
                    entry.report_id = report.id;
                    entry.checked = true;
                }
            });

            saveSaved(saved);
            renderResults(saved);

        } catch (error) {
            console.error("AI validation error:", error);
        }
    }

    function renderResults(saved) {
        const checked = saved.filter(item => item.checked);
        const correct = checked.filter(item => item.actual === item.predicted);
        const pending = saved.filter(item => !item.checked);

        const checkedEl = document.getElementById("aiChecked");
        if (!checkedEl) return;

        document.getElementById("aiChecked").textContent = checked.length;
        document.getElementById("aiCorrect").textContent = correct.length;

        document.getElementById("aiMatchRate").textContent =
            checked.length
                ? ((correct.length / checked.length) * 100).toFixed(1) + "%"
                : "—";

        document.getElementById("aiPending").textContent = pending.length;

        const rows = document.getElementById("aiValidationRows");

        if (!saved.length) {
            rows.textContent = "No predictions recorded yet.";
            return;
        }

        rows.innerHTML = "";

        saved.slice(-8).reverse().forEach(item => {
            const card = document.createElement("article");
            card.className = "zone-card";

            const title = document.createElement("h3");
            title.textContent = ZONE_NAMES[item.zone] || item.zone;

            const predicted = document.createElement("p");
            predicted.textContent = "AI prediction: " + item.predicted;

            const actual = document.createElement("p");
            actual.textContent = item.checked
                ? "Actual report: " + item.actual
                : "Actual report: Waiting for matching report";

            const result = document.createElement("p");

            if (item.checked) {
                result.textContent = item.actual === item.predicted
                    ? "Result: Match"
                    : "Result: Different";
            } else {
                result.textContent = "Result: Pending";
            }

            card.append(title, predicted, actual, result);
            rows.appendChild(card);
        });
    }

    async function loadAIValidation() {
        createPanel();

        try {
            const response = await fetch("/api/ai/predictions");

            if (!response.ok) throw new Error("AI API unavailable");

            const data = await response.json();

            if (data.predictions) {
                recordPredictions(data.predictions);
            }

            await checkActualReports();

        } catch (error) {
            console.error("Could not load AI predictions:", error);
        }
    }

    document.addEventListener("DOMContentLoaded", () => {
        createPanel();
        loadAIValidation();

        setInterval(loadAIValidation, 60000);
    });
})();
