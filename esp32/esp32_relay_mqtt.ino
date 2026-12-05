#include <WiFi.h>
#include <PubSubClient.h>

// Isi sesuai jaringan Wi-Fi dan alamat komputer/server MQTT.
const char* WIFI_SSID = "Tenda";
const char* WIFI_PASSWORD = "Noke0710";
const char* MQTT_HOST = "192.168.0.10"; // IP komputer/server yang menjalankan broker
const int MQTT_PORT = 1883;

const char* DEVICE_ID = "relay-01";
const int RELAY_PIN = 26;
const bool RELAY_ACTIVE_LOW = true; // Ubah jika modul relay Anda active HIGH

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
bool relayOn = false;

String topic(const char* suffix) {
  return String("iot/") + DEVICE_ID + "/" + suffix;
}
void applyRelay(bool on) {
  relayOn = on;
  digitalWrite(RELAY_PIN, (on ^ RELAY_ACTIVE_LOW) ? HIGH : LOW);
}
void publishTelemetry() {
  char payload[128];
  snprintf(payload, sizeof(payload),
    "{\"relay\":%s,\"rssi\":%d,\"version\":\"1.0\"}",
    relayOn ? "true" : "false", WiFi.RSSI());
  mqtt.publish(topic("telemetry").c_str(), payload, true);
}
void mqttCallback(char* incomingTopic, byte* payload, unsigned int length) {
  String message;
  for (unsigned int i = 0; i < length; i++) message += (char)payload[i];
  String commandTopic = topic("command");
  if (String(incomingTopic) == commandTopic) {
    message.trim();
    if (message == "ON") applyRelay(true);
    else if (message == "OFF") applyRelay(false);
    publishTelemetry();
  }
}
void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(500);
}
void connectMQTT() {
  while (!mqtt.connected()) {
    String clientId = String(DEVICE_ID) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
    if (mqtt.connect(clientId.c_str(), topic("status").c_str(), 1, true, "offline")) {
      mqtt.publish(topic("status").c_str(), "online", true);
      mqtt.subscribe(topic("command").c_str(), 1);
      publishTelemetry();
    } else {
      delay(2000);
    }
  }
}
unsigned long lastTelemetry = 0;
void setup() {
  pinMode(RELAY_PIN, OUTPUT);
  applyRelay(false);
  Serial.begin(115200);
  connectWiFi();
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(mqttCallback);
}
void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWiFi();
  if (!mqtt.connected()) connectMQTT();
  mqtt.loop();
  if (millis() - lastTelemetry > 10000) {
    lastTelemetry = millis();
    publishTelemetry();
  }
}
