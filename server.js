
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DEVICE_TOKEN = process.env.DEVICE_TOKEN;
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD;
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN;

if (!SUPABASE_URL || !SUPABASE_KEY || !DEVICE_TOKEN || !DASHBOARD_PASSWORD) {
  console.error("Environment variables belum lengkap.");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const sessions = new Map();
const ONLINE_WINDOW_MS = 30000;

app.use(helmet({
  contentSecurityPolicy: false
}));

app.use(cors({
  origin: FRONTEND_ORIGIN
    ? [FRONTEND_ORIGIN]
    : true
}));

app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false
});

function safeEqual(a, b) {
  const first = Buffer.from(String(a));
  const second = Buffer.from(String(b));

  return first.length === second.length &&
    crypto.timingSafeEqual(first, second);
}

function dashboardAuth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const session = sessions.get(token);

  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(token);
    return res.status(401).json({ error: "Autentikasi diperlukan" });
  }

  next();
}

function deviceAuth(req, res, next) {
  const token = req.headers["x-device-token"];

  if (!token || !safeEqual(token, DEVICE_TOKEN)) {
    return res.status(401).json({ error: "Token perangkat tidak valid" });
  }

  next();
}

async function ensureDevice() {
  const { error } = await supabase
    .from("devices")
    .upsert({
      id: "esp32-relay",
      name: "ESP32 Relay",
      version: "1.0",
      online: false,
      relay: false
    }, {
      onConflict: "id",
      ignoreDuplicates: true
    });

  if (error) throw error;
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "ESP32 IoT Dashboard",
    timestamp: new Date().toISOString()
  });
});

// LOGIN DASHBOARD
app.post("/api/login", loginLimiter, (req, res) => {
  const password = req.body.password;

  if (typeof password !== "string" ||
      !safeEqual(password, DASHBOARD_PASSWORD)) {
    return res.status(401).json({ error: "Password salah" });
  }

  const token = crypto.randomBytes(32).toString("hex");

  sessions.set(token, {
    expiresAt: Date.now() + 12 * 60 * 60 * 1000
  });

  res.json({
    ok: true,
    token,
    expiresIn: 43200
  });
});

app.post("/api/logout", dashboardAuth, (req, res) => {
  const token = req.headers.authorization.replace(/^Bearer\s+/i, "");
  sessions.delete(token);
  res.json({ ok: true });
});

// DASHBOARD: DAFTAR PERANGKAT
app.get("/api/devices", dashboardAuth, async (_req, res) => {
  const { data, error } = await supabase
    .from("devices")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) return res.status(500).json({ error: "Gagal mengambil perangkat" });

  const now = Date.now();

  const devices = data.map(device => ({
    ...device,
    online: Boolean(
      device.last_seen &&
      now - new Date(device.last_seen).getTime() < ONLINE_WINDOW_MS
    )
  }));

  res.json(devices);
});

// DASHBOARD: KIRIM PERINTAH RELAY
app.post("/api/devices/:id/command", dashboardAuth, async (req, res) => {
  const id = req.params.id;
  const state = String(req.body.state || "").toUpperCase();

  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) {
    return res.status(400).json({ error: "ID perangkat tidak valid" });
  }

  if (!["ON", "OFF"].includes(state)) {
    return res.status(400).json({ error: "Perintah harus ON atau OFF" });
  }

  const { data: device, error: deviceError } = await supabase
    .from("devices")
    .select("id")
    .eq("id", id)
    .maybeSingle();

  if (deviceError) {
    return res.status(500).json({ error: "Gagal memeriksa perangkat" });
  }

  if (!device) {
    return res.status(404).json({ error: "Perangkat tidak ditemukan" });
  }

  const { data, error } = await supabase
    .from("device_commands")
    .insert({
      device_id: id,
      command: state,
      status: "pending"
    })
    .select()
    .single();

  if (error) {
    return res.status(500).json({ error: "Gagal menyimpan perintah" });
  }

  res.json({
    ok: true,
    message: "Perintah masuk antrean",
    command: data
  });
});

