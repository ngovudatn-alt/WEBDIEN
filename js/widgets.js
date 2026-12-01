// Thành phần giao diện dùng lại: icon, số chạy (count-up), đồng hồ cung, trống số công tơ,
// toast, hộp thoại xác nhận / nhập mật khẩu, âm báo.
import { h, $, fmt, isNum, clamp, prefersReducedMotion, ls } from "./util.js";

export function icon(name, cls = "") {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("aria-hidden", "true");
  if (cls) s.setAttribute("class", cls);
  const u = document.createElementNS(NS, "use");
  u.setAttribute("href", `#i-${name}`);
  s.append(u);
  return s;
}

// ---------------------------------------------------------------- số chạy
const anims = new WeakMap();
/** Đổi số trong el mượt từ giá trị cũ sang giá trị mới */
export function countTo(el, to, digits = 1, dur = 600) {
  if (!el) return;
  if (!isNum(to)) { el.textContent = "–"; anims.delete(el); return; }
  const st = anims.get(el) || { v: to };
  const from = isNum(st.v) ? st.v : to;
  cancelAnimationFrame(st.raf);
  st.v = to; anims.set(el, st);
  if (prefersReducedMotion() || from === to || document.hidden) { el.textContent = fmt(to, digits); return; }
  const t0 = performance.now();
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (now) => {
    const t = Math.min(1, (now - t0) / dur);
    el.textContent = fmt(from + (to - from) * ease(t), digits);
    if (t < 1) st.raf = requestAnimationFrame(step);
  };
  st.raf = requestAnimationFrame(step);
}

