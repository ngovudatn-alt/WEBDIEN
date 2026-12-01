// Theo dõi điện năng hôm nay / tháng này từ bộ đếm "e" (kWh, tính từ lần reset) của PZEM.
// Cộng dồn phần chênh lệch giữa hai lần nhận; khi web đóng rồi mở lại, phần chênh lệch
// trong lúc đóng được tính vào ngày đang mở. Khi bộ đếm bị reset (e giảm) thì đếm lại từ 0.
import * as hist from "./history.js";
import { calKeys } from "./util.js";

let st = null;
let dirty = false, lastSave = 0;

export async function loadEnergy() {
  st = (await hist.kvGet("energy")) || { lastE: null, since: null, daily: {}, months: {} };
  return st;
}

export function updateEnergy(e, ms) {
  if (!st || typeof e !== "number") return;
  if (st.lastE == null) { st.lastE = e; st.since = ms; dirty = true; return; }
  let d = e - st.lastE;
  if (d < -0.0005) d = e;          // bộ đếm vừa reset → phần mới chính là e
  if (d > 0) {
    const k = calKeys(ms);
    st.daily[k.day] = (st.daily[k.day] || 0) + d;
    st.months[k.month] = (st.months[k.month] || 0) + d;
  }
  st.lastE = e;
  dirty = true;
  if (Date.now() - lastSave > 10_000) save();
}

export async function save() {
  if (!st || !dirty) return;
  dirty = false; lastSave = Date.now();
  // Giữ 62 ngày và 13 tháng gần nhất
  const days = Object.keys(st.daily).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 62))) delete st.daily[d];
  const ms = Object.keys(st.months).sort();
  for (const m of ms.slice(0, Math.max(0, ms.length - 13))) delete st.months[m];
  await hist.kvSet("energy", st);
}

/** Số liệu điện năng hiện tại */
export function energySnapshot(now = Date.now()) {
  const k = calKeys(now);
  return {
    today: st?.daily[k.day] || 0,
    month: st?.months[k.month] || 0,
    since: st?.since || null,
    daily: st?.daily || {},
    keys: k,
  };
}

/** Dùng cho demo: đặt sẵn trạng thái */
export async function seedEnergy(obj) { st = obj; dirty = true; await save(); }
