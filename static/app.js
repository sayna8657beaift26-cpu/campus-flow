const form = document.getElementById("reportForm");

// ==========================================
// LIVE CAMPUS CROWD STATUS
// ==========================================

let statusBox = document.getElementById("zoneStatus");

if (!statusBox) {
    statusBox = document.createElement("div");
    statusBox.id = "zoneStatus";

    const heading = document.createElement("h2");
    heading.textContent = "Live Campus Crowd Status";

    statusBox.appendChild(heading);

    if (form && form.parentElement) {
        form.parentElement.insertBefore(statusBox, form);
    } else {
        document.body.prepend(statusBox);
    }
}

async function loadZoneStatus() {
    try {
        const response = await fetch("/api/zones/status");

        if (!response.ok) {
            throw new Error("Unable to fetch crowd status");
        }

        const zones = await response.json();

        statusBox.innerHTML =
            "<h2>Campus Crowd Status (last 60 minutes)</h2>";

        zones.forEach(zone => {
            const card = document.createElement("div");

            const crowdClass = {
                High: "crowd-high",
                Medium: "crowd-medium",
                Low: "crowd-low",
                "Very Low": "crowd-low",
                "No recent reports": "crowd-none",
                "No reports": "crowd-none"
            };

            card.className =
                "zone-card " +
                (crowdClass[zone.crowd] || "crowd-none");

            const names = {
                Z01: "Square One",
                Z02: "Alpha Zone",
                Z03: "Sportitorium",
                Z04: "Academic Blocks"
            };

            const title = document.createElement("h3");
            title.textContent =
                `${zone.zone} — ${names[zone.zone] || ""}`;

            const crowd = document.createElement("p");

            crowd.textContent =
                zone.status === "recent"
                    ? `Crowd from recent reports: ${zone.crowd}`
                    : zone.status === "stale"
                        ? "Crowd status: No recent reports"
                        : "Crowd status: No reports yet";

            const count = document.createElement("p");

            count.textContent =
                zone.status === "recent"
                    ? `Reports counted in last hour: ${zone.reports_count}`
                    : "Reports counted in last hour: 0";

            const studentEstimate = document.createElement("p");

            const estimateRanges =
                zone.zone === "Z02" || zone.zone === "Z03"
                    ? {
                        High: "70–80",
                        Medium: "50–55",
                        "Very Low": "30–35"
                    }
                    : {
                        High: "200–250",
                        Medium: "130–150",
                        Low: "80–100"
                    };

            const estimated =
                zone.estimated_students ||
                estimateRanges[zone.crowd];

            studentEstimate.textContent =
                zone.status === "recent" && estimated
                    ? `Estimated students (based on reported level): ${estimated}`
                    : "Estimated students: Not available";

            const updated = document.createElement("p");

            if (zone.last_updated) {
                const age = zone.age_minutes ?? 0;

                updated.textContent =
                    `Last report: ${new Date(zone.last_updated).toLocaleString()} (${age} min ago)`;
            } else {
                updated.textContent =
                    "No student reports submitted yet.";
            }

            card.append(
                title,
                crowd,
                studentEstimate,
                count,
                updated
            );

            statusBox.appendChild(card);
        });

    } catch (error) {
        statusBox.textContent =
            "Unable to load crowd status.";

        console.error(error);
    }
}


// ==========================================
// LOAD ALL CROWD REPORTS
// ==========================================

async function loadReports() {
    const reportsBox = document.getElementById("reports");

    if (!reportsBox) return;

    try {
        const response = await fetch("/api/reports");

        if (!response.ok) {
            throw new Error("Unable to load reports");
        }

        const reports = await response.json();

        reportsBox.innerHTML = "";

        if (reports.length === 0) {
            reportsBox.textContent =
                "No reports submitted yet.";
            return;
        }

        reports.forEach(report => {
            const card = document.createElement("div");

            card.className = "zone-card";

            const title = document.createElement("h3");
            title.textContent = report.zone;

            const crowd = document.createElement("p");
            crowd.textContent = "Crowd: " + report.crowd;

            const note = document.createElement("p");
            note.textContent =
                "Note: " + (report.note || "No note");

            card.append(title, crowd, note);

            reportsBox.appendChild(card);
        });

    } catch (error) {
        reportsBox.textContent =
            "Unable to load reports.";

        console.error(error);
    }
}


