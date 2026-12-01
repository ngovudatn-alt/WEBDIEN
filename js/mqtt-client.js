// Kết nối HiveMQ Cloud qua WebSocket TLS (wss://…:8884/mqtt) bằng mqtt.js.
// Phát sự kiện: "conn" (trạng thái kết nối của web), "msg" (kind, payload, meta).
import mqtt from "../vendor/mqtt-5.16.1.esm.js";
import { CONFIG } from "../config.js";
import { Emitter, shortId } from "./util.js";

const KINDS = ["telemetry", "status", "event", "settings", "ack"];

export class MqttTransport extends Emitter {
  constructor(cfg = CONFIG.MQTT) {
    super();
    this.cfg = cfg;
    this.base = cfg.BASE_TOPIC.replace(/\/+$/, "");
    this.client = null;
    this.state = "idle";
    this.lastError = "";
    this.retryAt = 0;
  }

  #set(state, extra = {}) {
    this.state = state;
    this.emit("conn", { state, error: this.lastError, retryAt: this.retryAt, ...extra });
  }

  start() {
    const c = this.cfg;
    if (!c.URL || c.URL.includes("YOUR-CLUSTER")) {
      this.lastError = "Chưa cấu hình địa chỉ MQTT trong config.js";
      this.#set("unconfigured");
      return;
    }
    this.#set("connecting");
    this.client = mqtt.connect(c.URL, {
      clientId: c.CLIENT_ID_PREFIX + shortId() + shortId(),
      username: c.USERNAME || undefined,
      password: c.PASSWORD || undefined,
      keepalive: c.KEEPALIVE_S,
      reconnectPeriod: c.RECONNECT_MS,
      connectTimeout: c.CONNECT_TIMEOUT_MS,
      clean: true,
      protocolVersion: 4, // MQTT 3.1.1 – giống firmware (esp-mqtt)
    });
    const cl = this.client;
    cl.on("connect", () => {
      this.lastError = "";
      this.#set("connected");
      // Nhận các topic thiết bị gửi lên (QoS tối đa theo hợp đồng)
      cl.subscribe({
        [`${this.base}/telemetry`]: { qos: 0 },
        [`${this.base}/status`]: { qos: 1 },
        [`${this.base}/event`]: { qos: 1 },
        [`${this.base}/settings`]: { qos: 1 },
        [`${this.base}/ack`]: { qos: 1 },
      }, (err) => { if (err) { this.lastError = "Không đăng ký được topic: " + err.message; this.emit("conn", { state: this.state, error: this.lastError }); } });
    });
    cl.on("reconnect", () => { this.retryAt = 0; this.#set("reconnecting"); });
    cl.on("close", () => { if (this.state !== "stopped") { this.retryAt = Date.now() + c.RECONNECT_MS; this.#set("offline"); } });
    cl.on("offline", () => this.#set("offline"));
    cl.on("error", (err) => {
      // Sai tài khoản: mqtt.js báo "Not authorized" / "Bad username or password"
      this.lastError = err?.message || String(err);
      this.emit("conn", { state: this.state, error: this.lastError });
    });
    cl.on("message", (topic, buf, packet) => {
      const kind = topic.slice(this.base.length + 1);
      if (!KINDS.includes(kind)) return;
      const text = new TextDecoder().decode(buf);
      if (!text) return; // bản tin rỗng (xóa retain) – bỏ qua
      let data;
      try { data = JSON.parse(text); } catch { console.warn("JSON lỗi trên", topic, text); return; }
      this.emit("msg", kind, data, { retain: !!packet.retain, rx: Date.now() });
    });
    addEventListener("online", () => { if (this.client && !this.client.connected) this.client.reconnect(); });
  }

  /** Gửi lệnh tới <BASE>/cmd (QoS 1, không retain) */
  publishCmd(obj) {
    return new Promise((res, rej) => {
      if (!this.client?.connected) return rej(new Error("Web chưa kết nối MQTT"));
      this.client.publish(`${this.base}/cmd`, JSON.stringify(obj), { qos: 1, retain: false }, (err) => (err ? rej(err) : res()));
    });
  }

  stop() { this.state = "stopped"; this.client?.end(true); }
}
