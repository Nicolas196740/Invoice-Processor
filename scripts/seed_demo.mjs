// Builds supabase/migrations/007_demo_seed.sql: a seed_demo() function that fills the DEMO account
// with 8 weeks of made-up invoice history for a 3-store demo franchise group.
//
// Everything is fake. Prices are set up so that uploading the 3 sample invoices on the About page
// (public/samples/) creates real price alerts:
//   GFS sample       -> mozzarella +10.9%, olive oil +5.9%
//   Warehouse sample -> 10 oz dough ball +5.8%
//   Tita sample      -> Chianti +7.4%
//
// Run:  node scripts/seed_demo.mjs
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cleanItems, priceAlerts } from '../shared/items.js';
import { dupKey, round2, gfsCategory } from '../shared/rules.js';
import { weekFromCalendar } from '../netlify/lib/sheet-logic.js';
import { DEMO_EMAIL } from '../netlify/lib/limits.js';

const GROUP = 'Mister O1 Demo Group';
const STORES = [
  { name: 'Boca Raton (demo)', code: 'BOCA26', factor: 1.0, initials: 'JR' },
  { name: 'Delray Beach (demo)', code: 'DLRY26', factor: 0.8, initials: 'AL' },
  { name: 'Fort Lauderdale (demo)', code: 'FTLD26', factor: 1.25, initials: 'MK' },
];
const FIRST_MONDAY = new Date(Date.UTC(2026, 9, 19)); // Oct 19, 2026 -> 8 weeks to Dec 13
const WEEKS = 8;
const CAL = [['Period', 'StartDate', 'EndDate'], ['P10', '9/28/26', '10/25/26'], ['P11', '10/26/26', '11/22/26'],
  ['P12', '11/23/26', '12/27/26']];