// ---------------------------------------------------------------- đồng hồ cung 240°
const A0 = -210, SPAN = 240, R = 78, CX = 100, CY = 100;
const polar = (deg, r = R) => [CX + r * Math.cos((deg * Math.PI) / 180), CY + r * Math.sin((deg * Math.PI) / 180)];
function arcPath(d0, d1, r = R) {
  const [x0, y0] = polar(d0, r), [x1, y1] = polar(d1, r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export class Gauge {
  /** opts: {min, max, ticks:[số], bands:[{from,to,cls}], label} */
  constructor(opts) {
    this.o = opts;
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 200 150");
    svg.setAttribute("class", "gauge");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", opts.label || "Đồng hồ đo");
    const len = (Math.PI * R * SPAN) / 180;
    this.len = len;
    svg.innerHTML = `
      <path class="track" d="${arcPath(A0, A0 + SPAN)}" fill="none" stroke-width="14" stroke-linecap="round"/>
      <g class="bands"></g>
      <path class="fill" d="${arcPath(A0, A0 + SPAN)}" fill="none" stroke-width="14" stroke-linecap="round" stroke-dasharray="${len}" stroke-dashoffset="${len}"/>
      <g class="ticks"></g>
      <g class="needle"><line x1="100" y1="100" x2="100" y2="40"/><circle cx="100" cy="100" r="6"/></g>`;
    this.el = svg;
    this.fill = svg.querySelector(".fill");
    this.needle = svg.querySelector(".needle");
    this.setScale(opts);
    this.set(null); // kim nằm ở vạch đầu khi chưa có số liệu
  }
  setScale({ min, max, ticks = [], bands = [] }) {
    this.o.min = min; this.o.max = max;
    const deg = (v) => A0 + ((clamp(v, min, max) - min) / (max - min)) * SPAN;
    this.el.querySelector(".bands").innerHTML = bands.map((b) => `<path class="band ${b.cls}" d="${arcPath(deg(b.from), deg(b.to), R + 12)}" fill="none"/>`).join("");
    this.el.querySelector(".ticks").innerHTML = ticks.map((t) => {
      const d = deg(t), [x0, y0] = polar(d, R - 11), [x1, y1] = polar(d, R - 17), [tx, ty] = polar(d, R - 29);
      return `<line class="tick" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/><text x="${tx}" y="${ty + 3.5}" text-anchor="middle">${t}</text>`;
    }).join("");
    if (isNum(this.v)) this.set(this.v, this.cls);
  }
  set(v, cls = "") {
    this.v = v; this.cls = cls;
    const { min, max } = this.o;
    const r = isNum(v) ? clamp((v - min) / (max - min), 0, 1) : 0;
    this.fill.style.strokeDashoffset = String(this.len * (1 - r));
    this.needle.style.transform = `rotate(${-120 + r * SPAN}deg)`;
    this.el.classList.remove("ok", "warn", "bad");
    if (cls) this.el.classList.add(cls);
  }
}

// ---------------------------------------------------------------- trống số công tơ
export class Odometer {
  constructor(intDigits = 6, decDigits = 2, unit = "kWh") {
    this.n = intDigits; this.d = decDigits;
    this.el = h("div", { class: "odo", role: "img", "aria-label": "Chỉ số điện năng" });
    this.reels = [];
    for (let k = 0; k < intDigits + decDigits; k++) {
      if (k === intDigits) this.el.append(h("span", { class: "odo-sep" }));
      const reel = h("div", { class: "reel" }, ...Array.from({ length: 10 }, (_, i) => h("span", {}, String(i))));
      this.el.append(h("div", { class: "drum" + (k >= intDigits ? " dec" : "") }, reel));
      this.reels.push(reel);
    }
    this.el.append(h("span", { class: "unit" }, unit));
  }
  set(v) {
    if (!isNum(v)) return;
    const scaled = Math.floor(Math.max(0, v) * 10 ** this.d + 1e-6);
    const s = String(scaled).padStart(this.n + this.d, "0").slice(-(this.n + this.d));
    [...s].forEach((c, i) => { this.reels[i].style.transform = `translateY(calc(${-+c} * var(--dh)))`; });
    this.el.setAttribute("aria-label", `Chỉ số điện năng ${fmt(v, this.d)} kWh`);
  }
}

// ---------------------------------------------------------------- toast
export function toast({ title, text = "", level = "info", timeout = 5000 }) {
  const box = $("#toasts");
  const ic = { ok: "check", warn: "alert", crit: "alert", info: "info" }[level] || "info";
  const t = h("div", { class: `toast ${level}`, role: level === "crit" ? "alert" : "status" },
    h("span", { class: "ti" }, icon(ic)),
    h("div", {}, h("b", {}, title), text ? h("p", {}, text) : null),
    h("button", { class: "x", "aria-label": "Đóng thông báo", onclick: () => close() }, icon("x")));
  const close = () => { t.classList.add("out"); setTimeout(() => t.remove(), 260); };
  box.prepend(t);
  while (box.children.length > 4) box.lastChild.remove();
  if (timeout) setTimeout(close, timeout);
  return close;
}

// ---------------------------------------------------------------- hộp thoại
function openModal(build) {
  const dlg = $("#modal");
  return new Promise((resolve) => {
    dlg.innerHTML = "";
    const done = (v) => { dlg.close(); resolve(v); };
    dlg.append(build(done));
    dlg.onclose = () => resolve(undefined);
    dlg.oncancel = (e) => { e.preventDefault(); done(undefined); };
    dlg.showModal();
    setTimeout(() => dlg.querySelector("[autofocus]")?.focus(), 30);
  });
}

/** Hỏi xác nhận; trả true/false */
export function confirmBox({ title, text, ok = "Đồng ý", danger = false }) {
  return openModal((done) => h("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); done(true); } },
    h("div", { class: "mb" }, h("h3", {}, title), h("p", {}, text)),
    h("div", { class: "mf" },
      h("button", { type: "button", class: "btn", onclick: () => done(false) }, "Hủy"),
      h("button", { type: "submit", class: `btn ${danger ? "danger" : "primary"}`, autofocus: true }, ok)))).then((v) => !!v);
}

/** Hỏi mật khẩu mở khóa AI; trả {password, remember} hoặc undefined. verify(pw) ném lỗi nếu sai */
export function passwordBox({ title, text, verify }) {
  return openModal((done) => {
    const inp = h("input", { type: "password", autocomplete: "current-password", autofocus: true, "aria-label": "Mật khẩu" });
    const eye = h("button", { type: "button", "aria-label": "Hiện mật khẩu", onclick: () => { inp.type = inp.type === "password" ? "text" : "password"; eye.setAttribute("aria-label", inp.type === "password" ? "Hiện mật khẩu" : "Ẩn mật khẩu"); } }, icon("eye"));
    const rem = h("input", { type: "checkbox" });
    const err = h("div", { class: "err", role: "alert" });
    const sub = h("button", { type: "submit", class: "btn primary" }, "Mở khóa");
    return h("form", {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!inp.value) { err.textContent = "Nhập mật khẩu"; return; }
        sub.disabled = true; sub.replaceChildren(h("span", { class: "spin" }), "Đang giải mã…");
        try { const key = await verify(inp.value); done({ key, remember: rem.checked }); }
        catch (x) { err.textContent = x.message || "Sai mật khẩu"; sub.disabled = false; sub.textContent = "Mở khóa"; inp.select(); }
      },
    },
    h("div", { class: "mb" }, h("h3", {}, title), h("p", {}, text),
      h("div", { class: "field" }, h("div", { class: "input-u" }, inp, eye), err),
      h("label", { class: "check" }, rem, "Nhớ trên thiết bị này")),
    h("div", { class: "mf" }, h("button", { type: "button", class: "btn", onclick: () => done(undefined) }, "Hủy"), sub));
  });
}

// ---------------------------------------------------------------- công tắc
export function switchEl({ label, onchange }) {
  const input = h("input", { type: "checkbox", role: "switch", "aria-label": label });
  const wrap = h("span", { class: "switch" }, input, h("span", { class: "track" }), h("span", { class: "knob" }));
  input.addEventListener("change", (e) => { const want = input.checked; input.checked = !want; onchange?.(want, e); });
  return {
    el: wrap, input,
    set(v) { input.checked = !!v; input.setAttribute("aria-checked", String(!!v)); },
    pending(p) { wrap.classList.toggle("pending", !!p); input.disabled = !!p; },
    disabled(d) { wrap.classList.toggle("disabled", !!d); input.disabled = !!d; },
  };
}

// ---------------------------------------------------------------- âm báo
let actx = null;
export function beep(level = "warn") {
  if (!ls.get("pm01.sound", true)) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const seq = level === "crit" ? [880, 660, 880] : level === "warn" ? [740, 740] : [600];
    seq.forEach((f, k) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + k * 0.18;
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.16);
    });
  } catch {}
}
