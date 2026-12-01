// Giao diện sáng / tối / tự động theo hệ thống, nhớ lựa chọn.
import { ls } from "./util.js";
import { refreshChartsTheme } from "./charts.js";

const ORDER = ["auto", "light", "dark"];
export const getTheme = () => ls.get("pm01.theme", "auto");

export function applyTheme(t) {
  ls.set("pm01.theme", t);
  document.documentElement.dataset.theme = t;
  const btn = document.getElementById("themeBtn");
  if (btn) {
    btn.querySelector("use").setAttribute("href", `#i-${t === "auto" ? "auto" : t === "light" ? "sun" : "moon"}`);
    btn.setAttribute("aria-label", `Giao diện: ${t === "auto" ? "tự động" : t === "light" ? "sáng" : "tối"} (bấm để đổi)`);
  }
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", dark ? "#0F1822" : "#EEF1F4"));
  requestAnimationFrame(refreshChartsTheme);
}

export const nextTheme = () => applyTheme(ORDER[(ORDER.indexOf(getTheme()) + 1) % ORDER.length]);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => getTheme() === "auto" && applyTheme("auto"));
