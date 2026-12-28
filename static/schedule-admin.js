(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let csrfToken = "";

  async function api(url, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
    const response = await fetch(url, { credentials: "same-origin", ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Request failed.");
    return data;
  }
  function showMessage(id, message, isError = false) {
    const el = $(id); if (!el) return;
    el.textContent = message; el.style.color = isError ? "#b91c1c" : "#15803d";
  }
  function formObject(form) {
    const fd = new FormData(form), out = {};
    for (const [key, value] of fd.entries()) out[key] = value;
    form.querySelectorAll('input[type="checkbox"]').forEach(x => out[x.name] = x.checked);
    if (out.day_of_week !== undefined) out.day_of_week = Number(out.day_of_week);
    return out;
  }
  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }
  function setAdminView(authenticated) {
    $("cfAdminLogin").hidden = authenticated;
    $("cfAdminPanel").hidden = !authenticated;
  }
  async function checkAdmin() {
    try {
      const status = await api("/api/admin/status");
      csrfToken = status.csrf_token || "";
      setAdminView(status.authenticated);
      if (status.authenticated) await loadSchedule();
    } catch (err) {
      setAdminView(false);
      showMessage("cfAdminLoginMessage", err.message, true);
    }
  }
  async function loadSchedule() {
    const list = $("cfAdminScheduleList");
    list.textContent = "Loading schedule…";
    try {
      const items = await api("/api/admin/schedule");
      if (!items.length) { list.textContent = "No schedule items added yet."; return; }
      list.innerHTML = items.map(item => {
        const date = item.start_date ? `${item.start_date}${item.end_date && item.end_date !== item.start_date ? " to " + item.end_date : ""}` : ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][item.day_of_week] || "";
        const time = item.start_time ? ` · ${item.start_time}${item.end_time ? "–" + item.end_time : ""}` : "";
        return `<div class="cf-admin-row"><div><strong>${escapeHTML(item.title)}</strong><small>${escapeHTML(item.schedule_type)} · ${escapeHTML(item.zone || "All zones")} · ${escapeHTML(date + time)}</small></div><button class="cf-delete-btn" data-delete-id="${escapeHTML(item.id)}" type="button">Delete</button></div>`;
      }).join("");
    } catch (err) { list.textContent = err.message; }
  }
  async function saveForm(form, type) {
    const payload = formObject(form); payload.schedule_type = type;
    try {
      await api("/api/admin/schedule", { method: "POST", body: JSON.stringify(payload) });
      form.reset();
      showMessage("cfAdminMessage", "Saved successfully.");
      await loadSchedule();
      loadForecast();
    } catch (err) { showMessage("cfAdminMessage", err.message, true); }
  }
  async function loadForecast() {
    const root = $("cfTenDayForecast"); if (!root) return;
    const zones = [
      ["Z01", "Square One"], ["Z02", "Alpha Zone"],
      ["Z03", "Sportitorium"], ["Z04", "Academic Blocks"]
    ];
    const levelClass = level => level ? String(level).toLowerCase().replace(/[^a-z-]/g, "") : "none";
    const levelRank = { Low: 1, Medium: 2, High: 3 };
    const cell = z => {
      const level = z && z.level ? z.level : "";
      const status = z && z.status === "Campus closed" ? "Closed" : (level ? "Scheduled" : "No schedule");
      return `<span class="cf-forecast-cell ${levelClass(level)}">${escapeHTML(level || "—")}<small>${status}</small></span>`;
    };
    try {
      const data = await api("/api/forecast/10-days");
      const days = Array.isArray(data.forecast) ? data.forecast : [];
      if (!days.length) {
        root.innerHTML = `<div class="cf-forecast-empty">No timetable forecast is available yet. Add a timetable, holiday or event from Admin to see it here.</div>`;
        return;
      }
      const firstDay = days[0];
      const firstZones = zones.map(([code, name]) => (firstDay.zones || []).find(z => z.zone === code) || {zone:code,name,level:"",status:"No timetable",reason:""});
      const allZoneEntries = days.flatMap(day => day.zones || []);
      const scheduledEntries = allZoneEntries.filter(z => z.level || (z.status && z.status !== "No timetable")).length;
      const levels = allZoneEntries.map(z => z.level).filter(Boolean);
      const overall = levels.length ? levels.reduce((best, level) => (levelRank[level] || 0) > (levelRank[best] || 0) ? level : best, "Low") : "No scheduled level";
      const prettyDate = value => {
        const d = new Date(`${value}T00:00:00`);
        return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("en-IN", {day:"2-digit",month:"short",year:"numeric"});
      };
      const zoneCards = firstZones.map(z => `<article class="cf-forecast-zone-card"><div class="zone-code">${escapeHTML(z.zone)} ZONE</div><h3>${escapeHTML(z.name)}</h3><div class="zone-status">${escapeHTML(z.status || "No timetable")}${z.reason ? ` · ${escapeHTML(z.reason)}` : ""}</div><span class="cf-forecast-level ${levelClass(z.level)}">${escapeHTML(z.level || "No schedule")}</span></article>`).join("");
      const rows = days.map((day, index) => {
        const byZone = new Map((day.zones || []).map(z => [z.zone, z]));
        const rowZones = zones.map(([code]) => byZone.get(code) || {level:"",status:"No timetable"});
        const count = rowZones.filter(z => z.level || (z.status && z.status !== "No timetable")).length;
        const dayLevels = rowZones.map(z => z.level).filter(Boolean);
        const dayOverall = dayLevels.length ? dayLevels.reduce((best, level) => (levelRank[level] || 0) > (levelRank[best] || 0) ? level : best, "Low") : "—";
        return `<tr${index === 0 ? ' class="is-next-day"' : ""}><td>${escapeHTML(prettyDate(day.date))}</td><td>${escapeHTML(day.day || "")}</td>${rowZones.map(z => `<td>${cell(z)}</td>`).join("")}<td>${count}/4</td><td><span class="cf-forecast-cell ${levelClass(dayOverall)}">${escapeHTML(dayOverall)}</span></td></tr>`;
      }).join("");
      root.innerHTML = `
        <div class="cf-forecast-zone-cards">${zoneCards}</div>
        <div class="cf-forecast-summary">
          <div class="cf-forecast-summary-item"><div><div class="cf-forecast-summary-label">Scheduled zone entries · 10 days</div><div class="cf-forecast-summary-value">${scheduledEntries}</div></div></div>
          <div class="cf-forecast-summary-item"><div><div class="cf-forecast-summary-label">Highest scheduled crowd level</div><div class="cf-forecast-summary-value">${escapeHTML(overall)}</div></div></div>
        </div>
        <section class="cf-forecast-table-card">
          <div class="cf-forecast-table-head"><h3>10-Day Timetable</h3><span>ADMIN SCHEDULE · ESTIMATES ONLY</span></div>
          <div class="cf-forecast-table-scroll"><table class="cf-forecast-table"><thead><tr><th>Date</th><th>Day</th><th>Z01</th><th>Z02</th><th>Z03</th><th>Z04</th><th>Scheduled</th><th>Crowd level</th></tr></thead><tbody>${rows}</tbody></table></div>
        </section>`;
    } catch (err) { root.innerHTML = `<div class="cf-forecast-empty">${escapeHTML(err.message)}</div>`; }
  }
  document.addEventListener("DOMContentLoaded", () => {
    if ($("cfAdminLoginForm")) {
      checkAdmin();
      $("cfAdminLoginForm").addEventListener("submit", async e => {
        e.preventDefault();
        try {
          const data = await api("/api/admin/login", { method: "POST", body: JSON.stringify({username:$("cfAdminUsername").value,password:$("cfAdminPassword").value}) });
          csrfToken = data.csrf_token || "";
          $("cfAdminPassword").value = "";
          setAdminView(true); showMessage("cfAdminLoginMessage", "Signed in.");
          await loadSchedule();
        } catch (err) { showMessage("cfAdminLoginMessage", err.message, true); }
      });
      $("cfAdminLogout").addEventListener("click", async () => {
        try { await api("/api/admin/logout", {method:"POST",body:"{}"}); csrfToken=""; setAdminView(false); }
        catch (err) { showMessage("cfAdminMessage", err.message, true); }
      });
      $("cfTimetableForm").addEventListener("submit", e => {e.preventDefault();saveForm(e.currentTarget,"timetable");});
      $("cfHolidayForm").addEventListener("submit", e => {e.preventDefault();saveForm(e.currentTarget,"holiday");});
      $("cfEventForm").addEventListener("submit", e => {e.preventDefault();saveForm(e.currentTarget,"event");});
      $("cfAdminScheduleList").addEventListener("click", async e => {
        const button = e.target.closest("[data-delete-id]"); if (!button) return;
        if (!confirm("Delete this schedule item?")) return;
        try { await api("/api/admin/schedule/" + encodeURIComponent(button.dataset.deleteId), {method:"DELETE",body:"{}"}); await loadSchedule(); loadForecast(); }
        catch (err) { showMessage("cfAdminMessage", err.message, true); }
      });
    }
    loadForecast();
  });
})();
