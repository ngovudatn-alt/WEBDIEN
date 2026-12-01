// Lưu lịch sử trong trình duyệt bằng IndexedDB, lấy mẫu giảm dần theo độ cũ:
//   raw  : từng bản tin telemetry    – giữ HISTORY.RAW_KEEP_H giờ
//   min  : trung bình/min/max 1 phút – giữ HISTORY.MIN_KEEP_D ngày
//   hour : trung bình/min/max 1 giờ  – giữ HISTORY.HOUR_KEEP_D ngày
//   events: nhật ký sự kiện, kv: dữ liệu phụ (điện năng ngày/tháng, kết quả AI…)
import { CONFIG } from "../config.js";

const H = CONFIG.HISTORY;
const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const AGG_KEYS = ["u", "i", "p"];          // lưu trung bình + min + max
const AVG_KEYS = ["f", "pf", "s", "q"];   // chỉ lưu trung bình

let db = null;
let dbName = "pm01-history";

function req2p(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(tx) { return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); }); }

export async function openHistory(name) {
  dbName = name || dbName;
  if (!("indexedDB" in globalThis)) { console.warn("Không có IndexedDB – lịch sử chỉ giữ trong RAM"); return null; }
  db = await new Promise((res, rej) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore("raw", { keyPath: "ts" });
      d.createObjectStore("min", { keyPath: "t" });
      d.createObjectStore("hour", { keyPath: "t" });
      const ev = d.createObjectStore("events", { keyPath: "id", autoIncrement: true });
      ev.createIndex("ts", "ts");
      d.createObjectStore("kv", { keyPath: "k" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }).catch((e) => { console.warn("Mở IndexedDB lỗi", e); return null; });
  return db;
}

// ---------------------------------------------------------------- bộ cộng dồn
class Acc {
  constructor(t) { this.t = t; this.n = 0; this.alarm = 0; this.err = 0; this.e = null; this.s = {}; }
  add(x) {
    this.n++;
    for (const k of AGG_KEYS) {
      const v = x[k]; if (typeof v !== "number") continue;
      const a = (this.s[k] ||= { sum: 0, n: 0, min: Infinity, max: -Infinity });
      a.sum += v; a.n++; if (v < a.min) a.min = v; if (v > a.max) a.max = v;
    }
    for (const k of AVG_KEYS) {
      const v = x[k]; if (typeof v !== "number") continue;
      const a = (this.s[k] ||= { sum: 0, n: 0 }); a.sum += v; a.n++;
    }
    if (typeof x.e === "number") this.e = x.e;
    this.alarm |= x.alarm || 0;
    this.err = Math.max(this.err, x.err || 0);
  }
  record() {
    const r = { t: this.t, n: this.n, e: this.e, alarm: this.alarm, err: this.err };
    for (const k of AGG_KEYS) { const a = this.s[k]; r[k] = a ? [a.sum / a.n, a.min, a.max] : null; }
    for (const k of AVG_KEYS) { const a = this.s[k]; r[k] = a ? a.sum / a.n : null; }
    return r;
  }
}

/** Gộp 2 bản ghi tổng hợp cùng khoảng thời gian (khi tải lại trang giữa chừng) */
function mergeRec(a, b) {
  if (!a) return b; if (!b) return a;
  const n = a.n + b.n, r = { t: a.t, n, e: b.e ?? a.e, alarm: (a.alarm | b.alarm), err: Math.max(a.err, b.err) };
  for (const k of AGG_KEYS) {
    const x = a[k], y = b[k];
    r[k] = !x ? y : !y ? x : [(x[0] * a.n + y[0] * b.n) / n, Math.min(x[1], y[1]), Math.max(x[2], y[2])];
  }
  for (const k of AVG_KEYS) {
    const x = a[k], y = b[k];
    r[k] = x == null ? y : y == null ? x : (x * a.n + y * b.n) / n;
  }
  return r;
}

let accMin = null, accHour = null;

async function flushAgg(store, acc) {
  if (!db || !acc || !acc.n) return;
  const tx = db.transaction(store, "readwrite");
  const os = tx.objectStore(store);
  const old = await req2p(os.get(acc.t));
  os.put(mergeRec(old, acc.record()));
  await txDone(tx);
}

/** Thêm một mẫu telemetry (đã chuẩn hóa, có ts mili-giây) */
export async function addSample(x) {
  const tMin = Math.floor(x.ts / MIN) * MIN, tHour = Math.floor(x.ts / HOUR) * HOUR;
  if (accMin && accMin.t !== tMin) { const a = accMin; accMin = null; flushAgg("min", a).catch(console.warn); }
  if (accHour && accHour.t !== tHour) { const a = accHour; accHour = null; flushAgg("hour", a).catch(console.warn); }
  (accMin ||= new Acc(tMin)).add(x);
  (accHour ||= new Acc(tHour)).add(x);
  if (!db) return;
  try {
    const tx = db.transaction("raw", "readwrite");
    tx.objectStore("raw").put(x);
    await txDone(tx);
  } catch (e) { console.warn("Ghi raw lỗi", e); }
}

/** Mẫu cũ gửi bù (thiết bị lưu đệm khi mất mạng): ghi raw + gộp thẳng vào bảng phút/giờ */
export async function addBackfill(x) {
  if (!db) return;
  const now = Date.now();
  try {
    if (x.ts > now - H.RAW_KEEP_H * HOUR) { const tx = db.transaction("raw", "readwrite"); tx.objectStore("raw").put(x); await txDone(tx); }
    const am = new Acc(Math.floor(x.ts / MIN) * MIN); am.add(x);
    const ah = new Acc(Math.floor(x.ts / HOUR) * HOUR); ah.add(x);
    await flushAgg("min", am); await flushAgg("hour", ah);
  } catch (e) { console.warn("Ghi bản tin bù lỗi", e); }
}

/** Ghi nốt các khoảng đang cộng dở (gọi khi đóng trang) */
export function flushPending() {
  // Ghi rồi bắt đầu bộ cộng mới cho cùng khoảng – lần ghi sau sẽ được gộp (merge), không đếm trùng
  if (accMin) { const a = accMin; accMin = null; flushAgg("min", a).catch(() => {}); }
  if (accHour) { const a = accHour; accHour = null; flushAgg("hour", a).catch(() => {}); }
}

/** Nối khoảng đang cộng dở vào cuối danh sách (gộp nếu trùng thời điểm) */
function withPending(rows, acc) {
  if (!acc || !acc.n) return rows;
  const rec = acc.record(), last = rows[rows.length - 1];
  if (last && last.t === rec.t) rows[rows.length - 1] = mergeRec(last, rec);
  else rows.push(rec);
  return rows;
}

async function getRange(store, from, to = Date.now() + DAY) {
  if (!db) return [];
  const tx = db.transaction(store, "readonly");
  return req2p(tx.objectStore(store).getAll(IDBKeyRange.bound(from, to)));
}

/**
 * Lấy dữ liệu cho biểu đồ.
 * range: "5m" | "1h" | "24h" | "7d"; key: "u" | "i" | "p" | ...
 * Trả { t:[giây], avg:[], lo:[], hi:[] } theo định dạng uPlot (giây).
 */
export async function series(range, key) {
  const now = Date.now();
  const spans = { "5m": 5 * MIN, "1h": HOUR, "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY };
  const from = now - (spans[range] || HOUR);
  const out = { t: [], avg: [], lo: [], hi: [] };
  const push = (t, a, l, h) => { out.t.push(t / 1000); out.avg.push(a); out.lo.push(l); out.hi.push(h); };
  if (range === "5m" || range === "1h") {
    for (const r of await getRange("raw", from)) { const v = r[key]; push(r.ts, v ?? null, v ?? null, v ?? null); }
  } else {
    const rows = withPending(await getRange(range === "30d" ? "hour" : "min", from), range === "30d" ? accHour : accMin);
    for (const r of rows) {
      const v = r[key];
      if (Array.isArray(v)) push(r.t, v[0], v[1], v[2]);
      else push(r.t, v ?? null, v ?? null, v ?? null);
    }
  }
  return out;
}

/** Thống kê khoảng thời gian cho phần phân tích (từ bảng 1 phút, kèm khoảng đang cộng dở) */
export async function stats(fromMs) {
  const rows = withPending(await getRange("min", fromMs), accMin && accMin.t >= fromMs ? accMin : null);
  const res = { minutes: rows.length, samples: 0, alarmMinutes: 0, errMinutes: 0 };
  const acc = {};
  for (const r of rows) {
    res.samples += r.n;
    if (r.alarm) res.alarmMinutes++;
    if (r.err) res.errMinutes++;
    for (const k of [...AGG_KEYS, ...AVG_KEYS]) {
      const v = r[k]; if (v == null) continue;
      const [avg, lo, hi] = Array.isArray(v) ? v : [v, v, v];
      const a = (acc[k] ||= { sum: 0, sq: 0, n: 0, min: Infinity, max: -Infinity, list: [] });
      a.sum += avg; a.sq += avg * avg; a.n++; a.min = Math.min(a.min, lo); a.max = Math.max(a.max, hi);
      if (k === "u") a.list.push(avg);
    }
  }
  for (const [k, a] of Object.entries(acc)) {
    const mean = a.sum / a.n;
    res[k] = { avg: mean, min: a.min, max: a.max, std: Math.sqrt(Math.max(0, a.sq / a.n - mean * mean)) };
    if (k === "u") {
      const lo = CONFIG.DISPLAY.U_NOMINAL * (1 - CONFIG.DISPLAY.U_TOL_PCT / 100);
      const hi = CONFIG.DISPLAY.U_NOMINAL * (1 + CONFIG.DISPLAY.U_TOL_PCT / 100);
      res.u.outOfTolPct = (a.list.filter((v) => v < lo || v > hi).length / a.list.length) * 100;
    }
  }
  if (rows.length) { res.first = rows[0].t; res.last = rows[rows.length - 1].t; }
  return res;
}

/** Công suất trung bình theo từng giờ trong N giờ qua (dùng cho dự báo) */
export async function hourlyPower(hours = 24) {
  const rows = withPending(await getRange("hour", Date.now() - hours * HOUR), accHour);
  return rows.map((r) => ({ t: r.t, p: r.p ? r.p[0] : null }));
}

export async function rawSince(fromMs) { return getRange("raw", fromMs); }
export async function countRaw() {
  if (!db) return 0;
  return req2p(db.transaction("raw").objectStore("raw").count());
}

// ---------------------------------------------------------------- sự kiện
export async function addEvent(ev) {
  if (!db) return;
  const tx = db.transaction("events", "readwrite");
  tx.objectStore("events").add(ev);
  await txDone(tx).catch(console.warn);
}

export async function getEvents(limit = 500) {
  if (!db) return [];
  const out = [];
  await new Promise((res) => {
    const r = db.transaction("events").objectStore("events").index("ts").openCursor(null, "prev");
    r.onsuccess = () => { const c = r.result; if (!c || out.length >= limit) return res(); out.push(c.value); c.continue(); };
    r.onerror = () => res();
  });
  return out;
}

export async function eventsSince(fromMs) {
  if (!db) return [];
  return req2p(db.transaction("events").objectStore("events").index("ts").getAll(IDBKeyRange.lowerBound(fromMs)));
}

// ---------------------------------------------------------------- kv
export async function kvGet(k, def = null) {
  if (!db) return def;
  const r = await req2p(db.transaction("kv").objectStore("kv").get(k)).catch(() => null);
  return r ? r.v : def;
}
export async function kvSet(k, v) {
  if (!db) return;
  const tx = db.transaction("kv", "readwrite");
  tx.objectStore("kv").put({ k, v });
  await txDone(tx).catch(console.warn);
}

// ---------------------------------------------------------------- dọn dẹp
export async function cleanup() {
  if (!db) return;
  const now = Date.now();
  const tx = db.transaction(["raw", "min", "hour", "events"], "readwrite");
  tx.objectStore("raw").delete(IDBKeyRange.upperBound(now - H.RAW_KEEP_H * HOUR));
  tx.objectStore("min").delete(IDBKeyRange.upperBound(now - H.MIN_KEEP_D * DAY));
  tx.objectStore("hour").delete(IDBKeyRange.upperBound(now - H.HOUR_KEEP_D * DAY));
  const evs = tx.objectStore("events");
  const n = await req2p(evs.count());
  if (n > H.EVENT_MAX) {
    let del = n - H.EVENT_MAX;
    const c = evs.openCursor();
    c.onsuccess = () => { const cur = c.result; if (cur && del-- > 0) { cur.delete(); cur.continue(); } };
  }
  await txDone(tx).catch(console.warn);
}

/** Ước lượng dung lượng đã dùng (nếu trình duyệt hỗ trợ) */
export async function usage() {
  try { const e = await navigator.storage?.estimate?.(); return e ? { used: e.usage, quota: e.quota } : null; } catch { return null; }
}

export async function clearAll() {
  if (!db) return;
  const tx = db.transaction(["raw", "min", "hour", "events", "kv"], "readwrite");
  for (const s of ["raw", "min", "hour", "events", "kv"]) tx.objectStore(s).clear();
  accMin = accHour = null;
  await txDone(tx);
}

/** Ghi hàng loạt (dùng cho chế độ demo để tạo lịch sử giả) */
export async function bulkPut(store, rows) {
  if (!db || !rows.length) return;
  const tx = db.transaction(store, "readwrite");
  const os = tx.objectStore(store);
  for (const r of rows) os.put(r);
  await txDone(tx);
}

export { Acc };
