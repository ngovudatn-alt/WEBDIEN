// Tính tiền điện theo biểu giá bậc thang (cấu hình ở config.js → TARIFF).
import { CONFIG } from "../config.js";

/** Tiền điện cho số kWh trong 1 tháng. Trả {net, vat, total, tiers:[{kwh,price,cost}]} */
export function monthlyCost(kwh, tariff = CONFIG.TARIFF) {
  let rest = Math.max(0, kwh || 0), prev = 0, net = 0;
  const tiers = [];
  for (const t of tariff.TIERS) {
    const cap = t.upTo == null ? Infinity : t.upTo - prev;
    const used = Math.min(rest, cap);
    if (used > 0) { tiers.push({ kwh: used, price: t.price, cost: used * t.price }); net += used * t.price; }
    rest -= used;
    prev = t.upTo ?? prev;
    if (rest <= 0) break;
  }
  const vat = net * (tariff.VAT_RATE || 0);
  return { net, vat, total: net + vat, tiers };
}

/** Bậc hiện tại (1..n) ứng với tổng kWh tháng */
export function currentTier(kwh, tariff = CONFIG.TARIFF) {
  let prev = 0;
  for (let i = 0; i < tariff.TIERS.length; i++) {
    const t = tariff.TIERS[i];
    if (t.upTo == null || kwh <= t.upTo) return { index: i + 1, from: prev, to: t.upTo, price: t.price };
    prev = t.upTo;
  }
  return null;
}