// ==========================================
// CROWD OPTIONS BASED ON SELECTED ZONE
// ==========================================

const zoneSelect = document.getElementById("zone");
const crowdSelect = document.getElementById("crowd");

function updateCrowdOptions() {
    if (!zoneSelect || !crowdSelect) return;

    const specialZone =
        ["Z02", "Z03"].includes(zoneSelect.value);

    const options = specialZone
        ? [
            ["Very Low", "Very Low · 30–35 students"],
            ["Medium", "Medium · 50–55 students"],
            ["High", "High · 70–80 students"]
        ]
        : [
            ["Low", "Low · Easy to move"],
            ["Medium", "Medium · Some crowd"],
            ["High", "High · Very crowded"]
        ];

    crowdSelect.innerHTML =
        '<option value="">Choose crowd level</option>' +
        options.map(([value, label]) =>
            `<option value="${value}">${label}</option>`
        ).join("");
}

zoneSelect?.addEventListener("change", updateCrowdOptions);

updateCrowdOptions();


// ==========================================
// SUBMIT CROWD REPORT
// ==========================================

if (form) {
    form.addEventListener("submit", async function(event) {
        event.preventDefault();

        const zone =
            document.getElementById("zone").value;

        const crowd =
            document.getElementById("crowd").value;

        const note =
            document.getElementById("note").value;

        try {
            const response = await fetch("/api/reports", {
                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    zone: zone,
                    crowd: crowd,
                    note: note
                })
            });

            const result = await response.json();

            document.getElementById("message").textContent =
                result.message || result.error;

            if (response.ok) {
                form.reset();

                await loadReports();
                await loadZoneStatus();
            }

        } catch (error) {
            document.getElementById("message").textContent =
                "Something went wrong!";

            console.error(error);
        }
    });
}


// ==========================================
// INITIAL DATA LOADING
// ==========================================

loadReports();
loadZoneStatus();

setInterval(loadZoneStatus, 30000);


// ==========================================
// CROWD PREDICTIONS
// ==========================================

async function loadPredictions() {
    const box = document.getElementById("predictions");

    if (!box) return;

    const zoneNames = {
        Z01: "Square One",
        Z02: "Alpha Zone",
        Z03: "Sportitorium",
        Z04: "Academic Blocks"
    };

    const levelClass = {
        High: "crowd-high",
        Medium: "crowd-medium",
        Low: "crowd-low",
        Off: "crowd-off"
    };

    try {
        const response = await fetch("/api/predictions");

        if (!response.ok) {
            throw new Error("Prediction API error");
        }

        const data = await response.json();

        box.innerHTML = "";

        const scheduleHeading =
            document.createElement("h3");

        scheduleHeading.textContent =
            "Current Schedule-Based Estimates";

        box.appendChild(scheduleHeading);

        (data.predictions || []).forEach(item => {
            const card = document.createElement("div");

            card.className =
                "zone-card prediction-card";

            card.classList.add(
                levelClass[item.predicted_crowd] ||
                "crowd-unknown"
            );

            const title = document.createElement("h3");

            title.textContent =
                zoneNames[item.zone] || item.zone;

            const crowd = document.createElement("h4");

            crowd.textContent =
                "Current schedule estimate: " +
                item.predicted_crowd;

            const studentEstimate =
                document.createElement("p");

            studentEstimate.textContent =
                item.estimated_students
                    ? "Estimated students: " +
                      item.estimated_students
                    : "Estimated students: Not available";

            const reason = document.createElement("p");

            reason.textContent =
                item.reason ||
                "No schedule estimate available";

            card.append(
                title,
                crowd,
                studentEstimate,
                reason
            );

            box.appendChild(card);
        });

        const futureHeading =
            document.createElement("h3");

        futureHeading.textContent =
            "Crowd Outlook: Next 15, 30 & 60 Minutes";

        box.appendChild(futureHeading);

        const note = document.createElement("p");

        note.textContent =
            data.prediction_note ||
            "Future estimates are experimental and depend on available reports.";

        box.appendChild(note);

        (data.future_predictions || []).forEach(item => {
            const card = document.createElement("div");

            card.className =
                "zone-card prediction-card";

            card.classList.add(
                levelClass[item.predicted_crowd] ||
                "crowd-unknown"
            );

            const title = document.createElement("h3");

            title.textContent =
                `${zoneNames[item.zone] || item.zone} · +${item.minutes_ahead} min`;

            const time = document.createElement("p");

            time.textContent =
                "Target time: " + item.target_time;

            const crowd = document.createElement("h4");

            crowd.textContent =
                "Estimated crowd: " + item.predicted_crowd;

            const studentEstimate =
                document.createElement("p");

            studentEstimate.textContent =
                item.estimated_students
                    ? "Estimated students: " +
                      item.estimated_students
                    : "Estimated students: Not available";

            const source = document.createElement("p");

            source.textContent =
                "Basis: " + item.source;

            const reason = document.createElement("p");

            reason.textContent = item.reason;

            const confidence =
                document.createElement("small");

            confidence.textContent =
                `${item.confidence} · ${item.historical_reports} reports from ${item.historical_days} previous days`;

            card.append(
                title,
                time,
                crowd,
                studentEstimate,
                source,
                reason,
                confidence
            );

            box.appendChild(card);
        });

    } catch (error) {
        box.textContent =
            "Unable to load predictions. Check that the CampusFlow server is running.";

        console.error(error);
    }
}

