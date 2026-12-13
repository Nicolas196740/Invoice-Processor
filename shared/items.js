/**
 * Item-level prices and price-change alerts (v2).
 * Shared by the server (saves items, creates alerts) and the browser (shows alerts before Send).
 */
import { round2 } from './rules.js';

// A price change this big (either way) creates an alert.
export const ALERT_PCT = 5;

const round4 = (n) => Math.round(Number(n) * 10000) / 10000;
const num = (v) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));

/**
 * The same product on two invoices gets the same key.
 * With an item code:   "gfs|#12345"
 * Without one:         "capri|mozzarella whole milk shredded 5 lb"  (lowercase, no punctuation, single spaces)
 */
export function itemKey(vendor, itemCode, description) {
  const v = String(vendor || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const code = String(itemCode || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (code) return v + '|#' + code;
  const d = String(description || '').toLowerCase()
    .replace(/[^a-z0-9.\s]/g, ' ')   // drop punctuation, keep "5.5"
    .replace(/(^|\s)\.(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return v + '|' + d;
}

/** Tidies the items Claude read: drops empty rows, works out a missing unit price from total / quantity. */
export function cleanItems(vendor, items) {
  return (items || []).map((i) => {
    const quantity = num(i.quantity);
    const lineTotal = num(i.line_total);
    let unitPrice = num(i.unit_price);
    if ((unitPrice === null || unitPrice === 0) && lineTotal !== null && quantity) unitPrice = lineTotal / quantity;
    const description = String(i.description || '').trim().slice(0, 200);
    const code = String(i.item_code || '').trim().slice(0, 40);
    return {
      item_key: itemKey(vendor, code, description),
      description,
      item_code: code,
      quantity: quantity === null ? null : round4(quantity),
      unit: String(i.unit || '').trim().slice(0, 20),
      unit_price: unitPrice === null ? null : round4(unitPrice),
      line_total: lineTotal === null ? null : round2(lineTotal),
    };
  }).filter((i) => i.description && i.unit_price !== null && i.unit_price > 0);
}

/** % change from old to new price, one decimal: 21.40 -> 23.75 = 11.0 */
export function pctChange(oldPrice, newPrice) {
  if (!oldPrice) return 0;
  return Math.round(((newPrice - oldPrice) / oldPrice) * 1000) / 10;
}

/**
 * Compares each item with the last price paid for the same item.
 * lastPrices: { [item_key]: unit_price } from earlier invoices.
 * Returns one alert per item whose price moved ALERT_PCT% or more, biggest dollar impact first.
 */
export function priceAlerts(items, lastPrices, threshold = ALERT_PCT) {
  const seen = new Set();
  const out = [];
  for (const i of items || []) {
    if (seen.has(i.item_key)) continue; // the same item twice on one invoice: compare once
    seen.add(i.item_key);
    const old = num(lastPrices && lastPrices[i.item_key]);
    if (!old || !i.unit_price) continue;
    const pct = pctChange(old, i.unit_price);
    if (Math.abs(pct) < threshold) continue;
    out.push({
      item_key: i.item_key,
      description: i.description,
      unit: i.unit,
      old_price: round4(old),
      new_price: i.unit_price,
      pct_change: pct,
      quantity: i.quantity,
      impact: i.quantity ? round2((i.unit_price - old) * i.quantity) : null,
    });
  }
  return out.sort((a, b) => Math.abs(b.impact || 0) - Math.abs(a.impact || 0));
}

/** "Mozzarella 5 lb: $21.40 → $23.75 (+11.0%)" */
export function alertText(a) {
  const sign = a.pct_change > 0 ? '+' : '';
  return a.description + ': $' + Number(a.old_price).toFixed(2) + ' → $' + Number(a.new_price).toFixed(2) +
    ' (' + sign + Number(a.pct_change).toFixed(1) + '%)';
}