// Deterministic "random" so the file is the same every time it's built.
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const uuid = (s) => {
  const h = createHash('sha1').update('invoicepilot-demo:' + s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const day = (week, dow) => { // dow 0 = Monday
  const d = new Date(FIRST_MONDAY.getTime() + (week * 7 + dow) * 86400000);
  return d.toISOString().slice(0, 10);
};
// price(week): array of [fromWeek, price], last matching wins
const priceAt = (path, w) => path.filter(([from]) => w >= from).pop()[1];

// ── Vendors and their items (code, description, unit, base qty, price path, GFS group) ──
const GFS_ITEMS = [
  ['118702', 'ANCHOVY FLLT IN OLIVE OIL 12/28 OZ', 'CS', 1, [[0, 38.42]], 'Seafood'],
  ['402315', 'SAUCE PIZZA FCY W/BASIL 6/#10', 'CS', 4, [[0, 31.85]], 'Grocery'],
  ['556120', 'OIL OLIVE EXTRA VIRGIN 6/3 LTR', 'CS', 2, [[0, 38.90]], 'Grocery'],
  ['612044', 'BASIL FRESH 1 LB', 'LB', 2, [[0, 12.90], [5, 14.75]], 'Produce'],
  ['600118', 'ONION YELLOW JUMBO 50 LB', 'BG', 1, [[0, 32.10]], 'Produce'],
  ['600731', 'PEPPER GREEN BELL CHOICE 1-1/9 BU', 'CS', 1, [[0, 24.10], [3, 28.64]], 'Produce'],
  ['733905', 'CRUST PIZZA GLUTEN FREE 12IN 24/7 OZ', 'CS', 2, [[0, 46.90]], 'Frozen'],
  ['803461', 'CHEESE MOZZ WHL MLK SHRD 4/5 LB', 'CS', 6, [[0, 45.10], [4, 47.20]], 'Dairy'],
  ['801278', 'CHEESE PARM GRATED 2/5 LB', 'CS', 1, [[0, 48.60]], 'Dairy'],
  ['905512', 'BOX PIZZA 14IN KRAFT 50 CT', 'BDL', 3, [[0, 29.90], [6, 28.40]], 'Disposables'],
  ['907788', 'CUP PORTION 2 OZ PLAS 2500 CT', 'CS', 1, [[0, 36.15]], 'Disposables'],
  ['951203', 'DEGREASER HEAVY DUTY 4/1 GAL', 'CS', 1, [[0, 34.80]], 'Chemical'],
  ['951940', 'SANITIZER QUAT 4/1 GAL', 'CS', 1, [[0, 41.25]], 'Chemical'],
  ['980045', 'SODA COLA CAN 24/12 OZ', 'CS', 3, [[0, 13.95]], 'Beverage'],
  ['980310', 'WATER SPRING BTL 24/16.9 OZ', 'CS', 2, [[0, 5.48]], 'Beverage'],
];
const SIMPLE = {
  Warehouse: { category: 'Dough', days: [0, 3], items: [
    ['DB16', 'PIZZA DOUGH BALL 16 OZ (24/CS)', 'CS', 14, [[0, 36.00], [6, 38.50]]],
    ['DB10', 'PIZZA DOUGH BALL 10 OZ (36/CS)', 'CS', 2, [[0, 39.00]]]] },
  Capri: { category: 'Dairy', days: [2], items: [
    ['', 'Mozzarella Fior di Latte 6/2 LB', 'CS', 3, [[0, 31.80]]],
    ['', 'Ricotta Whole Milk 6/3 LB', 'CS', 1, [[0, 21.60], [5, 23.10]]],
    ['', 'Burrata 12/4 OZ', 'CS', 1, [[0, 44.40]]]] },
  Tita: { category: 'Beverage', days: [4], everyOther: true, items: [
    ['', 'Chianti Classico DOCG 2022 750 ml', 'BTL', 12, [[0, 13.50]]],
    ['', "Montepulciano d'Abruzzo 2023 750 ml", 'BTL', 12, [[0, 11.25]]],
    ['', 'Pinot Grigio delle Venezie 2024 750 ml', 'BTL', 6, [[0, 12.80]]]] },
  Unifirst: { category: 'Linen', days: [1], items: [
    ['', 'Apron bib white', 'EA', 20, [[0, 0.85]]],
    ['', 'Towel bar mop', 'EA', 60, [[0, 0.32]]],
    ['', 'Floor mat 3x5 rental', 'EA', 2, [[0, 6.50]]]] },
  Cozzini: { category: 'R&M', days: [3], every4: true, items: [
    ['', 'Knife exchange service', 'EA', 1, [[0, 48.00]]]] },
};

const qty = (base, store) => Math.max(1, Math.round(base * store.factor * (0.85 + rand() * 0.35)));

const invoices = [];
let n = { GFS: 9041600100, Warehouse: 4300, Capri: 7100, Tita: 10900, Unifirst: 551200, Cozzini: 88100 };

STORES.forEach((store, si) => {
  store.id = uuid('store-' + store.code);
  for (let w = 0; w < WEEKS; w++) {
    // GFS every Monday
    {
      const rows = GFS_ITEMS.filter(() => rand() > 0.12).map(([code, desc, unit, base, path, group]) => {
        const q = qty(base, store), p = priceAt(path, w);
        return { item_code: code, description: desc, unit, quantity: q, unit_price: p, line_total: round2(q * p), group };
      });
      const lines = {};
      rows.forEach((r) => { const c = gfsCategory(r.group); lines[c] = round2((lines[c] || 0) + r.line_total); });
      lines['Restaurant Expense'] = 6.95; // fuel charge
      invoices.push({ store, vendor: 'GFS', number: String(n.GFS++ + si * 1000), date: day(w, 0), rows, lines });
    }
    for (const [vendor, v] of Object.entries(SIMPLE)) {
      if (v.everyOther && w % 2 !== si % 2) continue;
      if (v.every4 && w % 4 !== si) continue;
      for (const dow of v.days) {
        const rows = v.items.map(([code, desc, unit, base, path]) => {
          const q = qty(base, store), p = priceAt(path, w);
          return { item_code: code, description: desc, unit, quantity: q, unit_price: p, line_total: round2(q * p) };
        });
        const total = round2(rows.reduce((a, r) => a + r.line_total, 0));
        const num = vendor === 'Warehouse' ? '00' + (n[vendor]++ + si * 300) : String(n[vendor]++ + si * 300);
        invoices.push({ store, vendor, number: num, date: day(w, dow), rows, lines: { [v.category]: total } });
      }
    }
  }
});

// Price alerts, in date order, per store — exactly the way the live app makes them.
invoices.sort((a, b) => a.date.localeCompare(b.date));
const last = {}; // store id -> { item_key: price }
for (const inv of invoices) {
  inv.id = uuid('inv-' + inv.vendor + inv.number);
  inv.items = cleanItems(inv.vendor, inv.rows);
  const mine = (last[inv.store.id] ||= {});
  inv.alerts = priceAlerts(inv.items, mine);
  inv.items.forEach((i) => { mine[i.item_key] = i.unit_price; });
  inv.total = round2(Object.values(inv.lines).reduce((a, b) => a + b, 0));
  inv.tab = weekFromCalendar(CAL, inv.date).name;
}

// ── SQL ── (compact JSON unpacked by plpgsql, so the file stays small)
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const cat = []; const catIdx = {};
const catOf = (vendor, it) => {
  const k = vendor + '\u0000' + it.item_key + '\u0000' + it.description;
  if (!(k in catIdx)) { catIdx[k] = cat.length; cat.push([vendor, it.item_key, it.description, it.item_code, it.unit]); }
  return catIdx[k];
};
const newest = invoices[invoices.length - 1].date;
const data = {
  stores: STORES.map((s) => [s.name, s.code]),
  inv: invoices.map((i) => [STORES.indexOf(i.store), i.vendor, i.number, dupKey(i.vendor, i.number), i.date, i.total, i.tab, i.store.initials]),
  lines: invoices.flatMap((i, x) => Object.entries(i.lines).map(([c, a]) => [x, c, a])),
  items: invoices.flatMap((i, x) => i.items.map((it) => [x, catOf(i.vendor, it), it.quantity, it.unit_price, it.line_total])),
  alerts: invoices.flatMap((i, x) => i.alerts.map((a) => {
    const it = i.items.find((y) => y.item_key === a.item_key);
    return [x, catOf(i.vendor, it), a.old_price, a.new_price, a.pct_change, a.quantity, a.impact,
      (Date.parse(newest) - Date.parse(i.date)) / 86400000 > 21];
  })),
};
data.cat = cat;
const json = JSON.stringify(data);
const items = data.items, alerts = data.alerts;
const sql = `-- GENERATED by scripts/seed_demo.mjs — do not edit by hand. Made-up demo data only.
-- seed_demo() (re)fills the demo account (${DEMO_EMAIL}): ${STORES.length} stores, ${invoices.length} invoices,
-- ${items.length} item lines, ${alerts.length} price alerts.
-- It runs automatically when the demo user is created, and can be re-run with:  select public.seed_demo();

create or replace function public.seed_demo()
returns text language plpgsql security definer set search_path = '' as $fn$
declare
  uid uuid; d jsonb := ${q(json)}::jsonb;
  sids uuid[] := '{}'; iids uuid[] := '{}'; x jsonb; new_id uuid;
begin
  select id into uid from auth.users where lower(email) = ${q(DEMO_EMAIL)};
  if uid is null then return 'Demo user ${DEMO_EMAIL} does not exist yet.'; end if;

  delete from public.invoices where user_id = uid;   -- lines, items and alerts go with them
  update public.profiles set store_id = null where store_id in (select id from public.stores where group_name = ${q(GROUP)});
  delete from public.stores where group_name = ${q(GROUP)};

  for x in select * from jsonb_array_elements(d->'stores') loop
    insert into public.stores (name, group_name, invite_code) values (x->>0, ${q(GROUP)}, x->>1) returning id into new_id;
    sids := sids || new_id;
  end loop;
  update public.profiles set full_name = 'Demo Owner', initials = 'DO', role = 'owner', store_id = sids[1] where id = uid;

  for x in select * from jsonb_array_elements(d->'inv') loop
    insert into public.invoices (user_id, store_id, vendor, invoice_number, dup_key, invoice_date, total, period_tab, sent_by, comment, pdf_path)
    values (uid, sids[(x->>0)::int + 1], x->>1, x->>2, x->>3, (x->>4)::date, (x->>5)::numeric, x->>6, x->>7, 'Demo history', 'demo/no-pdf')
    returning id into new_id;
    iids := iids || new_id;
  end loop;

  insert into public.invoice_lines (invoice_id, category, amount)
  select iids[(l->>0)::int + 1], l->>1, (l->>2)::numeric from jsonb_array_elements(d->'lines') l;

  insert into public.invoice_items (invoice_id, store_id, user_id, vendor, item_key, description, item_code, quantity, unit, unit_price, line_total, invoice_date)
  select i.id, i.store_id, uid, c->>0, c->>1, c->>2, c->>3, (it->>2)::numeric, c->>4, (it->>3)::numeric, (it->>4)::numeric, i.invoice_date
  from jsonb_array_elements(d->'items') it
  join public.invoices i on i.id = iids[(it->>0)::int + 1]
  cross join lateral (select d->'cat'->((it->>1)::int) as c) cc;

  insert into public.price_alerts (invoice_id, store_id, user_id, vendor, item_key, description, unit, old_price, new_price, pct_change, quantity, impact, invoice_date, seen)
  select i.id, i.store_id, uid, c->>0, c->>1, c->>2, c->>4, (a->>2)::numeric, (a->>3)::numeric, (a->>4)::numeric,
         (a->>5)::numeric, (a->>6)::numeric, i.invoice_date, (a->>7)::boolean
  from jsonb_array_elements(d->'alerts') a
  join public.invoices i on i.id = iids[(a->>0)::int + 1]
  cross join lateral (select d->'cat'->((a->>1)::int) as c) cc;

  return 'Demo data ready: ' || array_length(iids, 1) || ' invoices.';
end $fn$;
revoke execute on function public.seed_demo() from public, anon, authenticated;

-- Create the demo data automatically the moment the demo user is created in Supabase.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $fn$
declare n text := coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', '');
begin
  insert into public.profiles (id, email, full_name, initials)
  values (new.id, coalesce(new.email, ''), n, public.make_initials(n))
  on conflict (id) do nothing;
  if lower(coalesce(new.email, '')) = ${q(DEMO_EMAIL)} then
    perform public.seed_demo();
  end if;
  return new;
end $fn$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- If the demo user already exists, fill it now.
select public.seed_demo();
`;
writeFileSync(new URL('../supabase/migrations/007_demo_seed.sql', import.meta.url), sql);
console.log(`${invoices.length} invoices, ${items.length} items, ${alerts.length} alerts, ${sql.length} bytes`);