loadPredictions();

setInterval(loadPredictions, 30000);


// ==========================================
// REAL CAMPUS MAP
// ==========================================

const CAMPUS_ZONES = {
    Z01: {
        name: "Square One",
        lat: 30.5150914,
        lng: 76.6598685
    },

    Z02: {
        name: "Alpha Zone",
        lat: 30.5171165,
        lng: 76.6593599
    },

    Z03: {
        name: "Sportitorium",
        lat: 30.5158635,
        lng: 76.6581428
    },

    Z04: {
        name: "Academic Blocks",
        lat: 30.5140054,
        lng: 76.6602444
    }
};

let campusLeafletMap = null;

let roadTiles = null;
let satelliteTiles = null;

let zoneMapMarkers = {};

let activeMapLayer = "satellite";


function crowdColour(level) {
    return {
        High: "#dc2626",
        Medium: "#d97706",
        Low: "#16a34a",
        "Very Low": "#16a34a",
        Off: "#64748b",
        "No reports": "#64748b"
    }[level] || "#64748b";
}


// ==========================================
// REFRESH MAP
// ==========================================

function refreshCampusMap() {
    if (!campusLeafletMap) return;

    requestAnimationFrame(() => {
        campusLeafletMap.invalidateSize({
            animate: false,
            pan: false
        });

        if (activeMapLayer === "road" && roadTiles) {
            roadTiles.redraw();
        } else if (satelliteTiles) {
            satelliteTiles.redraw();
        }
    });
}


// ==========================================
// INITIALIZE CAMPUS MAP
// ==========================================