// ESP32: AMBIL ANTREAN PERINTAH
app.get("/api/device/commands", deviceAuth, async (req, res) => {
  const id = req.query.device_id;

  if (id !== "esp32-relay") {
    return res.status(400).json({ error: "ID perangkat tidak valid" });
  }

  const { data: command, error } = await supabase
    .from("device_commands")
    .select("*")
    .eq("device_id", id)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    return res.status(500).json({ error: "Gagal mengambil perintah" });
  }

  if (!command) {
    return res.json({ command: null });
  }

  const { error: updateError } = await supabase
    .from("device_commands")
    .update({ status: "sent" })
    .eq("id", command.id)
    .eq("status", "pending");

  if (updateError) {
    return res.status(500).json({ error: "Gagal memperbarui antrean" });
  }

  res.json({
    command: {
      id: command.id,
      state: command.command
    }
  });
});

// ESP32: KONFIRMASI EKSEKUSI RELAY
app.post("/api/device/ack", deviceAuth, async (req, res) => {
  const { device_id, command_id, state, success } = req.body;

  if (device_id !== "esp32-relay" ||
      !Number.isInteger(command_id) ||
      !["ON", "OFF"].includes(state) ||
      typeof success !== "boolean") {
    return res.status(400).json({ error: "Data konfirmasi tidak valid" });
  }

  const { data: command, error: commandError } = await supabase
    .from("device_commands")
    .select("id, device_id, command, status")
    .eq("id", command_id)
    .eq("device_id", device_id)
    .maybeSingle();

  if (commandError || !command) {
    return res.status(404).json({ error: "Perintah tidak ditemukan" });
  }

  if (command.command !== state ||
      !["pending", "sent"].includes(command.status)) {
    return res.status(409).json({ error: "Status perintah tidak sesuai" });
  }

  const { error: updateError } = await supabase
    .from("device_commands")
    .update({
      status: success ? "acknowledged" : "failed",
      acknowledged_at: new Date().toISOString()
    })
    .eq("id", command_id);

  if (updateError) {
    return res.status(500).json({ error: "Gagal menyimpan konfirmasi" });
  }

  if (success) {
    const { error } = await supabase
      .from("devices")
      .update({
        relay: state === "ON",
        online: true,
        last_seen: new Date().toISOString()
      })
      .eq("id", device_id);

    if (error) {
      return res.status(500).json({ error: "Gagal memperbarui status relay" });
    }
  }

  res.json({ ok: true });
});

// ESP32: KIRIM TELEMETRI DAN HEARTBEAT
app.post("/api/device/telemetry", deviceAuth, async (req, res) => {
  const {
    device_id,
    relay,
    rssi,
    version,
    temperature,
    humidity
  } = req.body;

  if (device_id !== "esp32-relay" ||
      typeof relay !== "boolean") {
    return res.status(400).json({ error: "Data perangkat tidak valid" });
  }

  const validNumber = value =>
    value === undefined || value === null ||
    (typeof value === "number" && Number.isFinite(value));

  if (!validNumber(rssi) ||
      !validNumber(temperature) ||
      !validNumber(humidity)) {
    return res.status(400).json({ error: "Data sensor harus berupa angka" });
  }

  const now = new Date().toISOString();

  const { error: deviceError } = await supabase
    .from("devices")
    .update({
      online: true,
      relay,
      rssi: rssi ?? null,
      version: version || "1.0",
      last_seen: now
    })
    .eq("id", device_id);

  if (deviceError) {
    return res.status(500).json({ error: "Gagal memperbarui perangkat" });
  }

  const { error: telemetryError } = await supabase
    .from("telemetry")
    .insert({
      device_id,
      relay,
      rssi: rssi ?? null,
      temperature: temperature ?? null,
      humidity: humidity ?? null,
      recorded_at: now
    });

  if (telemetryError) {
    return res.status(500).json({ error: "Gagal menyimpan telemetri" });
  }

  res.json({ ok: true, received_at: now });
});

// DASHBOARD: RIWAYAT SENSOR
app.get("/api/devices/:id/telemetry", dashboardAuth, async (req, res) => {
  const limit = Math.min(
    Math.max(Number.parseInt(req.query.limit, 10) || 50, 1),
    200
  );

  const { data, error } = await supabase
    .from("telemetry")
    .select("*")
    .eq("device_id", req.params.id)
    .order("recorded_at", { ascending: false })
    .limit(limit);

  if (error) {
    return res.status(500).json({ error: "Gagal mengambil telemetri" });
  }

  res.json(data);
});

// ERROR HANDLER
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Terjadi kesalahan pada server" });
});

async function startServer() {
  try {
    await ensureDevice();

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`IoT Dashboard API berjalan pada port ${PORT}`);
    });
  } catch (error) {
    console.error("Gagal menginisialisasi database:", error.message);
    process.exit(1);
  }
}

startServer();
    
