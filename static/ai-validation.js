/* CampusFlow - Shared Prediction vs Actual Dashboard */

(() => {
    'use strict';

    const ZONE_NAMES = {
        Z01: 'Square One',
        Z02: 'Alpha Zone',
        Z03: 'Sportitorium',
        Z04: 'Academic Blocks'
    };

    // HTML safety
    const escapeHTML = value =>
        String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[ch]));

    // API request function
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

    // Save AI predictions into shared Supabase database
    async function capturePredictions() {

        const payload = await getJSON('/api/ai/predictions');

        const predictions = Array.isArray(payload.predictions)
            ? payload.predictions
            : [];

        const predictedAt = new Date();

        for (const item of predictions) {

            if (!item.zone || !item.predicted_crowd) continue;

            const minutesAhead = Number(item.minutes_ahead || 15);

            // Generate valid ISO timestamp
            const targetAt = new Date(
                predictedAt.getTime() +
                minutesAhead * 60 * 1000
            ).toISOString();

            await getJSON('/api/ai/validation/predictions', {

                method: 'POST',

                body: JSON.stringify({

                    zone: item.zone,

                    predicted_crowd: item.predicted_crowd,

                    predicted_at: predictedAt.toISOString(),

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

    // Dashboard refresh
    async function refreshDashboard() {

        const panel = ensurePanel();

        if (!panel) return;

        panel.innerHTML = `
            <p style="color:#a9bfd5">
                Updating prediction validation...
            </p>
        `;

        try {

            // Save latest predictions
            await capturePredictions();

            // Get shared validation statistics
            const data = await getJSON(
                '/api/ai/validation/stats'
            );

            const rate = data.match_rate == null
                ? '—'
                : `${data.match_rate}%`;

            // Generate prediction cards
            const cards = (data.predictions || [])
                .slice(0, 12)
                .map(row => {

                    const status = row.status === 'checked'
                        ? `Actual: ${escapeHTML(row.actual_crowd)} · ${
                            row.correct ? 'Match' : 'Different'
                          }`
                        : row.status === 'no-report'
                            ? 'No matching student report'
                            : 'Waiting for reports';

                    const badge = row.status === 'checked'
                        ? (row.correct ? 'MATCH' : 'MISMATCH')
                        : row.status === 'no-report'
                            ? 'NO REPORT'
                            : 'PENDING';

                    const target = row.target_at
                        ? new Date(row.target_at).toLocaleString(
                            'en-IN',
                            {
                                dateStyle: 'medium',
                                timeStyle: 'short'
                            }
                        )
                        : '—';

                    return `
                        <article style="
                            padding:13px;
                            border:1px solid #29415d;
                            border-radius:10px;
                            background:#11263d;
                        ">

                            <div style="
                                display:flex;
                                justify-content:space-between;
                                gap:8px;
                            ">

                                <strong>
                                    ${escapeHTML(
                                        ZONE_NAMES[row.zone] || row.zone
                                    )}
                                </strong>

                                <small>${badge}</small>

                            </div>

                            <p style="
                                margin:9px 0 4px;
                                color:#b9cce0;
                                font-size:13px;
                            ">
                                AI prediction:
                                <strong>
                                    ${escapeHTML(row.predicted_crowd)}
                                </strong>
                            </p>

                            <p style="
                                margin:4px 0;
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
                })
                .join('');

            // Dashboard UI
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

                        <h2 style="margin:5px 0;font-size:22px;">
                            Prediction vs Actual
                        </h2>

                        <p style="
                            margin:0;
                            color:#a9bfd5;
                            font-size:12px;
                        ">
                            Shared validation history stored in Supabase.
                        </p>

                    </div>

                    <button
                        id="cfAiValidationRefresh"
                        type="button"
                        style="
                            padding:9px 13px;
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
                            ${data.total_predictions ?? 0}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Checked</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${data.checked ?? 0}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Correct</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${data.correct ?? 0}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Reported match rate</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${rate}
                        </div>
                    </div>

                    <div class="validation-card">
                        <small>Pending / no report</small>
                        <div style="font-size:25px;font-weight:700;">
                            ${data.pending ?? 0} /
                            ${data.no_report ?? 0}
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
                        '<p style="color:#a9bfd5">Waiting for the first AI forecast...</p>'
                    }

                </div>

                <p style="
                    margin:14px 0 0;
                    color:#829bb5;
                    font-size:10px;
                    line-height:1.5;
                ">
                    ${escapeHTML(data.note || '')}
                </p>

            `;

            // Refresh button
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
        }
    }

    // Start dashboard
    document.addEventListener('DOMContentLoaded', () => {

        refreshDashboard();

        // Automatic refresh every 5 minutes
        window.setInterval(
            refreshDashboard,
            5 * 60 * 1000
        );

    });

})();
