// v2 dashboard: weekly spend, categories, vendors, stores side by side, price alerts.
// All data comes straight from Supabase; Row Level Security decides which stores you can see.
import { supabase } from './supabase.js';
import { alertText } from '../shared/items.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => '$' + Math.round(Number(n)).toLocaleString('en-US');
const fmt2 = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Monday of the week (YYYY-MM-DD) for a date string. */
export function weekStart(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const short = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Groups invoices into the 8 weeks ending with the newest week that has data. Pure, so it can be tested. */
export function summarize(invoices, alerts, weeksBack = 8) {
  const weeks = [];
  if (!invoices.length) return { weeks, byWeek: {}, latest: null };
  const latest = weekStart(invoices.reduce((m, i) => (i.invoice_date > m ? i.invoice_date : m), ''));
  for (let k = weeksBack - 1; k >= 0; k--) weeks.push(addDays(latest, -7 * k));
  const byWeek = {};
  weeks.forEach((w) => { byWeek[w] = { total: 0, count: 0, cats: {}, vendors: {}, stores: {} }; });
  for (const inv of invoices) {
    const b = byWeek[weekStart(inv.invoice_date)];
    if (!b) continue;
    b.total += Number(inv.total); b.count++;
    b.vendors[inv.vendor] = (b.vendors[inv.vendor] || 0) + Number(inv.total);
    b.stores[inv.store_id || 'none'] = (b.stores[inv.store_id || 'none'] || 0) + Number(inv.total);
    (inv.invoice_lines || []).forEach((l) => { b.cats[l.category] = (b.cats[l.category] || 0) + Number(l.amount); });
  }
  const recentAlerts = (alerts || []).filter((a) => a.invoice_date >= addDays(latest, -21));
  const increaseImpact = recentAlerts.filter((a) => a.pct_change > 0).reduce((s, a) => s + Number(a.impact || 0), 0);
  return { weeks, byWeek, latest, increaseImpact };
}

const D = { stores: [], storeFilter: 'all', selWeek: null, data: null, alerts: [], invoices: [] };

function hbars(el, entries, emptyText) {
  el.innerHTML = '';
  if (!entries.length) { el.innerHTML = '<div class="empty"></div>'; el.firstChild.textContent = emptyText; return; }
  const max = Math.max(...entries.map((e) => e[1]));
  for (const [label, val] of entries) {
    const row = document.createElement('div'); row.className = 'hbar';
    const top = document.createElement('div'); top.className = 'top';
    const a = document.createElement('span'); a.textContent = label;
    const b = document.createElement('b'); b.textContent = fmt(val);
    top.append(a, b);
    const tr = document.createElement('div'); tr.className = 'track';
    const f = document.createElement('div'); f.className = 'fill'; f.style.width = Math.max(1, (val / max) * 100) + '%';
    tr.appendChild(f); row.append(top, tr); el.appendChild(row);
  }
}

function kpi(label, value, delta, deltaClass) {
  const d = document.createElement('div'); d.className = 'kpi';
  const v = document.createElement('div'); v.className = 'v'; v.textContent = value;
  const l = document.createElement('div'); l.className = 'l'; l.textContent = label;
  d.append(v, l);
  if (delta) { const x = document.createElement('div'); x.className = 'd ' + (deltaClass || ''); x.textContent = delta; d.appendChild(x); }
  return d;
}

const storeName = (id) => (D.stores.find((s) => s.id === id) || {}).name || 'Your invoices';

function render() {
  const inv = D.storeFilter === 'all' ? D.invoices : D.invoices.filter((i) => i.store_id === D.storeFilter);
  const al = D.storeFilter === 'all' ? D.alerts : D.alerts.filter((a) => a.store_id === D.storeFilter);
  const S = summarize(inv, al);
  if (!S.latest) {
    $('kpis').innerHTML = '';
    $('dWeekLabel').textContent = 'No invoices yet. Send your first one from "New invoice".';
    ['chWeeks', 'chCats', 'chVendors', 'recent', 'alertList'].forEach((id) => { $(id).innerHTML = ''; });
    return;
  }
  if (!D.selWeek || !S.byWeek[D.selWeek]) D.selWeek = S.latest;
  const cur = S.byWeek[S.latest], prev = S.byWeek[addDays(S.latest, -7)];
  $('dWeekLabel').textContent = 'Latest week: ' + short(S.latest) + ' – ' + short(addDays(S.latest, 6)) +
    (D.storeFilter === 'all' && D.stores.length > 1 ? ' · all ' + D.stores.length + ' stores' : ' · ' + storeName(D.storeFilter));

  // KPIs
  const k = $('kpis'); k.innerHTML = '';
  const ch = prev && prev.total ? Math.round(((cur.total - prev.total) / prev.total) * 1000) / 10 : null;
  k.appendChild(kpi('Spend, latest week', fmt(cur.total), ch === null ? '' : (ch > 0 ? '▲ ' : '▼ ') + Math.abs(ch) + '% vs week before', ch > 0 ? 'up' : 'down'));
  k.appendChild(kpi('Invoices, latest week', String(cur.count)));
  const open = al.filter((a) => !a.seen).length;
  k.appendChild(kpi('Open price alerts', String(open), open ? 'needs a look' : 'all clear', open ? 'up' : 'down'));
  k.appendChild(kpi('Extra cost from price increases (3 wks)', fmt2(S.increaseImpact)));

  // Weekly bars
  const wEl = $('chWeeks'); wEl.innerHTML = '';
  const max = Math.max(1, ...S.weeks.map((w) => S.byWeek[w].total));
  for (const w of S.weeks) {
    const b = document.createElement('button'); b.className = 'wk' + (w === D.selWeek ? ' sel' : '');
    b.setAttribute('aria-label', 'Week of ' + short(w) + ': ' + fmt(S.byWeek[w].total));
    const amt = document.createElement('div'); amt.className = 'amt'; const tw = S.byWeek[w].total;
    amt.textContent = !tw ? '' : tw >= 1000 ? '$' + (tw / 1000).toFixed(1) + 'k' : fmt(tw);
    const bar = document.createElement('div'); bar.className = 'bar'; bar.style.height = (S.byWeek[w].total / max) * 125 + 'px';
    const lbl = document.createElement('div'); lbl.className = 'lbl'; lbl.textContent = short(w);
    b.append(amt, bar, lbl);
    b.onclick = () => { D.selWeek = w; render(); };
    wEl.appendChild(b);
  }

  // Categories for the selected week
  const sel = S.byWeek[D.selWeek];
  $('catTitle').textContent = 'Spend by category · week of ' + short(D.selWeek);
  hbars($('chCats'), Object.entries(sel.cats).sort((a, b) => b[1] - a[1]), 'No invoices that week.');

  // Vendors, last 4 weeks
  const v = {};
  S.weeks.slice(-4).forEach((w) => Object.entries(S.byWeek[w].vendors).forEach(([n, t]) => { v[n] = (v[n] || 0) + t; }));
  hbars($('chVendors'), Object.entries(v).sort((a, b) => b[1] - a[1]).slice(0, 6), 'No invoices yet.');

  // Stores side by side (owner, all stores)
  const showStores = D.storeFilter === 'all' && D.stores.length > 1;
  $('storesCard').classList.toggle('hidden', !showStores);
  if (showStores) {
    $('storesTitle').textContent = 'Stores side by side · week of ' + short(D.selWeek);
    hbars($('chStores'), D.stores.map((s) => [s.name, sel.stores[s.id] || 0]).sort((a, b) => b[1] - a[1]), 'No data.');
  }

  // Alerts
  const aEl = $('alertList'); aEl.innerHTML = '';
  const list = al.slice().sort((a, b) => (a.seen - b.seen) || b.invoice_date.localeCompare(a.invoice_date)).slice(0, 8);
  if (!list.length) aEl.innerHTML = '<div class="empty">No price changes of 5% or more yet.</div>';
  for (const a of list) {
    const row = document.createElement('div'); row.className = 'alert' + (a.seen ? ' seen' : '');
    const what = document.createElement('div'); what.className = 'what';
    const t = document.createElement('div'); t.textContent = alertText(a);
    const m = document.createElement('div'); m.className = 'muted';
    m.textContent = a.vendor + ' · ' + short(a.invoice_date) + (showStores ? ' · ' + storeName(a.store_id) : '') +
      (a.impact ? ' · ' + (a.impact > 0 ? '+' : '−') + fmt2(Math.abs(a.impact)) + ' on this order' : '');
    what.append(t, m);
    const pct = document.createElement('span'); pct.className = 'pct ' + (a.pct_change > 0 ? 'up' : 'down');
    pct.textContent = (a.pct_change > 0 ? '▲' : '▼') + Math.abs(a.pct_change) + '%';
    row.append(what, pct);
    if (!a.seen) {
      const btn = document.createElement('button'); btn.className = 'secondary'; btn.textContent = 'Seen';
      btn.onclick = async () => {
        btn.disabled = true;
        const { error } = await supabase.from('price_alerts').update({ seen: true }).eq('id', a.id);
        if (!error) { a.seen = true; render(); } else btn.disabled = false;
      };
      row.appendChild(btn);
    }
    aEl.appendChild(row);
  }

  // Recent invoices
  const r = $('recent'); r.innerHTML = '';
  const t = document.createElement('table');
  inv.slice().sort((a, b) => b.invoice_date.localeCompare(a.invoice_date) || b.created_at.localeCompare(a.created_at)).slice(0, 8).forEach((i) => {
    const tr = document.createElement('tr');
    const a = document.createElement('td');
    a.textContent = i.vendor + ' #' + i.invoice_number;
    const sm = document.createElement('div'); sm.className = 'muted';
    sm.textContent = short(i.invoice_date) + ' · ' + i.sent_by + (showStores ? ' · ' + storeName(i.store_id) : '');
    a.appendChild(sm);
    const b = document.createElement('td'); b.textContent = fmt2(i.total);
    tr.append(a, b); t.appendChild(tr);
  });
  r.appendChild(t);
}

export async function showDashboard(profile) {
  $('dashMsg').innerHTML = '';
  $('kpis').innerHTML = '<div class="spinner"></div>';
  try {
    const since = addDays(new Date().toISOString().slice(0, 10), -120);
    const [st, iv, al] = await Promise.all([
      supabase.from('stores').select('id, name, group_name').order('name'),
      supabase.from('invoices').select('id, store_id, vendor, invoice_number, invoice_date, total, sent_by, created_at, invoice_lines(category, amount)')
        .gte('invoice_date', since).order('invoice_date', { ascending: false }).limit(1000),
      supabase.from('price_alerts').select('id, store_id, vendor, description, unit, old_price, new_price, pct_change, impact, invoice_date, seen')
        .gte('invoice_date', since).order('invoice_date', { ascending: false }).limit(300),
    ]);
    const err = st.error || iv.error || al.error;
    if (err) throw new Error(err.message);
    D.stores = st.data; D.invoices = iv.data; D.alerts = al.data;

    const sel = $('dStore');
    const owner = profile.role === 'owner' && D.stores.length > 1;
    sel.classList.toggle('hidden', !owner);
    if (owner) {
      const keep = D.storeFilter;
      sel.innerHTML = '';
      [['all', 'All stores']].concat(D.stores.map((s) => [s.id, s.name])).forEach(([v, t]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o);
      });
      sel.value = D.stores.some((s) => s.id === keep) ? keep : 'all';
      D.storeFilter = sel.value;
      sel.onchange = () => { D.storeFilter = sel.value; D.selWeek = null; render(); };
    } else {
      D.storeFilter = 'all'; // staff: RLS already limits it to their store
    }
    render();
  } catch (e) {
    $('kpis').innerHTML = '';
    const d = document.createElement('div'); d.className = 'msg bad'; d.textContent = 'Could not load the dashboard: ' + e.message;
    $('dashMsg').appendChild(d);
  }
}
