const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const mqtt = require("mqtt");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const MQTT_URL = process.env.MQTT_URL || "mqtt://127.0.0.1:1883";
const DATA_FILE = path.join(__dirname, "data", "devices.json");
const ONLINE_WINDOW_MS = 30000;

fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

function loadDevices() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch {
    return [{
      id: "relay-01", name: "Relay", version: "1.0",
      online: false, relay: false, rssi: null, lastSeen: null
    }];
  }
}
let devices = loadDevices();

function saveDevices() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(devices, null, 2));
}
function publicDevice(device) {
  return { ...device };
}
function updateDevice(id, patch) {
  let device = devices.find(item => item.id === id);
  if (!device) {
    device = { id, name: id, version: "—", online: false, relay: false, rssi: null, lastSeen: null };
    devices.push(device);
  }
  Object.assign(device, patch);
  saveDevices();
  io.emit("device:update", publicDevice(device));
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, mqttConnected: mqttClient.connected });
});
app.get("/api/devices", (_req, res) => {
  res.json(devices.map(publicDevice));
});
app.post("/api/devices/:id/command", (req, res) => {
  const id = String(req.params.id || "");
  const state = String(req.body.state || "").toUpperCase();
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) return res.status(400).json({ error: "Invalid device ID" });
  if (!["ON", "OFF"].includes(state)) return res.status(400).json({ error: "State must be ON or OFF" });
  if (!mqttClient.connected) return res.status(503).json({ error: "MQTT broker is not connected" });

  mqttClient.publish(`iot/${id}/command`, state, { qos: 1 }, error => {
    if (error) return res.status(502).json({ error: "Could not publish command" });
    res.json({ ok: true, deviceId: id, requestedState: state });
  });
});

const mqttClient = mqtt.connect(MQTT_URL, {
  clientId: `dashboard-${Math.random().toString(16).slice(2, 10)}`,
  reconnectPeriod: 3000,
  connectTimeout: 10000
});

mqttClient.on("connect", () => {
  console.log(`Connected to MQTT broker: ${MQTT_URL}`);
  mqttClient.subscribe(["iot/+/status", "iot/+/telemetry"], { qos: 1 });
  io.emit("mqtt:status", { connected: true });
});
mqttClient.on("reconnect", () => console.log("Reconnecting to MQTT..."));
mqttClient.on("offline", () => io.emit("mqtt:status", { connected: false }));
mqttClient.on("error", err => console.error("MQTT error:", err.message));

mqttClient.on("message", (topic, payload) => {
  const parts = topic.split("/");
  if (parts.length !== 3) return;
  const [, id, kind] = parts;
  const value = payload.toString();
  if (kind === "status") {
    if (value === "online") updateDevice(id, { online: true, lastSeen: new Date().toISOString() });
    if (value === "offline") updateDevice(id, { online: false, lastSeen: new Date().toISOString() });
  }
  if (kind === "telemetry") {
    try {
      const data = JSON.parse(value);
      updateDevice(id, {
        online: true,
        relay: Boolean(data.relay),
        rssi: Number.isFinite(data.rssi) ? data.rssi : null,
        version: data.version || "—",
        lastSeen: new Date().toISOString()
      });
    } catch (err) {
      console.warn(`Invalid telemetry from ${id}:`, err.message);
    }
  }
});

setInterval(() => {
  const now = Date.now();
  for (const device of devices) {
    if (device.online && device.lastSeen && now - new Date(device.lastSeen).getTime() > ONLINE_WINDOW_MS) {
      updateDevice(device.id, { online: false });
    }
  }
}, 5000);

io.on("connection", socket => {
  socket.emit("mqtt:status", { connected: mqttClient.connected });
  socket.emit("devices:init", devices.map(publicDevice));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Dashboard running at http://localhost:${PORT}`);
});