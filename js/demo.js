// Chế độ DEMO: giả lập thiết bị đúng hợp đồng MQTT, không cần broker.
// Có kịch bản tải bật/tắt, điện áp dao động, điện năng tăng dần, thỉnh thoảng sinh cảnh báo,
// trả lời lệnh điều khiển (ack) và phát settings như firmware thật.
import { CONFIG } from "../config.js";
import { Emitter, calKeys } from "./util.js";
import * as hist from "./history.js";
import { seedEnergy } from "./energy.js";

const rnd = (a, b) => a + Math.random() * (b - a);
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

/** Các tải trong kịch bản: P (W), cos φ, hàm bật/tắt theo giây t */
const LOADS = [
  { name: "router + chờ", p: 18, pf: 0.62, on: () => true },
  { name: "tủ lạnh", p: 95, pf: 0.74, on: (t) => (t % 100) < 55 },
  { name: "quạt", p: 46, pf: 0.92, on: (t) => (t % 260) > 30 },
  { name: "laptop", p: 62, pf: 0.58, on: (t) => (t % 420) < 300 },
  { name: "ấm siêu tốc", p: 1850, pf: 1.0, on: (t) => (t % 180) > 150 },
  { name: "điều hòa", p: 820, pf: 0.88, on: (t) => (t % 600) > 420 },
];

export class DemoTransport extends Emitter {
  constructor() {
    super();
    this.state = "idle";
    this.settings = { interval_ms: 2000, ...CONFIG.DISPLAY.DEFAULT_THRESHOLDS, buzzer: true };
    this.on_ = true;
    this.e = 0;          // kWh – bộ đếm của PZEM
    this.boot = 12;
    this.bootAt = Date.now() - 3 * 3600_000;
    this.reset = "poweron";
    this.alarm = 0;
    this.err = 0;
    this.last = null;
    this.t0 = Date.now() / 1000;
    this.spikeUntil = 0; this.dipUntil = 0; this.lostUntil = 0;
    this.rebooting = false;
  }

  async start() {
    this.#conn("connecting");
    this.e = (await hist.kvGet("demo_e", null)) ?? 162.418;
    setTimeout(() => {
      this.#conn("connected");
      this.#online();
      this.#pub("settings", this.settings);
      this.#loop();
    }, 600);
    // Lên lịch sự cố giả: quá áp, sụt áp, mất PZEM
    setInterval(() => { if (Math.random() < 0.5) this.spikeUntil = Date.now() + rnd(5000, 9000); }, 75_000);
    setInterval(() => { if (Math.random() < 0.35) this.dipUntil = Date.now() + rnd(5000, 8000); }, 110_000);
    setInterval(() => { if (Math.random() < 0.4) this.lostUntil = Date.now() + 9000; }, 160_000);
  }

