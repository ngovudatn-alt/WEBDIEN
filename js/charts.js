// Bọc uPlot: biểu đồ đường / dải min–max / cột, theo màu giao diện, có tooltip và tự co giãn.
import uPlot from "../vendor/uPlot-1.6.32.esm.js";
import { CONFIG } from "../config.js";
import { h, fmt, fmtTime, fmtDateTime, fmtDM, fmtHM } from "./util.js";

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const alpha = (hex, a) => {
  const m = hex.replace("#", ""); const n = parseInt(m.length === 3 ? [...m].map((c) => c + c).join("") : m, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const live = new Set();
export function refreshChartsTheme() { for (const c of live) c.rebuild(); }

/**
 * opts: { kind:"line"|"band"|"bars", colorVar:"--s-p", unit:"W", digits:1, label:"Công suất",
 *         compact:false, timeFmt:"time"|"datetime"|"day", yMin?:number, onZoom? }
 */
export function makeChart(container, opts) {
  const box = h("div", { class: "chart-plot" });
  const tip = h("div", { class: "chart-tip", hidden: true });
  container.replaceChildren(box, tip);
  container.dataset.noswipe = "1";
  let plot = null, data = opts.kind === "band" ? [[], [], [], []] : [[], []], ro = null;

  const fmtT = (s) => {
    const ms = s * 1000;
    return opts.timeFmt === "day" ? fmtDM(ms) : opts.timeFmt === "datetime" ? fmtDateTime(ms) : fmtTime(ms);
  };

  function build() {
    plot?.destroy();
    const color = css(opts.colorVar || "--s-p");
    const ink2 = css("--ink-3"), grid = css("--line");
    const W = Math.max(200, container.clientWidth), H = Math.max(120, container.clientHeight || 240);
    const axisFont = `12px ${css("--font").split(",")[0]}`;
    const series = [{}];
    const bands = [];
    if (opts.kind === "band") {
      series.push({ label: "Thấp nhất", stroke: "transparent", width: 0, points: { show: false } });
      series.push({ label: "Cao nhất", stroke: "transparent", width: 0, points: { show: false } });
      series.push({ label: opts.label, stroke: color, width: 2, points: { show: false } });
      bands.push({ series: [2, 1], fill: alpha(color, 0.16) });
    } else if (opts.kind === "bars") {
      series.push({ label: opts.label, stroke: color, fill: alpha(color, 0.85), width: 0, paths: uPlot.paths.bars({ size: [0.62, 48], radius: 0.25 }), points: { show: false } });
    } else {
      series.push({
        label: opts.label, stroke: color, width: 2, points: { show: false }, spanGaps: false,
        fill: (u) => { const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height); g.addColorStop(0, alpha(color, 0.22)); g.addColorStop(1, alpha(color, 0)); return g; },
      });
    }
    const xValues = (u, splits) => splits.map((s) => {
      const ms = s * 1000, span = (u.scales.x.max - u.scales.x.min);
      if (opts.timeFmt === "day" || span > 3 * 86400) return fmtDM(ms);
      return span > 150 ? fmtHM(ms) : fmtTime(ms);
    });
    plot = new uPlot({
      width: W, height: H, bands,
      padding: [8, 14, 0, 0],
      tzDate: (ts) => uPlot.tzDate(new Date(ts * 1000), CONFIG.TIMEZONE),
      cursor: { drag: { x: !opts.compact, y: false, setScale: !opts.compact }, points: { size: 8, fill: color, stroke: css("--panel"), width: 2 }, y: false },
      select: { show: !opts.compact },
      legend: { show: false },
      scales: {
        x: { time: true },
        y: { range: (u, mn, mx) => {
          if (mn == null || mx == null) return [0, 1];
          if (opts.kind === "bars" || opts.yMin === 0) return [0, mx > 0 ? mx * 1.12 : 1];
          const pad = Math.max((mx - mn) * 0.15, opts.minSpan || 0.5);
          return [mn - pad, mx + pad];
        } },
      },
      axes: [
        { show: !opts.compact, stroke: ink2, font: axisFont, grid: { show: false }, ticks: { stroke: grid, size: 4 }, values: xValues, space: 70 },
        { show: !opts.compact, stroke: ink2, font: axisFont, grid: { stroke: grid, width: 1, dash: [3, 4] }, ticks: { show: false }, size: 52,
          values: (u, s) => s.map((v) => fmt(v, opts.axisDigits ?? (Math.abs(v) < 10 ? 1 : 0))) },
      ],
      series,
      hooks: {
        setCursor: [(u) => {
          const i = u.cursor.idx;
          if (i == null || u.cursor.left < 0) { tip.hidden = true; return; }
          const v = u.data[u.data.length - 1][i];
          if (v == null) { tip.hidden = true; return; }
          let extra = "";
          if (opts.kind === "band") extra = `<div class="tm">thấp nhất ${fmt(u.data[1][i], opts.digits)}, cao nhất ${fmt(u.data[2][i], opts.digits)}</div>`;
          tip.innerHTML = `<b>${fmt(v, opts.digits)}</b> ${opts.unit}${extra}<div class="tm">${fmtT(u.data[0][i])}</div>`;
          tip.hidden = false;
          const x = u.valToPos(u.data[0][i], "x") + u.bbox.left / devicePixelRatio;
          const y = u.valToPos(v, "y") + u.bbox.top / devicePixelRatio;
          tip.style.left = Math.min(Math.max(x, 60), container.clientWidth - 60) + "px";
          tip.style.top = Math.max(y, 48) + "px";
        }],
        setSelect: [(u) => { if (u.select.width > 4) opts.onZoom?.(true); }],
      },
    }, data, box);
    plot.over.addEventListener("dblclick", () => { opts.onZoom?.(false); plot.setData(data, true); });
    plot.over.addEventListener("mouseleave", () => (tip.hidden = true));
  }

  const api = {
    get plot() { return plot; },
    setData(d, resetScale = true) {
      data = d;
      if (!plot) build();
      plot.setData(d, resetScale);
    },
    rebuild() { build(); plot.setData(data, true); },
    destroy() { ro?.disconnect(); plot?.destroy(); live.delete(api); },
    resetZoom() { plot?.setData(data, true); },
  };
  build();
  let lastW = 0, lastH = 0;
  ro = new ResizeObserver(() => {
    const W = container.clientWidth, H = container.clientHeight;
    if (!plot || !W || (W === lastW && H === lastH)) return;
    lastW = W; lastH = H;
    plot.setSize({ width: W, height: Math.max(120, H) });
  });
  ro.observe(container);
  live.add(api);
  return api;
}
