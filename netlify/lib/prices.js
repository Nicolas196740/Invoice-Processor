// Price history lookups for v2 price-change alerts.
import { cleanItems, priceAlerts } from '../../shared/items.js';

/** The signed-in user's store (or null for accounts that haven't joined one yet). */
export async function storeOf(db, userId) {
  const { data } = await db.from('profiles').select('store_id, initials').eq('id', userId).single();
  return data || { store_id: null, initials: '' };
}

/**
 * Last unit price paid for each item_key, on or before `date`, at the same store
 * (or, for an account without a store, by the same user).
 */
export async function lastPrices(db, { storeId, userId, keys, date }) {
  const out = {};
  if (!keys.length) return out;
  let q = db.from('invoice_items').select('item_key, unit_price, invoice_date, created_at')
    .in('item_key', keys.slice(0, 200))
    .order('invoice_date', { ascending: false }).order('created_at', { ascending: false })
    .limit(2000);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date || '')) q = q.lte('invoice_date', date);
  q = storeId ? q.eq('store_id', storeId) : q.eq('user_id', userId);
  const { data, error } = await q;
  if (error) throw new Error('Could not look up past prices: ' + error.message);
  for (const r of data) if (!(r.item_key in out) && r.unit_price !== null) out[r.item_key] = Number(r.unit_price);
  return out;
}

/** Items cleaned + alerts compared with this store's price history. */
export async function itemsAndAlerts(db, { storeId, userId, vendor, date, rawItems }) {
  const items = cleanItems(vendor, rawItems);
  const last = await lastPrices(db, { storeId, userId, keys: [...new Set(items.map((i) => i.item_key))], date });
  return { items, alerts: priceAlerts(items, last) };
}