  #conn(state) { this.state = state; this.emit("conn", { state, error: "" }); }
  #pub(kind, data, meta = {}) { setTimeout(() => this.emit("msg", kind, structuredClone(data), { retain: false, rx: Date.now(), ...meta }), 0); }
  #online() {
    this.#pub("status", { state: "online", fw: "1.0.0", ip: "192.168.1.20", ssid: "Phong_Lab_5G", rssi: -57, reset: this.reset, boot: this.boot });
  }
  #event(type, level, value) {
    const ev = { ts: Math.floor(Date.now() / 1000), type, level };
    if (value != null) ev.value = value;
    this.#pub("event", ev);
  }

  #loop() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#loop(), this.settings.interval_ms);
    if (this.rebooting) return;
    const tel = this.step(Date.now());
    this.#pub("telemetry", tel);
  }

  /** Tính một bản tin telemetry tại thời điểm ms */
  step(ms, live = true) {
    const t = ms / 1000 - this.t0;
    let P = 0, Q = 0;
    for (const L of LOADS) if (L.on(t)) { const p = L.p * rnd(0.97, 1.03); P += p; Q += p * Math.tan(Math.acos(L.pf)); }
    let U = 222 + 2.4 * Math.sin(t / 95) + 0.35 * gauss() - 0.0018 * P;
    if (ms < this.spikeUntil) U = 248.5 + gauss() * 0.6;
    if (ms < this.dipUntil) U = 196 + gauss() * 0.8;
    const S = Math.hypot(P, Q);
    const I = S / U;
    const f = 50 + 0.035 * Math.sin(t / 37) + 0.01 * gauss();
    const dt = this.last ? (ms - this.last) / 1000 : 2;
    this.last = ms;
    this.e += (P * dt) / 3600 / 1000;

    // Lỗi cảm biến: giữ số cũ, err = 1
    const lost = ms < this.lostUntil;
    if (lost && !this.err) { this.err = 1; if (live) this.#event("pzem_lost", "crit"); }
    if (!lost && this.err) { this.err = 0; if (live) this.#event("pzem_ok", "info"); }

    const s = this.settings;
    let a = 0;
    if (U < s.uv) a |= 1;
    if (U > s.ov) a |= 2;
    if (I > s.oc) a |= 4;
    if (P > s.op) a |= 8;
    if (live && !this.err) {
      const rise = a & ~this.alarm;
      if (rise & 1) this.#event("under_voltage", "warn", +U.toFixed(1));
      if (rise & 2) this.#event("over_voltage", "warn", +U.toFixed(1));
      if (rise & 4) this.#event("over_current", "crit", +I.toFixed(3));
      if (rise & 8) this.#event("over_power", "crit", +P.toFixed(1));
      this.alarm = a;
      hist.kvSet("demo_e", this.e);
    }
    if (this.err && this.prev) return { ...this.prev, ts: Math.floor(ms / 1000), err: 1, up: Math.floor((ms - this.bootAt) / 1000), on: this.on_ };

    const tel = {
      ts: Math.floor(ms / 1000), u: +U.toFixed(1), i: +I.toFixed(3), p: +P.toFixed(1), e: +this.e.toFixed(3),
      f: +f.toFixed(1), pf: +(P / S).toFixed(2), s: +S.toFixed(1), q: +Q.toFixed(1),
      on: this.on_, alarm: this.err ? this.alarm : a, err: this.err, rssi: Math.round(-57 + gauss() * 2),
      up: Math.floor((ms - this.bootAt) / 1000), heap: Math.round(182000 + gauss() * 1500),
    };
    this.prev = tel;
    return tel;
  }

  /** Giả lập firmware xử lý lệnh <BASE>/cmd và trả <BASE>/ack */
  async publishCmd(cmd) {
    if (this.state !== "connected") throw new Error("Web chưa kết nối MQTT");
    const ack = (ok, msg = "") => setTimeout(() => this.#pub("ack", { id: cmd.id, cmd: cmd.cmd, ok, msg }), rnd(250, 700));
    const L = CONFIG.LIMITS, s = this.settings;
    const changed = () => { this.#pub("settings", s); this.#event("config_changed", "info"); };
    switch (cmd.cmd) {
      case "reset_energy": this.e = 0; hist.kvSet("demo_e", 0); ack(true); break;
      case "power":
        if (typeof cmd.value !== "boolean") return ack(false, "value phải là true/false");
        this.on_ = cmd.value; ack(true); break;
      case "buzzer":
        if (typeof cmd.value !== "boolean") return ack(false, "value phải là true/false");
        s.buzzer = cmd.value; ack(true); changed(); break;
      case "set_interval": {
        const v = cmd.value;
        if (!Number.isInteger(v) || v < 500 || v > 60000) return ack(false, "interval ngoài khoảng 500–60000 ms");
        s.interval_ms = v; ack(true); changed(); this.#loop(); break;
      }
      case "set_thresholds": {
        const n = { ...s };
        for (const k of ["uv", "ov", "oc", "op"]) if (cmd[k] != null) {
          if (typeof cmd[k] !== "number" || cmd[k] < L[k][0] || cmd[k] > L[k][1]) return ack(false, `${k} ngoài khoảng ${L[k][0]}–${L[k][1]}`);
          n[k] = cmd[k];
        }
        if (n.uv >= n.ov) return ack(false, "uv phải nhỏ hơn ov");
        Object.assign(s, n); ack(true); changed(); break;
      }
      case "restart":
        ack(true);
        setTimeout(() => {
          this.rebooting = true;
          this.#pub("status", { state: "offline" });
          setTimeout(() => {
            this.rebooting = false; this.boot++; this.reset = "sw"; this.bootAt = Date.now();
            this.#online(); this.#pub("settings", s); this.#event("reboot", "info");
          }, 4500);
        }, 900);
        break;
      case "get_settings": ack(true); this.#pub("settings", s); break;
      default: ack(false, "lệnh không hỗ trợ");
    }
  }

  stop() { clearTimeout(this.timer); this.#conn("stopped"); }
}

// -------------------------------------------------------------- lịch sử giả
/** Hồ sơ phụ tải theo giờ trong ngày (W trung bình) – giống một hộ gia đình nhỏ */
const PROFILE = [70, 60, 55, 55, 60, 120, 520, 610, 260, 180, 170, 240, 380, 260, 190, 180, 220, 480, 980, 1150, 1080, 860, 420, 160];

/** Tạo dữ liệu 30 ngày (giờ), 7 ngày (phút), 1 giờ (raw) và một ít sự kiện – chỉ chạy một lần */
export async function demoBackfill() {
  if (await hist.kvGet("demo_seeded")) return false;
  const now = Date.now(), MIN = 60_000, HOUR = 3_600_000;
  const tzOffset = 7 * HOUR; // hồ sơ theo giờ Việt Nam
  const hourOf = (t) => new Date(t + tzOffset).getUTCHours();
  const pAt = (t) => {
    const h = hourOf(t), next = PROFILE[(h + 1) % 24], frac = ((t + tzOffset) % HOUR) / HOUR;
    const base = PROFILE[h] * (1 - frac) + next * frac;
    const dow = new Date(t + tzOffset).getUTCDay();
    return Math.max(15, base * (dow === 0 || dow === 6 ? 1.18 : 1) * rnd(0.75, 1.3));
  };
  const uAt = (t, p) => 224 - 6 * (PROFILE[hourOf(t)] / 1150) + gauss() * 0.8 - p * 0.0012;

  // 30 ngày theo giờ
  const hours = [];
  let e = 0;
  const startH = Math.floor((now - 30 * 86400_000) / HOUR) * HOUR;
  for (let t = startH; t < Math.floor(now / HOUR) * HOUR; t += HOUR) {
    const p = pAt(t + HOUR / 2), u = uAt(t, p), pf = rnd(0.78, 0.93);
    e += p / 1000;
    hours.push({ t, n: 1800, e: +e.toFixed(3), alarm: 0, err: 0,
      u: [u, u - rnd(2, 5), u + rnd(2, 5)], i: [p / u / pf, p / u / pf * 0.4, p / u / pf * 1.8], p: [p, p * 0.3, p * 2.2],
      f: 50 + gauss() * 0.02, pf, s: p / pf, q: (p / pf) * Math.sin(Math.acos(pf)) });
  }
  await hist.bulkPut("hour", hours);

  // 7 ngày theo phút
  const mins = [];
  const startM = Math.floor((now - 7 * 86400_000) / MIN) * MIN;
  let eM = hours.length ? hours[hours.findIndex((r) => r.t >= startM - HOUR)]?.e ?? 0 : 0;
  for (let t = startM; t < Math.floor(now / MIN) * MIN; t += MIN) {
    const p = pAt(t), u = uAt(t, p), pf = rnd(0.75, 0.95), i = p / u / pf;
    eM += p / 60 / 1000;
    let alarm = 0;
    const spike = Math.random() < 0.0012, dip = Math.random() < 0.0008;
    const uu = spike ? 249 : dip ? 197 : u;
    if (spike) alarm |= 2; if (dip) alarm |= 1;
    if (p > 2200) alarm |= 8;
    mins.push({ t, n: 30, e: +eM.toFixed(3), alarm, err: 0,
      u: [uu, Math.min(uu, u) - rnd(0.3, 1.5), Math.max(uu, u) + rnd(0.3, 1.5)], i: [i, i * 0.7, i * 1.4], p: [p, p * 0.7, p * 1.4],
      f: 50 + gauss() * 0.02, pf, s: p / pf, q: (p / pf) * Math.sin(Math.acos(pf)) });
  }
  await hist.bulkPut("min", mins);

  // 1 giờ raw theo kịch bản trực tiếp
  const sim = new DemoTransport();
  sim.e = 162.2; sim.t0 = (now - 3600_000) / 1000;
  const raws = [];
  for (let t = now - 3600_000; t < now; t += 2000) {
    const x = sim.step(t, false);
    raws.push({ ...x, ts: t });
  }
  await hist.bulkPut("raw", raws);

  // Sự kiện mẫu
  const evTypes = [["over_voltage", "warn", 248.7], ["under_voltage", "warn", 196.4], ["over_power", "crit", 2650], ["pzem_lost", "crit"], ["pzem_ok", "info"], ["reboot", "info"], ["config_changed", "info"], ["wifi_lost", "warn"]];
  const evs = [];
  for (let k = 0; k < 16; k++) {
    const [type, level, value] = evTypes[k % evTypes.length];
    const ts = now - rnd(0.05, 7) * 86400_000;
    evs.push({ ts: Math.floor(ts), type, level, value: value != null ? +(value + gauss()).toFixed(1) : undefined, src: "device" });
  }
  await hist.bulkPut("events", evs);

  // Điện năng ngày/tháng tương ứng với lịch sử giả
  const daily = {}, months = {};
  for (const r of hours) {
    const k = calKeys(r.t + HOUR / 2), kwh = r.p[0] / 1000;
    daily[k.day] = (daily[k.day] || 0) + kwh;
    months[k.month] = (months[k.month] || 0) + kwh;
  }
  await seedEnergy({ lastE: (await hist.kvGet("demo_e", null)) ?? 162.418, since: startH, daily, months });
  await hist.kvSet("demo_seeded", true);
  return true;
}
