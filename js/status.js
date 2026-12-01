// Mức an toàn của từng đại lượng và các chip trạng thái dùng chung cho thanh trên / tổng quan.
import { CONFIG } from "../config.js";
import { h, isNum, ago, rssiInfo, resetText } from "./util.js";
import { icon } from "./widgets.js";
import { store, ERR_TEXT } from "./state.js";

const D = CONFIG.DISPLAY;

/** Trả "ok" | "warn" | "bad" | "" cho một đại lượng */
export function levelOf(key, v, th = store.thresholds) {
  if (!isNum(v)) return "";
  switch (key) {
    case "u": {
      if (v < th.uv || v > th.ov) return "bad";
      const tol = D.U_NOMINAL * D.U_TOL_PCT / 100;
      return Math.abs(v - D.U_NOMINAL) > tol ? "warn" : "ok";
    }
    case "i": return v >= th.oc ? "bad" : v >= th.oc * D.WARN_RATIO ? "warn" : "ok";
    case "p": return v >= th.op ? "bad" : v >= th.op * D.WARN_RATIO ? "warn" : "ok";
    case "f": { const d = Math.abs(v - D.F_NOMINAL); return d > D.F_DANGER ? "bad" : d > D.F_WARN ? "warn" : "ok"; }
    case "pf": return v >= D.PF_GOOD ? "ok" : v >= D.PF_POOR ? "warn" : "bad";
    default: return "";
  }
}
export const LEVEL_TEXT = { ok: "An toàn", warn: "Lưu ý", bad: "Nguy hiểm" };
export const PF_TEXT = { ok: "Tốt", warn: "Trung bình", bad: "Kém" };

export const DEVICE_TEXT = { online: "Đang hoạt động", stale: "Chờ số liệu", offline: "Mất kết nối", unknown: "Đang chờ thiết bị" };
const DEVICE_CLS = { online: "ok", stale: "warn", offline: "bad", unknown: "" };

export const CONN_TEXT = {
  idle: "Chưa kết nối", connecting: "Đang kết nối…", connected: "Đã kết nối", reconnecting: "Đang kết nối lại…",
  offline: "Mất kết nối", unconfigured: "Chưa thiết lập kết nối", stopped: "Đã dừng",
};
export const connCls = (s) => (s === "connected" ? "ok" : s === "connecting" || s === "reconnecting" ? "warn" : "bad");

/** Danh sách chip trạng thái thiết bị */
export function statusChips() {
  const ds = store.deviceState, t = store.tel, st = store.status;
  const chips = [];
  chips.push(h("span", { class: `chip ${DEVICE_CLS[ds]}`, title: "Trạng thái thiết bị" }, h("span", { class: "led" }),
    DEVICE_TEXT[ds], store.telRx ? h("span", { class: "faint" }, ago(store.telRx)) : null));
  const rssi = t?.rssi ?? st?.rssi;
  const ri = rssiInfo(rssi);
  chips.push(h("span", { class: "chip", title: "Sóng WiFi của thiết bị" }, wifiIcon(ri.bars), isNum(rssi) ? `${rssi} dBm` : "WiFi –"));
  const err = t?.err || 0;
  chips.push(h("span", { class: `chip ${t ? (err ? "bad" : "ok") : ""}`, title: "Cảm biến đo" }, h("span", { class: "led" }), t ? (err ? "Lỗi cảm biến" : "Cảm biến tốt") : "Cảm biến –"));
  if (st?.fw) chips.push(h("span", { class: "chip opt", title: "Phiên bản firmware" }, icon("chip"), "FW " + st.fw));
  if (st?.reset) chips.push(h("span", { class: "chip opt", title: "Lý do khởi động gần nhất" }, icon("refresh"), resetText(st.reset)));
  return chips;
}

export function wifiIcon(bars) {
  const s = icon("wifi", `wifi-bars b${bars}`);
  return s;
}
