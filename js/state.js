// Trạng thái trung tâm: nhận bản tin từ transport (MQTT thật hoặc demo), chuẩn hóa,
// lưu lịch sử, phát sự kiện cho giao diện.
import { CONFIG } from "../config.js";
import { Emitter, isNum } from "./util.js";
import * as hist from "./history.js";
import { updateEnergy } from "./energy.js";

export const ALARM_BITS = [
  { bit: 1, key: "under_voltage", label: "Thấp áp" },
  { bit: 2, key: "over_voltage", label: "Quá áp" },
  { bit: 4, key: "over_current", label: "Quá dòng" },
  { bit: 8, key: "over_power", label: "Quá công suất" },
  { bit: 16, key: "pzem_flag", label: "Cảm biến báo quá tải" },
];

export const EVENT_TYPES = {
  under_voltage: "Thấp áp", over_voltage: "Quá áp", over_current: "Quá dòng", over_power: "Quá công suất",
  pzem_lost: "Mất tín hiệu cảm biến", pzem_ok: "Cảm biến hoạt động lại", wifi_lost: "Thiết bị mất WiFi",
  reboot: "Thiết bị khởi động lại", config_changed: "Thay đổi cài đặt",
  // Sự kiện do web tự ghi nhận (không thuộc hợp đồng, chỉ hiển thị cục bộ)
  device_offline: "Thiết bị mất kết nối", device_online: "Thiết bị kết nối lại",
};
export const LEVELS = { info: "Thông tin", warn: "Cảnh báo", crit: "Nghiêm trọng" };
export const ERR_TEXT = { 0: "Bình thường", 1: "Cảm biến không phản hồi", 2: "Cảm biến gửi sai dữ liệu" };

const NUM_KEYS = ["u", "i", "p", "e", "f", "pf", "s", "q", "rssi", "up", "heap", "alarm", "err"];

class Store extends Emitter {
  conn = { state: "idle", error: "" };
  status = null; statusRx = 0;
  tel = null; telRx = 0; telRetained = false;
  settings = null;
  live = { t: [], u: [], i: [], p: [], f: [], pf: [] };
  lastStoredTs = 0;
  mode = "live";

  get thresholds() { return { ...CONFIG.DISPLAY.DEFAULT_THRESHOLDS, ...(this.settings || {}) }; }
  get intervalMs() { return this.settings?.interval_ms || 2000; }
  get staleMs() { return Math.max(CONFIG.DISPLAY.STALE_MIN_S * 1000, CONFIG.DISPLAY.STALE_FACTOR * this.intervalMs); }

  /** Thời điểm số liệu mới nhất (ms) – null nếu không xác định */
  get lastDataMs() { return this.telRx || null; }
  get fresh() { return !!this.telRx && Date.now() - this.telRx < this.staleMs; }

  /** Tình trạng thiết bị tổng hợp: online | stale | offline | unknown */
  get deviceState() {
    if (this.status?.state === "offline") return "offline";
    if (this.status?.state === "online") return this.fresh ? "online" : "stale";
    return this.fresh ? "online" : this.tel ? "stale" : "unknown";
  }

  attach(transport) {
    this.transport = transport;
    transport.on("conn", (c) => { this.conn = c; this.emit("conn", c); });
    transport.on("msg", (kind, data, meta) => {
      try { this[`on_${kind}`]?.(data, meta); } catch (e) { console.error("Xử lý", kind, e); }
    });
  }

  on_telemetry(d, meta) {
    const x = {};
    for (const k of NUM_KEYS) if (isNum(d[k])) x[k] = d[k];
    x.on = d.on !== false;
    x.devTs = isNum(d.ts) && d.ts > 0 ? d.ts * 1000 : 0;
    // Bản tin thiết bị lưu đệm khi mất mạng rồi gửi lại (không retain, ts cũ hơn lúc nhận > 60 s):
    // chỉ ghi vào lịch sử đúng thời điểm đo, không hiển thị như số liệu hiện tại.
    if (!meta.retain && x.devTs && meta.rx - x.devTs > 60000) {
      if (!x.err) hist.addBackfill({ ts: x.devTs, u: x.u, i: x.i, p: x.p, e: x.e, f: x.f, pf: x.pf, s: x.s, q: x.q, alarm: x.alarm || 0, err: 0 });
      this.emit("backfill", x);
      return;
    }
    // Bản tin retain (cũ) chỉ có thời điểm nếu thiết bị đã có giờ
    if (meta.retain) {
      x.ts = x.devTs || 0;
      this.telRx = x.devTs || 0;
    } else {
      x.ts = meta.rx;
      this.telRx = meta.rx;
    }
    this.telRetained = meta.retain;
    const prev = this.tel;
    this.tel = x;
    const reliable = !x.err;
    if (x.ts && x.ts > this.lastStoredTs && reliable) {
      this.lastStoredTs = x.ts;
      const rec = { ts: x.ts, u: x.u, i: x.i, p: x.p, e: x.e, f: x.f, pf: x.pf, s: x.s, q: x.q, alarm: x.alarm || 0, err: 0 };
      hist.addSample(rec);
      const L = this.live, max = CONFIG.HISTORY.LIVE_POINTS;
      L.t.push(x.ts / 1000); for (const k of ["u", "i", "p", "f", "pf"]) L[k].push(x[k] ?? null);
      if (L.t.length > max) for (const k in L) L[k].splice(0, L[k].length - max);
      if (isNum(x.e)) updateEnergy(x.e, x.ts);
    }
    this.emit("telemetry", x, prev);
  }

  on_status(d, meta) {
    const prev = this.status?.state;
    this.status = d; this.statusRx = meta.rx;
    // Ghi nhận cục bộ khi thiết bị chuyển trạng thái (không ghi khi vừa mở trang nhận retain)
    if (prev && prev !== d.state && !meta.retain) {
      this.#localEvent(d.state === "offline" ? "device_offline" : "device_online", d.state === "offline" ? "crit" : "info");
    }
    this.emit("status", d, prev);
  }

  on_event(d, meta) {
    if (!d || typeof d.type !== "string") return;
    const ev = { ts: isNum(d.ts) && d.ts > 0 ? d.ts * 1000 : meta.rx, type: d.type, level: LEVELS[d.level] ? d.level : "info", value: isNum(d.value) ? d.value : undefined, src: "device", rx: meta.rx };
    hist.addEvent(ev);
    this.emit("event", ev);
  }

  on_settings(d) {
    const s = {};
    for (const k of ["interval_ms", "uv", "ov", "oc", "op"]) if (isNum(d[k])) s[k] = d[k];
    if (typeof d.buzzer === "boolean") s.buzzer = d.buzzer;
    this.settings = { ...(this.settings || {}), ...s };
    this.emit("settings", this.settings);
  }

  on_ack(d) { this.emit("ack", d); }

  #localEvent(type, level) {
    const now = Date.now();
    const ev = { ts: now, type, level, src: "web", rx: now };
    hist.addEvent(ev);
    this.emit("event", ev);
  }

  /** Gọi định kỳ: phát hiện mất số liệu */
  tick() {
    const s = this.deviceState;
    if (s !== this._lastDev) { const p = this._lastDev; this._lastDev = s; this.emit("device", s, p); }
    this.emit("tick");
  }
}

export const store = new Store();
