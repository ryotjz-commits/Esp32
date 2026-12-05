# ESP32 IoT Dashboard — Starter

Dashboard web realtime untuk memantau dan mengontrol satu atau lebih ESP32 relay melalui MQTT.

## Arsitektur

ESP32 ⇄ MQTT broker (Mosquitto) ⇄ Node.js + Socket.IO ⇄ Browser

- MQTT: komunikasi dua arah perangkat.
- Node.js/Express: API dashboard dan penghubung MQTT.
- Socket.IO: pembaruan tampilan realtime.
- Status online: perangkat dianggap online jika mengirim telemetri dalam 30 detik terakhir.

## Persiapan

Butuh:
- Node.js 18 atau lebih baru
- Docker Desktop / Docker Engine
- Arduino IDE
- Board package ESP32
- Library Arduino `PubSubClient`

## Menjalankan server

Di folder proyek:

```bash
docker compose up -d
npm install
npm start
```

Buka `http://localhost:3000`.

Untuk membuka dari HP di Wi-Fi yang sama, gunakan `http://IP-KOMPUTER:3000`. Izinkan port 3000 dan 1883 di firewall komputer bila diperlukan.

## Menghubungkan ESP32

1. Buka `esp32/esp32_relay_mqtt.ino` di Arduino IDE.
2. Isi `WIFI_SSID` dan `WIFI_PASSWORD`.
3. Isi `MQTT_HOST` dengan IP LAN komputer yang menjalankan Docker (bukan `localhost`).
4. Pastikan ESP32 dan komputer berada pada jaringan yang sama.
5. Pasang library `PubSubClient` dari Library Manager.
6. Pilih board dan port ESP32, lalu upload.
7. Buka dashboard. Perangkat `relay-01` akan muncul online setelah mengirim status.

## Topik MQTT

| Topik | Arah | Payload |
|---|---|---|
| `iot/relay-01/status` | ESP32 → server | `online` / `offline` |
| `iot/relay-01/telemetry` | ESP32 → server | JSON relay, RSSI, versi |
| `iot/relay-01/command` | server → ESP32 | `ON` / `OFF` |

Untuk perangkat tambahan, gunakan ID unik dan format topik yang sama.

## Catatan keselamatan dan produksi

Konfigurasi Mosquitto ini hanya untuk uji coba LAN: anonymous access aktif dan port MQTT tidak terenkripsi. Jangan expose port 1883 ke internet. Sebelum deployment publik, aktifkan autentikasi MQTT, TLS, pembatasan ACL per perangkat, HTTPS, autentikasi dashboard, validasi kepemilikan perangkat, dan proteksi API. Contoh ini belum memiliki sistem login pengguna. Pastikan tegangan, arus, isolasi, dan jenis beban sesuai rating modul relay; pekerjaan listrik AC harus dilakukan dengan prosedur keselamatan yang tepat.

## Troubleshooting singkat

- MQTT terputus: pastikan container berjalan (`docker compose ps`) dan port 1883 tidak diblokir.
- ESP32 tidak muncul: cek SSID/password, IP broker, dan Serial Monitor.
- Tombol tidak aktif: ESP32 harus online terlebih dahulu.
- Relay bekerja terbalik: ubah `RELAY_ACTIVE_LOW` sesuai modul relay Anda.
