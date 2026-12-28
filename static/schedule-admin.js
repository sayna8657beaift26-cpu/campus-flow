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
    try {
      const data = await api("/api/forecast/10-days");
      root.innerHTML = data.forecast.map(day => `<article class="cf-forecast-day"><h3>${escapeHTML(day.day)}, ${escapeHTML(day.date)}</h3><div class="cf-forecast-zones">${day.zones.map(z => `<div class="cf-forecast-zone"><strong>${escapeHTML(z.zone)} · ${escapeHTML(z.name)}</strong><span class="cf-level-${z.level ? z.level.toLowerCase().replace(/[^a-z-]/g, "") : "none"}">${escapeHTML(z.level || "No schedule")}${z.status === "Campus closed" ? " · Closed" : ""}</span><small>${escapeHTML(z.reason)}</small></div>`).join("")}</div></article>`).join("");
    } catch (err) { root.textContent = err.message; }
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