function initCampusMap() {
    const mapElement =
        document.getElementById("campusMap");

    if (!mapElement || typeof L === "undefined") {
        if (mapElement) {
            mapElement.textContent =
                "Map library could not load. Check your internet connection and refresh.";
        }

        return;
    }

    // Prevent duplicate Leaflet initialization.
    if (campusLeafletMap) {
        refreshCampusMap();
        return;
    }

    const allPoints =
        Object.values(CAMPUS_ZONES).map(z => [
            z.lat,
            z.lng
        ]);

    campusLeafletMap = L.map(mapElement, {
        zoomControl: true,
        scrollWheelZoom: true
    });

    window.campusMapInstance = campusLeafletMap;

    roadTiles = L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
            maxZoom: 19,
            attribution:
                '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        }
    );

    satelliteTiles = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
            maxZoom: 19,
            attribution: "Tiles &copy; Esri"
        }
    );

    satelliteTiles.addTo(campusLeafletMap);

    Object.entries(CAMPUS_ZONES).forEach(
        ([zone, info]) => {
            const marker = L.circleMarker(
                [info.lat, info.lng],
                {
                    radius: 10,
                    color: "#ffffff",
                    weight: 3,
                    fillColor: "#64748b",
                    fillOpacity: 1
                }
            ).addTo(campusLeafletMap);

            marker.bindTooltip(
                `${zone} · ${info.name}`,
                {
                    direction: "top",
                    offset: [0, -8]
                }
            );

            marker.on("click", () =>
                showZoneDetails(zone)
            );

            zoneMapMarkers[zone] = marker;
        }
    );

    campusLeafletMap.fitBounds(allPoints, {
        padding: [35, 35],
        maxZoom: 17
    });

    document.getElementById("roadLayerBtn")
        ?.addEventListener("click", () =>
            setCampusLayer("road")
        );

    document.getElementById("satelliteLayerBtn")
        ?.addEventListener("click", () =>
            setCampusLayer("satellite")
        );

    document.getElementById("fitCampusBtn")
        ?.addEventListener("click", () => {
            campusLeafletMap.fitBounds(allPoints, {
                padding: [35, 35],
                maxZoom: 17
            });
        });

    updateMapMarkers();

    [150, 400, 800, 1200].forEach(delay => {
        setTimeout(refreshCampusMap, delay);
    });
}


// ==========================================
// MAP REFRESH EVENTS
// ==========================================

document.addEventListener("click", event => {
    const exploreButton = event.target.closest(
        '[data-page-link="explore"]'
    );

    if (exploreButton) {
        [100, 300, 600, 1000].forEach(delay => {
            setTimeout(refreshCampusMap, delay);
        });
    }
});

window.addEventListener("resize", refreshCampusMap);

window.addEventListener("pageshow", refreshCampusMap);

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        refreshCampusMap();
    }
});


// ==========================================
// MAP LAYER SWITCHING
// ==========================================

function setCampusLayer(layer) {
    if (!campusLeafletMap) return;

    if (layer === "road") {
        campusLeafletMap.removeLayer(satelliteTiles);
        roadTiles.addTo(campusLeafletMap);
    } else {
        campusLeafletMap.removeLayer(roadTiles);
        satelliteTiles.addTo(campusLeafletMap);
    }

    activeMapLayer = layer;

    document.getElementById("roadLayerBtn")
        ?.classList.toggle("active", layer === "road");

    document.getElementById("satelliteLayerBtn")
        ?.classList.toggle("active", layer === "satellite");
}


// ==========================================
// SHOW ZONE DETAILS
// ==========================================

async function showZoneDetails(zone) {
    const details =
        document.getElementById("zoneDetails");

    const info = CAMPUS_ZONES[zone];

    if (!details || !info) return;

    details.innerHTML =
        `<h3>${zone} — ${info.name}</h3><p>Loading crowd information…</p>`;

    try {
        const [
            statusResponse,
            predictionResponse
        ] = await Promise.all([
            fetch("/api/zones/status"),
            fetch("/api/predictions")
        ]);

        if (
            !statusResponse.ok ||
            !predictionResponse.ok
        ) {
            throw new Error("Crowd API unavailable");
        }

        const statuses = await statusResponse.json();

        const predictionData =
            await predictionResponse.json();

        const current = statuses.find(
            item => item.zone === zone
        );

        const prediction =
            (predictionData.predictions || []).find(
                item => item.zone === zone
            );

        details.innerHTML = "";

        const title = document.createElement("h3");

        title.textContent =
            `${zone} — ${info.name}`;

        const currentLine = document.createElement("p");

        currentLine.textContent =
            current?.status === "recent"
                ? `Recent crowd level (last hour): ${current.crowd}`
                : current?.status === "stale"
                    ? "Recent crowd level: No recent reports"
                    : "Recent crowd level: No reports yet";

        const countLine = document.createElement("p");

        countLine.textContent =
            `Reports counted in last hour: ${current?.reports_count ?? 0}`;

        const actualEstimateLine =
            document.createElement("p");

        actualEstimateLine.textContent =
            current?.status === "recent" &&
            current?.estimated_students
                ? `Estimated students (based on reported level): ${current.estimated_students}`
                : "Estimated students from recent reports: Not available";

        const updatedLine = document.createElement("p");

        updatedLine.textContent =
            current?.last_updated
                ? `Last report: ${new Date(current.last_updated).toLocaleString()} (${current.age_minutes} min ago)`
                : "No student reports submitted yet.";

        const predictionLine =
            document.createElement("p");

        predictionLine.textContent =
            `Schedule-based estimate: ${prediction?.predicted_crowd || "No estimate"}`;

        const scheduleCountLine =
            document.createElement("p");

        scheduleCountLine.textContent =
            prediction?.estimated_students
                ? `Schedule-based estimated students: ${prediction.estimated_students}`
                : "Schedule-based estimated students: Not available";

        const reasonLine = document.createElement("p");

        reasonLine.textContent =
            prediction?.reason ||
            "No schedule estimate available.";

        const noteLine = document.createElement("small");

        noteLine.textContent =
            "Recent crowd level is calculated from student-submitted reports in the last 60 minutes. Schedule estimate is a separate rule-based forecast.";

        details.append(
            title,
            currentLine,
            actualEstimateLine,
            countLine,
            updatedLine,
            predictionLine,
            scheduleCountLine,
            reasonLine,
            noteLine
        );

        campusLeafletMap?.setView(
            [info.lat, info.lng],
            Math.max(campusLeafletMap.getZoom(), 17)
        );

    } catch (error) {
        details.textContent =
            "Unable to load zone information. Check that the CampusFlow server is running.";

        console.error(error);
    }
}


