/* CampusFlow - Prediction vs Actual */

(() => {
    'use strict';

    const ZONE_NAMES = {
        Z01: 'Square One',
        Z02: 'Alpha Zone',
        Z03: 'Sportitorium',
        Z04: 'Academic Blocks'
    };

    let refreshInProgress = false;

    // HTML safety
    function escapeHTML(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[ch]));
    }

    // API request
    async function getJSON(url, options = {}) {

        const response = await fetch(url, {
            cache: 'no-store',
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...(options.headers || {})
            }
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.details ||
                data.error ||
                `Request failed: ${response.status}`
            );
        }

        return data;
    }

    // Save only one prediction per zone per 15-minute cycle
    async function capturePredictions() {

        const payload = await getJSON('/api/ai/predictions');

        const predictions = Array.isArray(payload.predictions)
            ? payload.predictions
            : [];

        const now = new Date();
        const cycleMs = 15 * 60 * 1000;

        const cycleStart = Math.floor(now.getTime() / cycleMs);

        const predictionTime = new Date(
            cycleStart * cycleMs
        ).toISOString();

        const targetAt = new Date(
            (cycleStart + 1) * cycleMs
        ).toISOString();

        for (const item of predictions) {

            if (
                !item.zone ||
                !item.predicted_crowd ||
                !ZONE_NAMES[item.zone]
            ) {
                continue;
            }

            await getJSON('/api/ai/validation/predictions', {
                method: 'POST',

                body: JSON.stringify({
                    zone: item.zone,
                    predicted_crowd: item.predicted_crowd,
                    predicted_at: predictionTime,
                    target_at: targetAt
                })
            });
        }
    }

    // Create dashboard panel
    function ensurePanel() {

        let panel = document.getElementById(
            'cf-ai-validation-panel'
        );

        if (panel) return panel;

        const anchor = document.getElementById(
            'cf-ai-dashboard'
        );

        if (!anchor) return null;

        panel = document.createElement('section');

        panel.id = 'cf-ai-validation-panel';
        panel.className = 'panel-section cf-intel';

        panel.style.cssText = `
            margin-top:28px;
            padding:22px;
            border:1px solid #263b55;
            border-radius:14px;
            background:#0d1c30;
            color:#eaf2ff;
        `;

        anchor.insertAdjacentElement('afterend', panel);

        return panel;
    }

    // Get only latest prediction for each zone
    function getLatestFour(predictions) {

        const latestByZone = {};

        predictions.forEach(row => {

            if (!ZONE_NAMES[row.zone]) return;

            const existing = latestByZone[row.zone];

            const currentTime = new Date(
                row.target_at || row.predicted_at
            ).getTime();

            const existingTime = existing
                ? new Date(
                    existing.target_at || existing.predicted_at
                  ).getTime()
                : 0;

            if (!existing || currentTime > existingTime) {
                latestByZone[row.zone] = row;
            }
        });

        // Always keep a fixed zone order
        return ['Z01', 'Z02', 'Z03', 'Z04']
            .map(zone => latestByZone[zone])
            .filter(Boolean);
    }

    // Build one prediction card
    function createCard(row) {

        const zoneName = ZONE_NAMES[row.zone];

        let badge = 'PENDING';
        let status = 'Waiting for report';

        if (row.status === 'checked') {

            badge = row.correct ? 'MATCH' : 'MISMATCH';

            status = `Actual: ${escapeHTML(
                row.actual_crowd || 'Unknown'
            )}`;

        } else if (row.status === 'no-report') {

            badge = 'NO REPORT';
            status = 'No matching student report';
        }

        const target = row.target_at
            ? new Date(row.target_at).toLocaleString('en-IN', {
                dateStyle: 'medium',
                timeStyle: 'short'
            })
            : '—';

        return `
            <article style="
                padding:14px;
                border:1px solid #29415d;
                border-radius:10px;
                background:#11263d;
            ">

                <div style="
                    display:flex;
                    justify-content:space-between;
                    align-items:center;
                    gap:8px;
                ">

                    <strong>
                        ${escapeHTML(zoneName)}
                    </strong>

                    <small>${badge}</small>

                </div>

                <p style="
                    margin:10px 0 5px;
                    color:#b9cce0;
                    font-size:13px;
                ">
                    AI Prediction:
                    <strong>
                        ${escapeHTML(row.predicted_crowd)}
                    </strong>
                </p>

                <p style="
                    margin:5px 0;
                    color:#b9cce0;
                    font-size:12px;
                ">
                    ${status}
                </p>

                <small style="color:#829bb5;">
                    Target: ${escapeHTML(target)}
                </small>

            </article>
        `;
    }

    // Refresh dashboard
    async function refreshDashboard() {

        if (refreshInProgress) return;

        const panel = ensurePanel();

        if (!panel) return;

        refreshInProgress = true;

        panel.innerHTML = `
            <p style="color:#a9bfd5">
                Updating predictions...
            </p>
        `;

        try {

            // Save current predictions
            await capturePredictions();

            // Get database statistics
            const data = await getJSON(
                '/api/ai/validation/stats'
            );

            // Only latest prediction of each zone
            const latestPredictions = getLatestFour(
                data.predictions || []
            );

            // Calculate metrics using only these four
            const checked = latestPredictions.filter(
                row => row.status === 'checked'
            ).length;

            const correct = latestPredictions.filter(
                row => row.status === 'checked' && row.correct
            ).length;

            const pending = latestPredictions.filter(
                row => row.status === 'pending'
            ).length;

            const noReport = latestPredictions.filter(
                row => row.status === 'no-report'
            ).length;

            const matchRate = checked > 0
                ? ((correct / checked) * 100).toFixed(1) + '%'
                : '—';

            // Exactly four zone cards
            const cards = latestPredictions
                .map(createCard)
                .join('');

            panel.innerHTML = `

                <div style="
                    display:flex;
                    justify-content:space-between;
                    align-items:center;
                    gap:12px;
                    flex-wrap:wrap;
                ">

                    <div>

                        <div style="
                            font-size:10px;
                            letter-spacing:.18em;
                            color:#62d7c4;
                            font-weight:700;
                        ">
                            MODEL PERFORMANCE
                        </div>

                        <h2 style="
                            margin:5px 0;
                            font-size:22px;
                        ">
                            Prediction vs Actual
                        </h2>

                        <p style="
                            margin:0;
                            color:#a9bfd5;
                            font-size:12px;
                        ">
                            Latest AI prediction for each campus zone.
                        </p>

                    </div>

                    <button
                        id="cfAiValidationRefresh"
                        type="button"
                        style="
                            padding:9px 15px;
                            border:1px solid #42617f;
                            border-radius:20px;
                            background:#132b44;
                            color:#d9ecff;
                            cursor:pointer;
                        "
                    >
                        Refresh
                    </button>

                </div>

                <div style="
                    display:grid;
                    grid-template-columns:
                    repeat(auto-fit,minmax(130px,1fr));
                    gap:10px;
                    margin:18px 0;
                ">

                    <div class="validation-card">
                        <small>Total predictions</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${latestPredictions.length}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Checked</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${checked}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Correct</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${correct}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Reported match rate</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${matchRate}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Pending / no report</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${pending} / ${noReport}
                        </div>
                    </div>

                </div>

                <div style="
                    display:grid;
                    grid-template-columns:
                    repeat(auto-fit,minmax(210px,1fr));
                    gap:10px;
                ">

                    ${
                        cards ||
                        '<p style="color:#a9bfd5">No predictions available yet.</p>'
                    }

                </div>

                <p style="
                    margin:14px 0 0;
                    color:#829bb5;
                    font-size:10px;
                    line-height:1.5;
                ">
                    Match rate is based on student-submitted reports.
                    These reports are not verified ground truth.
                </p>

            `;

            document
                .getElementById('cfAiValidationRefresh')
                ?.addEventListener('click', refreshDashboard);

        } catch (error) {

            panel.innerHTML = `

                <h2>Prediction vs Actual</h2>

                <p style="color:#ffb7b7">
                    Could not load validation:
                    ${escapeHTML(error.message)}
                </p>

                <button
                    id="cfAiValidationRefresh"
                    type="button"
                >
                    Try again
                </button>

            `;

            document
                .getElementById('cfAiValidationRefresh')
                ?.addEventListener('click', refreshDashboard);

        } finally {

            refreshInProgress = false;
        }
    }

    // Start dashboard
    document.addEventListener('DOMContentLoaded', () => {

        refreshDashboard();

        // Refresh dashboard every five minutes
        window.setInterval(
            refreshDashboard,
            5 * 60 * 1000
        );

    });

})();
