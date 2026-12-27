/* CampusFlow — Prediction vs Actual (Improved Version) */
(() => {
  'use strict';

  const STORAGE_KEY = 'campusflow_ai_predictions_v2';
  const LEGACY_KEY = 'campusflow_ai_predictions_v1';

  const ZONE_NAMES = {
    Z01: 'Square One',
    Z02: 'Alpha Zone',
    Z03: 'Sportitorium',
    Z04: 'Academic Blocks'
  };

  const CHECK_EVERY_MS = 60 * 1000;
  const CAPTURE_EVERY_MS = 15 * 60 * 1000;
  const MATCH_WINDOW_MS = 10 * 60 * 1000;

  const read = key => {
    try {
      return JSON.parse(localStorage.getItem(key) || '[]');
    } catch (_) {
      return [];
    }
  };

  const save = rows => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows.slice(-300)));
  };

  const parseDate = value => {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  };

  const dateText = value => {
    const d = parseDate(value);
    return d
      ? d.toLocaleString('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short'
        })
      : 'Time unavailable';
  };

  const escapeHTML = value =>
    String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));

  function loadRecords() {
    let rows = read(STORAGE_KEY);

    if (!rows.length) {
      rows = read(LEGACY_KEY);
    }

    // Remove duplicate predictions from the same zone and 15-minute slot.
    const unique = new Map();

    rows.forEach(row => {
      const zone = row.zone;
      const target = parseDate(row.target_at || row.target_time);

      if (!zone || !target) return;

      const slot = Math.floor(
        target.getTime() / CAPTURE_EVERY_MS
      );

      const key = `${zone}:${slot}`;
      const previous = unique.get(key);

      if (
        !previous ||
        new Date(row.predicted_at || 0) >
        new Date(previous.predicted_at || 0)
      ) {
        unique.set(key, row);
      }
    });

    const clean = [...unique.values()]
      .sort((a, b) =>
        new Date(a.predicted_at || 0) -
        new Date(b.predicted_at || 0)
      )
      .slice(-300);

    save(clean);
    return clean;
  }

  async function getJSON(url) {
    const response = await fetch(url, {
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error(`Request failed: ${response.status}`);
    }

    return response.json();
  }

  async function capturePredictions() {
    const payload = await getJSON('/api/ai/predictions');

    const predictions = Array.isArray(payload.predictions)
      ? payload.predictions
      : Array.isArray(payload.results)
        ? payload.results
        : [];

    if (!predictions.length) return;

    const rows = loadRecords();
    const now = new Date();

    predictions.forEach(p => {
      const zone = p.zone;

      const target = parseDate(
        p.target_time ||
        p.target_at ||
        p.target_datetime
      );

      if (!zone || !target) return;

      const slot = Math.floor(
        target.getTime() / CAPTURE_EVERY_MS
      );

      const key = `${zone}:${slot}`;

      const alreadyExists = rows.some(r => {
        const oldTarget = parseDate(
          r.target_at || r.target_time
        );

        if (!oldTarget) return false;

        const oldSlot = Math.floor(
          oldTarget.getTime() / CAPTURE_EVERY_MS
        );

        return `${r.zone}:${oldSlot}` === key;
      });

      if (alreadyExists) return;

      rows.push({
        zone,
        predicted_crowd:
          p.predicted_crowd ||
          p.prediction ||
          p.crowd ||
          'Unknown',

        confidence: p.confidence ?? null,
        predicted_at: now.toISOString(),
        target_at: target.toISOString(),
        actual_crowd: null,
        status: 'pending'
      });
    });

    save(rows);
  }

  async function validatePending() {
    const rows = loadRecords();

    if (!rows.length) return;

    const reports = await getJSON('/api/reports');

    if (!Array.isArray(reports)) return;

    const now = Date.now();
    let changed = false;

    rows.forEach(row => {
      if (row.status !== 'pending') return;

      const target = parseDate(
        row.target_at || row.target_time
      );

      if (!target) return;

      // Wait until the full 10-minute matching window ends.
      if (
        now <
        target.getTime() + MATCH_WINDOW_MS
      ) {
        return;
      }

      // Only reports submitted AFTER the forecast target count.
      const matches = reports.filter(report => {
        if (
          report.zone !== row.zone ||
          !report.created_at
        ) {
          return false;
        }

        const submitted = parseDate(report.created_at);

        return submitted &&
          submitted.getTime() >= target.getTime() &&
          submitted.getTime() <=
            target.getTime() + MATCH_WINDOW_MS;
      });

      if (matches.length) {
        const counts = {};

        matches.forEach(report => {
          counts[report.crowd] =
            (counts[report.crowd] || 0) + 1;
        });

        const actual = Object.entries(counts)
          .sort((a, b) => b[1] - a[1])[0][0];

        row.actual_crowd = actual;
        row.status = 'checked';

        row.correct =
          String(actual).toLowerCase() ===
          String(row.predicted_crowd).toLowerCase();

      } else {
        row.status = 'no-report';
      }

      changed = true;
    });

    if (changed) {
      save(rows);
    }
  }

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

  function render() {
    const panel = ensurePanel();

    if (!panel) return;

    const rows = loadRecords();

    const checked = rows.filter(
      r => r.status === 'checked'
    );

    const correct = checked.filter(
      r => r.correct
    ).length;

    const pending = rows.filter(
      r => r.status === 'pending'
    ).length;

    const noReport = rows.filter(
      r => r.status === 'no-report'
    ).length;

    const rate = checked.length
      ? `${Math.round(
          correct / checked.length * 100
        )}%`
      : '—';

    // Display only the latest prediction for each zone.
    const latestByZone = new Map();

    rows.forEach(row => {
      const previous = latestByZone.get(row.zone);

      if (
        !previous ||
        new Date(row.predicted_at || 0) >
        new Date(previous.predicted_at || 0)
      ) {
        latestByZone.set(row.zone, row);
      }
    });

    const cards = [...latestByZone.values()]
      .sort((a, b) => a.zone.localeCompare(b.zone))
      .map(row => {
        const status = row.status === 'checked'
          ? `Actual report: ${escapeHTML(row.actual_crowd)} · ${
              row.correct ? 'Match' : 'Different'
            }`
          : row.status === 'no-report'
            ? 'No matching student report received'
            : 'Waiting for matching report';

        const badge = row.status === 'checked'
          ? (row.correct ? 'MATCH' : 'MISMATCH')
          : row.status === 'no-report'
            ? 'NO REPORT'
            : 'PENDING';

        return `
          <article style="
            padding:14px;
            border:1px solid #29415d;
            border-radius:10px;
            background:#11263d;
            min-width:0;
          ">
            <div style="
              display:flex;
              justify-content:space-between;
              gap:8px;
              align-items:center;
            ">
              <strong>
                ${escapeHTML(
                  ZONE_NAMES[row.zone] || row.zone
                )}
              </strong>

              <small style="
                letter-spacing:.08em;
                color:#8eb9df;
              ">
                ${badge}
              </small>
            </div>

            <p style="
              margin:10px 0 5px;
              color:#b9cce0;
              font-size:13px;
            ">
              AI prediction:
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
              Target: ${escapeHTML(
                dateText(row.target_at || row.target_time)
              )}
            </small>
          </article>
        `;
      }).join('');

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
            Latest forecast per zone. Match rate uses
            only forecasts with student reports.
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
        grid-template-columns:repeat(4,minmax(0,1fr));
        gap:10px;
        margin:18px 0;
      ">
        <div style="
          padding:13px;
          border:1px solid #29415d;
          border-radius:9px;
          background:#11263d;
        ">
          <small>Predictions checked</small>
          <div style="font-size:25px;font-weight:700;">
            ${checked.length}
          </div>
        </div>

        <div style="
          padding:13px;
          border:1px solid #29415d;
          border-radius:9px;
          background:#11263d;
        ">
          <small>Correct predictions</small>
          <div style="font-size:25px;font-weight:700;">
            ${correct}
          </div>
        </div>

        <div style="
          padding:13px;
          border:1px solid #29415d;
          border-radius:9px;
          background:#11263d;
        ">
          <small>Reported match rate</small>
          <div style="font-size:25px;font-weight:700;">
            ${rate}
          </div>
        </div>

        <div style="
          padding:13px;
          border:1px solid #29415d;
          border-radius:9px;
          background:#11263d;
        ">
          <small>Awaiting / no report</small>
          <div style="font-size:25px;font-weight:700;">
            ${pending} / ${noReport}
          </div>
        </div>
      </div>

      <div style="
        display:grid;
        grid-template-columns:repeat(auto-fit,minmax(210px,1fr));
        gap:10px;
      ">
        ${
          cards ||
          '<p style="color:#a9bfd5;">Waiting for the first AI forecast...</p>'
        }
      </div>

      <p style="
        margin:14px 0 0;
        color:#829bb5;
        font-size:10px;
        line-height:1.5;
      ">
        Validation is stored in this browser only.
        A missing report is not counted as a wrong prediction.
        Student-submitted reports are estimates, not verified ground truth.
      </p>
    `;

    const button = document.getElementById(
      'cfAiValidationRefresh'
    );

    if (button) {
      button.addEventListener('click', runCycle);
    }
  }

  async function runCycle() {
    try {
      await capturePredictions();
      await validatePending();
    } catch (error) {
      console.warn(
        'CampusFlow validation update:',
        error
      );
    }

    render();
  }

  document.addEventListener('DOMContentLoaded', () => {
    render();
    runCycle();

    setInterval(
      runCycle,
      CHECK_EVERY_MS
    );
  });

})();