// ==========================================
// UPDATE MAP MARKERS
// ==========================================

async function updateMapMarkers() {
    if (!campusLeafletMap) return;

    try {
        const [
            statusResponse,
            predictionResponse
        ] = await Promise.all([
            fetch("/api/zones/status"),
            fetch("/api/predictions")
        ]);

        if (
            !statusResponse.ok ||
            !predictionResponse.ok
        ) {
            throw new Error("Map status API unavailable");
        }

        const statuses = await statusResponse.json();

        const predictionData =
            await predictionResponse.json();

        Object.keys(CAMPUS_ZONES).forEach(zone => {
            const status = statuses.find(
                item => item.zone === zone
            );

            const prediction =
                (predictionData.predictions || []).find(
                    item => item.zone === zone
                );

            const hasRecentReports =
                status?.status === "recent";

            const level = hasRecentReports
                ? status.crowd
                : (prediction?.predicted_crowd || "Off");

            const marker = zoneMapMarkers[zone];

            if (marker) {
                marker.setStyle({
                    fillColor: crowdColour(level)
                });
            }

            const sourceLabel = hasRecentReports
                ? `${status.reports_count} reports in last hour`
                : `Schedule estimate: ${level}`;

            const studentRange = hasRecentReports
                ? status.estimated_students
                : prediction?.estimated_students;

            const studentLabel = studentRange
                ? ` · Estimated students: ${studentRange}`
                : "";

            if (marker) {
                marker.bindTooltip(
                    `${zone} · ${CAMPUS_ZONES[zone].name} · ${level}${studentLabel} · ${sourceLabel}`,
                    {
                        direction: "top",
                        offset: [0, -8]
                    }
                );
            }
        });

    } catch (error) {
        console.warn(
            "Map marker update failed:",
            error
        );
    }
}


// ==========================================
// INITIALIZE MAP WHEN DOM IS READY
// ==========================================

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        initCampusMap,
        { once: true }
    );
} else {
    initCampusMap();
}

setInterval(updateMapMarkers, 30000);


// ==========================================
// ANALYTICS
// ==========================================
// IMPORTANT:
// Do not create Chart.js charts in this file.
// static/analytics.js is the ONLY controller
// for Insights graphs, zoneChart and dailyChart.
// This prevents the "Canvas is already in use" error.


// ==========================================
// SERVICE WORKER
// ==========================================

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("/service-worker.js")
            .then(registration => {
                console.log(
                    "CampusFlow PWA Ready!",
                    registration
                );
            })
            .catch(error => {
                console.log(
                    "Service Worker Error:",
                    error
                );
            });
    });
}
