const socket = io();
const devices = new Map();
const $ = id => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[ch]));
}
function render() {
  const all = [...devices.values()];
  $("totalCount").textContent = all.length;
  $("onlineCount").textContent = all.filter(d => d.online).length;
  $("offlineCount").textContent = all.filter(d => !d.online).length;
  $("deviceList").innerHTML = all.length ? all.map(d => `
    <article class="device-card">
      <div class="device-top">
        <div class="device-name">${escapeHtml(d.name || d.id)}</div>
        <span class="status ${d.online ? "online" : ""}">${d.online ? "Online" : "Offline"}</span>
      </div>
      <div class="device-meta">ID: ${escapeHtml(d.id)} · Versi ${escapeHtml(d.version || "—")}</div>
      <div class="device-controls">
        <span class="relay-state">Relay <strong>${d.relay ? "ON" : "OFF"}</strong></span>
        <button class="switch ${d.relay ? "on" : ""}" data-id="${escapeHtml(d.id)}" data-state="${d.relay ? "OFF" : "ON"}" ${!d.online ? "disabled" : ""}>${d.relay ? "MATIKAN" : "NYALAKAN"}</button>
      </div>
      <div class="device-extra"><span>Sinyal: ${d.rssi == null ? "—" : `${d.rssi} dBm`}</span><span>Terakhir: ${d.lastSeen ? new Date(d.lastSeen).toLocaleTimeString("id-ID") : "Belum ada data"}</span></div>
    </article>`).join("") : '<div class="empty">Belum ada perangkat. Periksa koneksi MQTT dan ESP32.</div>';
}
async function loadDevices() {
  try {
    const response = await fetch("/api/devices");
    const list = await response.json();
    list.forEach(d => devices.set(d.id, d));
    render();
  } catch { $("deviceList").innerHTML = '<div class="empty">Tidak dapat memuat data server.</div>'; }
}
$("deviceList").addEventListener("click", async event => {
  const button = event.target.closest("button[data-id]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/devices/${encodeURIComponent(button.dataset.id)}/command`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: button.dataset.state })
    });
    const result = await response.json();
    if (!response.ok) alert(result.error || "Perintah gagal dikirim");
  } catch { alert("Tidak dapat menghubungi server"); }
  finally { button.disabled = false; }
});
socket.on("devices:init", list => { list.forEach(d => devices.set(d.id, d)); render(); });
socket.on("device:update", d => { devices.set(d.id, d); render(); });
socket.on("mqtt:status", ({ connected }) => {
  $("mqttDot").classList.toggle("connected", connected);
  $("mqttLabel").textContent = connected ? "MQTT Terhubung" : "MQTT Terputus";
  $("brokerState").textContent = connected ? "Terhubung" : "Terputus";
});
socket.on("connect", () => $("socketState").textContent = "Terhubung");
socket.on("disconnect", () => $("socketState").textContent = "Terputus");
$("refreshBtn").addEventListener("click", loadDevices);
$("menuBtn").addEventListener("click", () => { $("sidebar").classList.toggle("open"); $("scrim").classList.toggle("show"); });
$("scrim").addEventListener("click", () => { $("sidebar").classList.remove("open"); $("scrim").classList.remove("show"); });
loadDevices();