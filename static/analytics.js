(() => {
    "use strict";

    const $ = id => document.getElementById(id);

    const chartRefs = {};

    const zones = ["Z01", "Z02", "Z03", "Z04"];

    const fmtHour = value => {
        const h = Number(value);
        return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
    };

    async function getJSON(url) {
        const response = await fetch(url, {
            headers: {
                Accept: "application/json"
            }
        });

        if (!response.ok) {
            throw new Error(`${url}: ${response.status}`);
        }

        return response.json();
    }

    // ==========================================
    // CHART DESIGN - TITLES ABOVE, LEGENDS BELOW
    // ==========================================

    function drawChart(id, type, labels, datasets, stacked = false) {

        const canvas = $(id);

        if (!canvas || !window.Chart) return;

        if (chartRefs[id]) {
            chartRefs[id].destroy();
        }

        chartRefs[id] = new Chart(canvas, {

            type: type,

            data: {
                labels: labels,
                datasets: datasets
            },

            options: {

                responsive: true,

                maintainAspectRatio: false,

                layout: {
                    padding: {
                        top: 8,
                        bottom: 5,
                        left: 4,
                        right: 4
                    }
                },

                plugins: {

                    legend: {

                        display: true,

                        position: "bottom",

                        align: "center",

                        labels: {

                            color: "#a9bdd2",

                            padding: 18,

                            boxWidth: 10,

                            boxHeight: 10,

                            usePointStyle: true,

                            pointStyle: "circle",

                            font: {
                                size: 11,
                                weight: "600"
                            }
                        }
                    },

                    tooltip: {
                        enabled: true
                    }
                },

                scales: {

                    x: {

                        stacked: stacked,

                        ticks: {
                            color: "#91a7bf",

                            font: {
                                size: 10
                            }
                        },

                        grid: {
                            color: "rgba(160,190,220,.07)"
                        }
                    },

                    y: {

                        stacked: stacked,

                        beginAtZero: true,

                        ticks: {

                            color: "#91a7bf",

                            precision: 0,

                            font: {
                                size: 10
                            }
                        },

                        grid: {
                            color: "rgba(160,190,220,.07)"
                        }
                    }
                }
            }
        });
    }


    // ==========================================
    // ZONE x HOUR HEATMAP
    // ==========================================

    function renderHeatmap(rows) {

        const box = $("cfHeatmap");

        if (!box) return;

        const max = Math.max(
            1,
            ...rows.map(row => Number(row.total) || 0)
        );

        let table = `
            <table class="cf-heat">
                <thead>
                    <tr>
                        <th>ZONE</th>
                        ${Array.from(
                            { length: 24 },
                            (_, hour) => `<th>${hour}</th>`
                        ).join("")}
                    </tr>
                </thead>
                <tbody>
        `;

        zones.forEach(zone => {

            table += `<tr><th>${zone}</th>`;

            for (let hour = 0; hour < 24; hour++) {

                const row = rows.find(item =>
                    item.zone === zone &&
                    Number(item.hour) === hour
                );

                const count = Number(row?.total) || 0;

                const alpha = count
                    ? (0.13 + 0.82 * count / max)
                    : 0.035;

                table += `
                    <td
                        title="${zone} · ${fmtHour(hour)} · ${count} reports"
                        style="background:rgba(77,216,198,${alpha})"
                    >
                        ${count || ""}
                    </td>
                `;
            }

            table += "</tr>";
        });

        box.innerHTML = table + "</tbody></table>";
    }


    // ==========================================
    // HISTORICAL ANALYTICS
    // ==========================================

    async function loadHistoricalInsights() {

        try {

            const data = await getJSON("/api/analytics/detailed");

            if ($("cfTotal")) {
                $("cfTotal").textContent =
                    data.total_reports ?? 0;
            }

            const hourly = data.hourly || [];

            const peak = [...hourly].sort(
                (a, b) =>
                    Number(b.total) - Number(a.total)
            )[0];

            if ($("cfPeak")) {
                $("cfPeak").textContent =
                    peak ? fmtHour(peak.hour) : "—";
            }

            if ($("cfPeakCount")) {
                $("cfPeakCount").textContent =
                    peak
                        ? `${peak.total} reports at this hour`
                        : "No hourly records";
            }

            if ($("cfWeekday")) {
                $("cfWeekday").textContent =
                    data.weekday_weekend?.Weekday?.total ?? 0;
            }

            if ($("cfWeekend")) {
                $("cfWeekend").textContent =
                    data.weekday_weekend?.Weekend?.total ?? 0;
            }


            // ----------------------------------
            // GRAPH 1: 24-HOUR CROWD ACTIVITY
            // ----------------------------------

            drawChart(

                "cfHourlyChart",

                "line",

                Array.from(
                    { length: 24 },
                    (_, h) => fmtHour(h)
                ),

                [

                    {
                        label: "High",

                        data: Array.from(
                            { length: 24 },
                            (_, h) =>
                                Number(
                                    hourly.find(
                                        x => Number(x.hour) === h
                                    )?.High
                                ) || 0
                        ),

                        borderColor: "#ff7185",

                        backgroundColor: "#ff7185",

                        tension: 0.35,

                        pointRadius: 3
                    },

                    {
                        label: "Medium",

                        data: Array.from(
                            { length: 24 },
                            (_, h) =>
                                Number(
                                    hourly.find(
                                        x => Number(x.hour) === h
                                    )?.Medium
                                ) || 0
                        ),

                        borderColor: "#f5c66b",

                        backgroundColor: "#f5c66b",

                        tension: 0.35,

                        pointRadius: 3
                    },

                    {
                        label: "Low",

                        data: Array.from(
                            { length: 24 },
                            (_, h) =>
                                Number(
                                    hourly.find(
                                        x => Number(x.hour) === h
                                    )?.Low
                                ) || 0
                        ),

                        borderColor: "#54d6a0",

                        backgroundColor: "#54d6a0",

                        tension: 0.35,

                        pointRadius: 3
                    }

                ]

            );


            // ----------------------------------
            // GRAPH 2: WEEKDAY VS WEEKEND
            // ----------------------------------

            const types = [
                "Weekday",
                "Weekend"
            ];

            const comparison =
                data.weekday_weekend || {};

            drawChart(

                "cfWeekChart",

                "bar",

                types,

                [

                    {
                        label: "High",

                        data: types.map(
                            t => comparison[t]?.High || 0
                        ),

                        backgroundColor: "#ff7185",

                        stack: "crowd"
                    },

                    {
                        label: "Medium",

                        data: types.map(
                            t => comparison[t]?.Medium || 0
                        ),

                        backgroundColor: "#f5c66b",

                        stack: "crowd"
                    },

                    {
                        label: "Low",

                        data: types.map(
                            t => comparison[t]?.Low || 0
                        ),

                        backgroundColor: "#54d6a0",

                        stack: "crowd"
                    }

                ],

                true

            );


            // ----------------------------------
            // GRAPH 3: ZONE-WISE HOURLY ACTIVITY
            // ----------------------------------

            const rows = data.zone_hourly || [];

            const colors = {

                Z01: "#4b9cff",

                Z02: "#54d6a0",

                Z03: "#ff7185",

                Z04: "#a78bfa"

            };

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
                            Number(
                                rows.find(
                                    x =>
                                        x.zone === zone &&
                                        Number(x.hour) === h
                                )?.total
                            ) || 0
                    ),

                    backgroundColor: colors[zone]

                }))

            );


            // HEATMAP

            renderHeatmap(rows);

        } catch (error) {

            console.error(
                "CampusFlow historical analytics:",
                error
            );

            if ($("cfHeatmap")) {

                $("cfHeatmap").textContent =
                    "Historical analytics could not be loaded. Refresh and try again.";

            }
        }
    }


    // ==========================================
    // 7-DAY FORECAST
    // ==========================================

    async function loadSevenDayForecast() {

        const box = $("cfSevenDay");

        if (!box) return;

        try {

            const data = await getJSON("/api/forecast/7-days");

            box.innerHTML = "";

            (data.forecast || []).forEach(day => {

                const section =
                    document.createElement("article");

                section.className = "cf-day";


                // DAY HEADER

                const heading =
                    document.createElement("div");

                heading.className = "cf-day-head";

                const dayName =
                    document.createElement("strong");

                dayName.textContent = day.day || "Day";

                const date =
                    document.createElement("span");

                date.textContent = day.date || "";

                heading.append(dayName, date);

                section.appendChild(heading);


                // ZONE GRID

                const grid =
                    document.createElement("div");

                grid.className = "cf-day-grid";


                (day.zones || []).forEach(zone => {

                    const card =
                        document.createElement("div");

                    card.className = "cf-day-zone";


                    const title =
                        document.createElement("h4");

                    const names = {

                        Z01: "Square One",

                        Z02: "Alpha Zone",

                        Z03: "Sportitorium",

                        Z04: "Academic Blocks"

                    };

                    title.textContent =
                        `${zone.zone} · ${names[zone.zone] || ""}`;

                    card.appendChild(title);


                    // TIME SLOTS

                    (zone.slots || []).forEach(slot => {

                        const line =
                            document.createElement("div");

                        line.className = "cf-slot";


                        const time =
                            document.createElement("span");

                        time.textContent =
                            slot.time || "—";


                        const level =
                            document.createElement("b");

                        level.textContent =
                            slot.crowd || "Unavailable";


                        level.style.color =
                            slot.crowd === "High"
                                ? "#ff7185"
                                : slot.crowd === "Medium"
                                    ? "#f5c66b"
                                    : slot.crowd === "Low"
                                        ? "#54d6a0"
                                        : "#9aabc1";


                        line.append(time, level);

                        card.appendChild(line);


                        const meta =
                            document.createElement("small");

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


    // ==========================================
    // INITIALIZE
    // ==========================================

    document.addEventListener("DOMContentLoaded", () => {

        loadHistoricalInsights();

        loadSevenDayForecast();

    });

})();
