(() => {
"use strict";

const $ = id => document.getElementById(id);
const chartRefs = {};

const zones = ["Z01", "Z02", "Z03", "Z04"];

const zoneNames = {
  Z01: "Square One",
  Z02: "Alpha Zone",
  Z03: "Sportitorium",
  Z04: "Academic Blocks"
};

const colors = {
  High: "#ff7185",
  Medium: "#f5c66b",
  Low: "#54d6a0",
  Z01: "#4b9cff",
  Z02: "#54d6a0",
  Z03: "#ff7185",
  Z04: "#a78bfa"
};

let allReports = [];
let activeReports = [];
let selectedRange = "all";

const fmtHour = value => {
  const h = Number(value);
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
};

const safeDate = value => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const dayKey = d => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,"0")}-${String(x.getDate()).padStart(2,"0")}`;
};

async function getJSON(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" }
  });

  if (!response.ok) {
    throw new Error(`${url}: ${response.status}`);
  }

  return response.json();
}

/* ANALYTICS FILTERS AND EXPORT BUTTONS */

function injectAnalyticsTools() {
  const section = $("historical-insights");

  if (!section || $("cfAnalyticsTools")) return;

  const tools = document.createElement("div");

  tools.id = "cfAnalyticsTools";
  tools.className = "cf-analytics-tools";

  tools.innerHTML = `
    <label class="cf-filter-label" for="cfDateRange">
      REPORT PERIOD

      <select id="cfDateRange">
        <option value="7">Last 7 days</option>
        <option value="14">Last 14 days</option>
        <option value="30">Last 30 days</option>
        <option value="all" selected>All time</option>
      </select>
    </label>

    <div class="cf-export-actions">
      <button type="button" id="cfExportCsv">
        ↓ Export CSV
      </button>

      <button type="button" id="cfExportPdf">
        ▤ Save PDF
      </button>
    </div>

    <span id="cfFilterStatus" role="status">
      Loading report data…
    </span>
  `;

  const kpis = section.querySelector(".cf-kpis");

  section.insertBefore(
    tools,
    kpis || section.firstChild
  );

  $("cfDateRange").addEventListener("change", event => {
    selectedRange = event.target.value;
    applyFilterAndRender();
  });

  $("cfExportCsv").addEventListener("click", exportCSV);

  $("cfExportPdf").addEventListener("click", () => {
    window.print();
  });
}

/* HEATMAP DETAILS DIALOG */

function injectHeatmapDialog() {
  if ($("cfHeatDetail")) return;

  const dialog = document.createElement("dialog");

  dialog.id = "cfHeatDetail";
  dialog.className = "cf-heat-dialog";

  dialog.innerHTML = `
    <button
      type="button"
      class="cf-dialog-close"
      aria-label="Close"
    >×</button>

    <h3 id="cfHeatTitle">Report details</h3>

    <p id="cfHeatSummary"></p>

    <div id="cfHeatReports"></div>
  `;

  document.body.appendChild(dialog);

  dialog.querySelector(".cf-dialog-close")
    .addEventListener("click", () => dialog.close());

  dialog.addEventListener("click", e => {
    if (e.target === dialog) dialog.close();
  });
}

/* CHART.JS DRAW FUNCTION - FIXED */

function drawChart(id, type, labels, datasets, stacked = false) {

  const canvas = $(id);

  if (!canvas || !window.Chart) return;

  // Destroy existing chart even if it was created elsewhere.
  const existingChart = Chart.getChart(canvas);

  if (existingChart) {
    existingChart.destroy();
  }

  // Clean up our local chart reference.
  if (chartRefs[id]) {
    chartRefs[id].destroy();
    delete chartRefs[id];
  }

  chartRefs[id] = new Chart(canvas, {

    type,

    data: {
      labels,
      datasets
    },

    options: {

      responsive: true,

      maintainAspectRatio: false,

      animation: {
        duration: 500
      },

      plugins: {

        legend: {
          display: true,

          labels: {
            color: "#64748b",
            font: {
              size: 10
            },
            boxWidth: 10
          }
        },

        tooltip: {
          enabled: true
        }
      },

      scales: {

        x: {
          stacked,

          ticks: {
            color: "#64748b",
            font: {
              size: 9
            }
          },

          grid: {
            color: "rgba(100,116,139,.18)"
          }
        },

        y: {
          stacked,

          beginAtZero: true,

          ticks: {
            color: "#64748b",
            precision: 0,

            font: {
              size: 9
            }
          },

          grid: {
            color: "rgba(100,116,139,.18)"
          }
        }
      }
    }
  });
}

/* FILTER REPORTS */

function getFilteredReports() {

  if (selectedRange === "all") {
    return [...allReports];
  }

  const days = Number(selectedRange);

  const cutoff = new Date();

  cutoff.setHours(0, 0, 0, 0);

  cutoff.setDate(
    cutoff.getDate() - (days - 1)
  );

  return allReports.filter(report => {

    const date = safeDate(report.created_at);

    return date && date >= cutoff;

  });
}

/* REPORT DATA AGGREGATION */

function aggregate(reports) {

  const hourly = Array.from(
    { length: 24 },
    (_, hour) => ({
      hour,
      total: 0,
      High: 0,
      Medium: 0,
      Low: 0
    })
  );

  const weekdayWeekend = {

    Weekday: {
      total: 0,
      High: 0,
      Medium: 0,
      Low: 0
    },

    Weekend: {
      total: 0,
      High: 0,
      Medium: 0,
      Low: 0
    }
  };

  const zoneHourly = [];

  const daily = new Map();

  const zoneTotals = Object.fromEntries(
    zones.map(z => [z, 0])
  );

  reports.forEach(report => {

    const date = safeDate(report.created_at);

    if (!date) return;

    const crowd = [
      "High",
      "Medium",
      "Low"
    ].includes(report.crowd)
      ? report.crowd
      : null;

    const hour = date.getHours();

    const period =
      date.getDay() === 0 ||
      date.getDay() === 6
        ? "Weekend"
        : "Weekday";

    hourly[hour].total++;

    if (crowd) {

      hourly[hour][crowd]++;

      weekdayWeekend[period][crowd]++;
    }

    weekdayWeekend[period].total++;

    if (zones.includes(report.zone)) {

      zoneTotals[report.zone]++;

      let row = zoneHourly.find(
        x =>
          x.zone === report.zone &&
          x.hour === hour
      );

      if (!row) {

        row = {
          zone: report.zone,
          hour,
          total: 0
        };

        zoneHourly.push(row);
      }

      row.total++;
    }

    const key = dayKey(date);

    daily.set(
      key,
      (daily.get(key) || 0) + 1
    );

  });

  return {
    hourly,
    weekdayWeekend,
    zoneHourly,
    daily,
    zoneTotals
  };
}

/* HEATMAP */

function renderHeatmap(rows, reports) {

  const box = $("cfHeatmap");

  if (!box) return;

  const max = Math.max(
    1,
    ...rows.map(row => Number(row.total) || 0)
  );

  let table =
    '<table class="cf-heat"><thead><tr><th>ZONE</th>' +

    Array.from(
      { length: 24 },
      (_, hour) => `<th>${hour}</th>`
    ).join("") +

    '</tr></thead><tbody>';

  zones.forEach(zone => {

    table += `<tr><th>${zone}</th>`;

    for (let hour = 0; hour < 24; hour++) {

      const count =
        rows.find(
          item =>
            item.zone === zone &&
            Number(item.hour) === hour
        )?.total || 0;

      const alpha = count
        ? (0.13 + 0.82 * count / max)
        : 0.035;

      table += `
        <td>
          <button
            type="button"
            class="cf-heat-cell"
            data-zone="${zone}"
            data-hour="${hour}"
            title="${zone} · ${fmtHour(hour)} · ${count} reports"
            style="background:rgba(77,216,198,${alpha})"
          >
            ${count || ""}
          </button>
        </td>
      `;
    }

    table += "</tr>";
  });

  box.innerHTML = table + "</tbody></table>";

  box.querySelectorAll(".cf-heat-cell")
    .forEach(button => {

      button.addEventListener("click", () => {

        const zone = button.dataset.zone;

        const hour = Number(button.dataset.hour);

        const matches = reports.filter(r => {

          const d = safeDate(r.created_at);

          return (
            r.zone === zone &&
            d &&
            d.getHours() === hour
          );

        }).sort((a, b) =>
          safeDate(b.created_at) -
          safeDate(a.created_at)
        );

        $("cfHeatTitle").textContent =
          `${zone} · ${zoneNames[zone]} · ${fmtHour(hour)}`;

        $("cfHeatSummary").textContent =
          `${matches.length} report(s) in the selected period.`;

        $("cfHeatReports").innerHTML =
          matches.length
            ? matches.slice(0, 30).map(r => {

                const d = safeDate(r.created_at);

                const when = d
                  ? d.toLocaleString()
                  : "Date unavailable";

                return `
                  <div class="cf-heat-report">
                    <b>${r.crowd || "Unknown"}</b>
                    <span>${when}</span>
                  </div>
                `;

              }).join("")

            : "<p>No reports for this zone and hour in the selected period.</p>";

        const dialog = $("cfHeatDetail");

        if (dialog.showModal) {
          dialog.showModal();
        } else {
          alert(
            `${zone} ${fmtHour(hour)}: ${matches.length} reports`
          );
        }

      });

    });
}

/* RENDER ALL ANALYTICS */

function applyFilterAndRender() {

  activeReports = getFilteredReports();

  const data = aggregate(activeReports);

  const hourly = data.hourly;

  const peak = [...hourly].sort(
    (a, b) => b.total - a.total
  )[0];

  if ($("cfTotal")) {
    $("cfTotal").textContent = activeReports.length;
  }

  if ($("cfPeak")) {
    $("cfPeak").textContent =
      peak?.total ? fmtHour(peak.hour) : "—";
  }

  if ($("cfPeakCount")) {
    $("cfPeakCount").textContent =
      peak?.total
        ? `${peak.total} reports at this hour`
        : "No hourly records";
  }

  if ($("cfWeekday")) {
    $("cfWeekday").textContent =
      data.weekdayWeekend.Weekday.total;
  }

  if ($("cfWeekend")) {
    $("cfWeekend").textContent =
      data.weekdayWeekend.Weekend.total;
  }

  if ($("cfFilterStatus")) {
    $("cfFilterStatus").textContent =
      `Showing ${activeReports.length} of ${allReports.length} reports`;
  }

  /* HOURLY CROWD GRAPH */

  drawChart(
    "cfHourlyChart",
    "line",

    hourly.map(x => fmtHour(x.hour)),

    [
      {
        label: "High",
        data: hourly.map(x => x.High),
        borderColor: colors.High,
        tension: 0.35
      },

      {
        label: "Medium",
        data: hourly.map(x => x.Medium),
        borderColor: colors.Medium,
        tension: 0.35
      },

      {
        label: "Low",
        data: hourly.map(x => x.Low),
        borderColor: colors.Low,
        tension: 0.35
      }
    ]
  );

  /* WEEKDAY VS WEEKEND GRAPH */

  const types = [
    "Weekday",
    "Weekend"
  ];

  drawChart(
    "cfWeekChart",
    "bar",
    types,

    [
      {
        label: "High",

        data: types.map(
          t => data.weekdayWeekend[t].High
        ),

        backgroundColor: colors.High,
        stack: "crowd"
      },

      {
        label: "Medium",

        data: types.map(
          t => data.weekdayWeekend[t].Medium
        ),

        backgroundColor: colors.Medium,
        stack: "crowd"
      },

      {
        label: "Low",

        data: types.map(
          t => data.weekdayWeekend[t].Low
        ),

        backgroundColor: colors.Low,
        stack: "crowd"
      }
    ],

    true
  );

  /* ZONE-WISE HOURLY GRAPH */

  drawChart(
    "cfZoneHourChart",
    "bar",

    Array.from(
      { length: 24 },
      (_, h) => fmtHour(h)
    ),

    zones.map(zone => ({

      label: zone,

      data: Array.from(
        { length: 24 },
        (_, h) =>
          data.zoneHourly.find(
            x =>
              x.zone === zone &&
              x.hour === h
          )?.total || 0
      ),

      backgroundColor: colors[zone]

    }))
  );

  /* ZONE TOTAL GRAPH */

  const zoneChart = $("zoneChart");

  if (zoneChart) {

    drawChart(
      "zoneChart",
      "bar",

      zones.map(z => zoneNames[z]),

      [
        {
          label: "Reports",

          data: zones.map(
            z => data.zoneTotals[z]
          ),

          backgroundColor: zones.map(
            z => colors[z]
          )
        }
      ]
    );
  }

  /* DAILY REPORT GRAPH */

  const dailyEntries = [
    ...data.daily.entries()
  ].sort(
    (a, b) => a[0].localeCompare(b[0])
  );

  drawChart(
    "dailyChart",
    "line",

    dailyEntries.map(x => x[0]),

    [
      {
        label: "Reports",

        data: dailyEntries.map(x => x[1]),

        borderColor: "#4b9cff",

        backgroundColor: "rgba(75,156,255,.15)",

        fill: true,

        tension: 0.3
      }
    ]
  );

  renderHeatmap(
    data.zoneHourly,
    activeReports
  );
}

/* LOAD HISTORICAL REPORTS */

async function loadHistoricalInsights() {

  try {

    const reports = await getJSON("/api/reports");

    if (!Array.isArray(reports)) {
      throw new Error("Unexpected reports response");
    }

    allReports = reports;

    applyFilterAndRender();

  } catch (error) {

    console.error(
      "CampusFlow analytics:",
      error
    );

    if ($("cfFilterStatus")) {
      $("cfFilterStatus").textContent =
        "Could not load report data. Check the reports API and refresh.";
    }

    if ($("cfHeatmap")) {
      $("cfHeatmap").textContent =
        "Analytics could not be loaded. Please refresh and try again.";
    }
  }
}

/* 7-DAY FORECAST */

async function loadSevenDayForecast() {

  const box = $("cfSevenDay");

  if (!box) return;

  try {

    const data = await getJSON("/api/forecast/7-days");

    box.innerHTML = "";

    (data.forecast || []).forEach(day => {

      const section = document.createElement("article");

      section.className = "cf-day";

      const heading = document.createElement("div");

      heading.className = "cf-day-head";

      const dayName = document.createElement("strong");

      dayName.textContent = day.day || "Day";

      const date = document.createElement("span");

      date.textContent = day.date || "";

      heading.append(dayName, date);

      section.appendChild(heading);

      const grid = document.createElement("div");

      grid.className = "cf-day-grid";

      (day.zones || []).forEach(zone => {

        const card = document.createElement("div");

        card.className = "cf-day-zone";

        const title = document.createElement("h4");

        title.textContent =
          `${zone.zone} · ${zoneNames[zone.zone] || ""}`;

        card.appendChild(title);

        (zone.slots || []).forEach(slot => {

          const line = document.createElement("div");

          line.className = "cf-slot";

          const time = document.createElement("span");

          time.textContent = slot.time || "—";

          const level = document.createElement("b");

          level.textContent = slot.crowd || "Unavailable";

          level.style.color =
            colors[slot.crowd] || "#9aabc1";

          line.append(time, level);

          card.appendChild(line);

          const meta = document.createElement("small");

          meta.textContent =
            `${slot.source || "Estimate"} · ${slot.confidence || "—"} confidence`;

          card.appendChild(meta);

        });

        grid.appendChild(card);

      });

      section.appendChild(grid);

      box.appendChild(section);

    });

    if (!data.forecast?.length) {
      box.textContent =
        "No forecast data is available yet.";
    }

  } catch (error) {

    console.error(
      "CampusFlow 7-day forecast:",
      error
    );

    box.textContent =
      "7-day forecast could not be loaded. Refresh and try again.";
  }
}

/* EXPORT CSV */

function exportCSV() {

  if (!activeReports.length) {

    alert(
      "There are no reports in this selected period to export."
    );

    return;
  }

  const headers = [
    "Report ID",
    "Zone",
    "Location",
    "Crowd level",
    "Note",
    "Created at"
  ];

  const rows = activeReports.map(r => [

    r.id ?? "",

    r.zone ?? "",

    zoneNames[r.zone] || "",

    r.crowd ?? "",

    r.note ?? "",

    r.created_at ?? ""

  ]);

  const csv = [headers, ...rows].map(row =>

    row.map(value =>
      `"${String(value).replace(/"/g, '""')}"`
    ).join(",")

  ).join("\r\n");

  const blob = new Blob(
    ["\uFEFF" + csv],
    {
      type: "text/csv;charset=utf-8;"
    }
  );

  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;

  link.download =
    `campusflow-reports-${selectedRange === "all" ? "all-time" : selectedRange + "-days"}.csv`;

  document.body.appendChild(link);

  link.click();

  link.remove();

  URL.revokeObjectURL(url);
}

/* RESIZE CHARTS */

function resizeInsightCharts() {

  window.setTimeout(() => {

    Object.values(chartRefs).forEach(chart => {

      if (
        chart &&
        typeof chart.resize === "function"
      ) {
        chart.resize();
      }

    });

  }, 120);
}

/* INITIALIZATION */

document.addEventListener("DOMContentLoaded", () => {

  injectAnalyticsTools();

  injectHeatmapDialog();

  loadHistoricalInsights();

  loadSevenDayForecast();

  // Resize charts when Insights tab becomes visible.

  const insightsPage = $("page-insights");

  if (
    insightsPage &&
    window.MutationObserver
  ) {

    new MutationObserver(() => {

      if (
        insightsPage.classList.contains("active")
      ) {
        resizeInsightCharts();
      }

    }).observe(
      insightsPage,
      {
        attributes: true,
        attributeFilter: ["class"]
      }
    );
  }

  document.querySelectorAll(
    '[data-page-link="insights"]'
  ).forEach(button => {

    button.addEventListener(
      "click",
      resizeInsightCharts
    );

  });

  window.addEventListener(
    "resize",
    resizeInsightCharts,
    { passive: true }
  );

});

})();
