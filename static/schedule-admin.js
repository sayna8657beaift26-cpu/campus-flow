(() => {
    "use strict";

    const $ = (id) => document.getElementById(id);
    let csrfToken = "";

    // API REQUEST
    async function api(url, options = {}) {

        const headers = {
            "Content-Type": "application/json",
            ...(options.headers || {})
        };

        if (csrfToken) {
            headers["X-CSRF-Token"] = csrfToken;
        }

        const response = await fetch(url, {
            credentials: "same-origin",
            ...options,
            headers
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            throw new Error(data.error || "Request failed.");
        }

        return data;
    }

    // SHOW MESSAGE
    function showMessage(id, message, isError = false) {

        const el = $(id);

        if (!el) return;

        el.textContent = message;

        el.style.color = isError
            ? "#b91c1c"
            : "#15803d";
    }

    // FORM DATA
    function formObject(form) {

        const fd = new FormData(form);
        const out = {};

        for (const [key, value] of fd.entries()) {
            out[key] = value;
        }

        form.querySelectorAll('input[type="checkbox"]').forEach(input => {
            out[input.name] = input.checked;
        });

        if (out.day_of_week !== undefined) {
            out.day_of_week = Number(out.day_of_week);
        }

        return out;
    }

    // HTML ESCAPE
    function escapeHTML(value) {

        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]);
    }

    // LOGIN / ADMIN VIEW
    function setAdminView(authenticated) {

        if ($("cfAdminLogin")) {
            $("cfAdminLogin").hidden = authenticated;
        }

        if ($("cfAdminPanel")) {
            $("cfAdminPanel").hidden = !authenticated;
        }
    }

    // CHECK LOGIN STATUS
    async function checkAdmin() {

        try {

            const status = await api("/api/admin/status");

            csrfToken = status.csrf_token || "";

            setAdminView(status.authenticated);

            if (status.authenticated) {
                await loadSchedule();
            }

        } catch (error) {

            setAdminView(false);

            showMessage(
                "cfAdminLoginMessage",
                error.message,
                true
            );
        }
    }

    // LOAD SAVED SCHEDULE
    async function loadSchedule() {

        const list = $("cfAdminScheduleList");

        if (!list) return;

        list.textContent = "Loading schedule...";

        try {

            const items = await api("/api/admin/schedule");

            if (!items.length) {

                list.textContent = "No schedule items added yet.";

                return;
            }

            const weekdays = [
                "Monday",
                "Tuesday",
                "Wednesday",
                "Thursday",
                "Friday",
                "Saturday",
                "Sunday"
            ];

            list.innerHTML = items.map(item => {

                const date = item.start_date
                    ? `${item.start_date}${
                        item.end_date &&
                        item.end_date !== item.start_date
                        ? " to " + item.end_date
                        : ""
                    }`
                    : (weekdays[item.day_of_week] || "");

                const time = item.start_time
                    ? ` · ${item.start_time}${
                        item.end_time
                        ? "–" + item.end_time
                        : ""
                    }`
                    : "";

                return `
                    <div class="cf-admin-row">

                        <div>

                            <strong>
                                ${escapeHTML(item.title)}
                            </strong>

                            <small>
                                ${escapeHTML(item.schedule_type)}
                                ·
                                ${escapeHTML(item.zone || "All zones")}
                                ·
                                ${escapeHTML(date + time)}
                            </small>

                        </div>

                        <button
                            class="cf-delete-btn"
                            data-delete-id="${escapeHTML(item.id)}"
                            type="button">

                            Delete

                        </button>

                    </div>
                `;

            }).join("");

        } catch (error) {

            list.textContent = error.message;
        }
    }

    // SAVE SCHEDULE FORM
    async function saveForm(form, type) {

        const payload = formObject(form);

        payload.schedule_type = type;

        try {

            await api("/api/admin/schedule", {

                method: "POST",

                body: JSON.stringify(payload)

            });

            form.reset();

            showMessage(
                "cfAdminMessage",
                "Saved successfully."
            );

            await loadSchedule();

            await loadForecast();

        } catch (error) {

            showMessage(
                "cfAdminMessage",
                error.message,
                true
            );
        }
    }

    // NEXT 10 DAYS FORECAST
    async function loadForecast() {

        const root = $("cfTenDayForecast");

        if (!root) return;

        try {

            const data = await api("/api/forecast/10-days");

            root.innerHTML = (data.forecast || []).map(day => `

                <article class="cf-forecast-day">

                    <h3>
                        ${escapeHTML(day.day)},
                        ${escapeHTML(day.date)}
                    </h3>

                    <div class="cf-forecast-zones">

                        ${(day.zones || []).map(zone => `

                            <div class="cf-forecast-zone">

                                <strong>
                                    ${escapeHTML(zone.zone)}
                                    ·
                                    ${escapeHTML(zone.name)}
                                </strong>

                                <span class="cf-level-${escapeHTML(
                                    String(zone.level).toLowerCase()
                                )}">

                                    ${escapeHTML(zone.level)}

                                    ${
                                        zone.status === "Campus closed"
                                        ? " · Closed"
                                        : ""
                                    }

                                </span>

                                <small>
                                    ${escapeHTML(zone.reason)}
                                </small>

                            </div>

                        `).join("")}

                    </div>

                </article>

            `).join("");

        } catch (error) {

            root.textContent = error.message;
        }
    }

    // INITIALIZE
    document.addEventListener("DOMContentLoaded", () => {

        if ($("cfAdminLoginForm")) {

            checkAdmin();

            // LOGIN
            $("cfAdminLoginForm").addEventListener(
                "submit",
                async event => {

                    event.preventDefault();

                    try {

                        const result = await api(
                            "/api/admin/login",
                            {

                                method: "POST",

                                body: JSON.stringify({

                                    username: $("cfAdminUsername").value,

                                    password: $("cfAdminPassword").value

                                })

                            }
                        );

                        csrfToken = result.csrf_token || "";

                        $("cfAdminPassword").value = "";

                        setAdminView(true);

                        showMessage(
                            "cfAdminLoginMessage",
                            "Signed in successfully."
                        );

                        await loadSchedule();

                    } catch (error) {

                        showMessage(
                            "cfAdminLoginMessage",
                            error.message,
                            true
                        );
                    }

                }
            );

            // LOGOUT
            $("cfAdminLogout").addEventListener(
                "click",
                async () => {

                    try {

                        await api(
                            "/api/admin/logout",
                            {
                                method: "POST",
                                body: "{}"
                            }
                        );

                        csrfToken = "";

                        setAdminView(false);

                    } catch (error) {

                        showMessage(
                            "cfAdminMessage",
                            error.message,
                            true
                        );
                    }

                }
            );

            // WEEKLY TIMETABLE
            $("cfTimetableForm").addEventListener(
                "submit",
                event => {

                    event.preventDefault();

                    saveForm(
                        event.currentTarget,
                        "timetable"
                    );

                }
            );

            // HOLIDAY
            $("cfHolidayForm").addEventListener(
                "submit",
                event => {

                    event.preventDefault();

                    saveForm(
                        event.currentTarget,
                        "holiday"
                    );

                }
            );

            // EVENT
            $("cfEventForm").addEventListener(
                "submit",
                event => {

                    event.preventDefault();

                    saveForm(
                        event.currentTarget,
                        "event"
                    );

                }
            );

            // DELETE SCHEDULE
            $("cfAdminScheduleList").addEventListener(
                "click",
                async event => {

                    const button = event.target.closest(
                        "[data-delete-id]"
                    );

                    if (!button) return;

                    if (!confirm("Delete this schedule item?")) {
                        return;
                    }

                    try {

                        await api(
                            "/api/admin/schedule/" +
                            encodeURIComponent(button.dataset.deleteId),
                            {
                                method: "DELETE",
                                body: "{}"
                            }
                        );

                        await loadSchedule();

                        await loadForecast();

                    } catch (error) {

                        showMessage(
                            "cfAdminMessage",
                            error.message,
                            true
                        );
                    }

                }
            );

        }

        // PUBLIC FORECAST
        loadForecast();

    });

})();
