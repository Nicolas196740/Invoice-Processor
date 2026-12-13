-- v2 (final project): stores + franchise groups, item-level prices, price-change alerts.
--
-- Who sees what:
--   staff -> their own store's invoices, items and alerts
--   owner -> every store in their group (same stores.group_name)
--   everyone -> also the invoices they sent themselves (so old midterm invoices without a store still show)
-- Writing invoices, items and alerts stays server-only (Netlify Functions), like before.

-- ───────── Stores ─────────
create table public.stores (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 60),
  group_name  text not null check (char_length(group_name) between 2 and 60),
  invite_code text not null unique,
  created_at  timestamptz not null default now()
);
create index stores_group_name_idx on public.stores (group_name);

alter table public.profiles add column store_id uuid references public.stores(id) on delete set null;
alter table public.profiles add column role text not null default 'staff' check (role in ('staff', 'owner'));
create index profiles_store_id_idx on public.profiles (store_id);

alter table public.invoices add column store_id uuid references public.stores(id) on delete set null;
create index invoices_store_id_idx on public.invoices (store_id);
create index invoices_invoice_date_idx on public.invoices (invoice_date);

-- Can the signed-in user see this store? (security definer so it can read profiles/stores without RLS loops)
create function public.can_see_store(s uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.profiles p
    join public.stores mine on mine.id = p.store_id
    join public.stores target on target.id = s
    where p.id = (select auth.uid())
      and (p.store_id = s or (p.role = 'owner' and target.group_name = mine.group_name))
  )
$$;
revoke execute on function public.can_see_store(uuid) from public, anon;
grant execute on function public.can_see_store(uuid) to authenticated;

alter table public.stores enable row level security;
create policy "see own or group stores" on public.stores for select to authenticated
  using (public.can_see_store(id));

-- Invoices: your own, or any store you can see.
alter policy "users read own invoices" on public.invoices using (
  (select auth.uid()) = user_id or (store_id is not null and public.can_see_store(store_id))
);
alter policy "users read own invoice lines" on public.invoice_lines using (
  exists (select 1 from public.invoices i where i.id = invoice_id
          and (i.user_id = (select auth.uid()) or (i.store_id is not null and public.can_see_store(i.store_id))))
);

-- ───────── Item-level prices ─────────
create table public.invoice_items (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.invoices(id) on delete cascade,
  store_id     uuid references public.stores(id) on delete set null,
  user_id      uuid not null references auth.users(id),
  vendor       text not null,
  item_key     text not null,          -- vendor + item code, or vendor + cleaned-up description
  description  text not null,
  item_code    text not null default '',
  quantity     numeric(12,3),
  unit         text not null default '',
  unit_price   numeric(12,4),
  line_total   numeric(12,2),
  invoice_date date not null,
  created_at   timestamptz not null default now()
);
create index invoice_items_invoice_id_idx on public.invoice_items (invoice_id);
create index invoice_items_lookup_idx on public.invoice_items (item_key, invoice_date desc);
create index invoice_items_store_id_idx on public.invoice_items (store_id);
create index invoice_items_user_id_idx on public.invoice_items (user_id);

alter table public.invoice_items enable row level security;
create policy "read visible invoice items" on public.invoice_items for select to authenticated using (
  (select auth.uid()) = user_id or (store_id is not null and public.can_see_store(store_id))
);

-- ───────── Price-change alerts ─────────
create table public.price_alerts (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.invoices(id) on delete cascade,
  store_id     uuid references public.stores(id) on delete set null,
  user_id      uuid not null references auth.users(id),
  vendor       text not null,
  item_key     text not null,
  description  text not null,
  unit         text not null default '',
  old_price    numeric(12,4) not null,
  new_price    numeric(12,4) not null,
  pct_change   numeric(8,2) not null,   -- +11.0 = 11% more expensive
  quantity     numeric(12,3),
  impact       numeric(12,2),           -- (new - old) x quantity on this invoice
  invoice_date date not null,
  seen         boolean not null default false,
  created_at   timestamptz not null default now()
);
create index price_alerts_invoice_id_idx on public.price_alerts (invoice_id);
create index price_alerts_store_id_idx on public.price_alerts (store_id);
create index price_alerts_user_id_idx on public.price_alerts (user_id);

alter table public.price_alerts enable row level security;
create policy "read visible price alerts" on public.price_alerts for select to authenticated using (
  (select auth.uid()) = user_id or (store_id is not null and public.can_see_store(store_id))
);
-- The browser may only flip "seen" on alerts it can see.
create policy "mark visible alerts seen" on public.price_alerts for update to authenticated
  using ((select auth.uid()) = user_id or (store_id is not null and public.can_see_store(store_id)))
  with check ((select auth.uid()) = user_id or (store_id is not null and public.can_see_store(store_id)));
revoke update on public.price_alerts from authenticated, anon;
grant update (seen) on public.price_alerts to authenticated;

-- ───────── Join / create a store (from the browser) ─────────
create function public.join_store(code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if (select auth.uid()) is null then raise exception 'Please sign in again.'; end if;
  select id into sid from public.stores where invite_code = upper(trim(code));
  if sid is null then raise exception 'That invite code was not found.'; end if;
  update public.profiles set store_id = sid, role = 'staff' where id = (select auth.uid());
  return sid;
end $$;

create function public.create_store(store_name text, group_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare sid uuid; code text;
begin
  if (select auth.uid()) is null then raise exception 'Please sign in again.'; end if;
  if char_length(trim(store_name)) < 2 or char_length(trim(group_name)) < 2 then
    raise exception 'Store and group names need at least 2 letters.';
  end if;
  -- One owner per group name: you can't create a store inside someone else's group.
  if exists (select 1 from public.stores s where lower(s.group_name) = lower(trim(group_name))
             and not public.can_see_store(s.id)) then
    raise exception 'That group name is taken. Ask its owner for an invite code.';
  end if;
  loop
    code := upper(substr(md5(gen_random_uuid()::text), 1, 6));
    exit when not exists (select 1 from public.stores where invite_code = code);
  end loop;
  insert into public.stores (name, group_name, invite_code) values (trim(store_name), trim(group_name), code)
  returning id into sid;
  update public.profiles set store_id = sid, role = 'owner' where id = (select auth.uid());
  return sid;
end $$;

-- Owner switches which of their group's stores they are working in.
create function public.switch_store(s uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'owner')
     or not public.can_see_store(s) then
    raise exception 'You can only switch to stores in your group.';
  end if;
  update public.profiles set store_id = s where id = (select auth.uid());
end $$;

revoke execute on function public.join_store(text) from public, anon;
revoke execute on function public.create_store(text, text) from public, anon;
revoke execute on function public.switch_store(uuid) from public, anon;
grant execute on function public.join_store(text) to authenticated;
grant execute on function public.create_store(text, text) to authenticated;
grant execute on function public.switch_store(uuid) to authenticated;

-- ───────── save_invoice v2: invoice + lines + items + alerts in one step ─────────
create or replace function public.save_invoice_v2(inv jsonb, lines jsonb, items jsonb, alerts jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid; sid uuid := nullif(inv->>'store_id', '')::uuid; uid uuid := (inv->>'user_id')::uuid;
        d date := (inv->>'invoice_date')::date;
begin
  insert into public.invoices (user_id, store_id, vendor, invoice_number, dup_key, invoice_date, total, period_tab,
                               sheet_row, sent_by, comment, pdf_path, duplicate_override)
  values (uid, sid, inv->>'vendor', inv->>'invoice_number', inv->>'dup_key', d, (inv->>'total')::numeric,
          inv->>'period_tab', (inv->>'sheet_row')::int, inv->>'sent_by', coalesce(inv->>'comment', ''),
          inv->>'pdf_path', coalesce((inv->>'duplicate_override')::boolean, false))
  returning id into new_id;

  insert into public.invoice_lines (invoice_id, category, amount)
  select new_id, l->>'category', (l->>'amount')::numeric from jsonb_array_elements(lines) l;

  insert into public.invoice_items (invoice_id, store_id, user_id, vendor, item_key, description, item_code,
                                    quantity, unit, unit_price, line_total, invoice_date)
  select new_id, sid, uid, inv->>'vendor', i->>'item_key', i->>'description', coalesce(i->>'item_code', ''),
         nullif(i->>'quantity', '')::numeric, coalesce(i->>'unit', ''), nullif(i->>'unit_price', '')::numeric,
         nullif(i->>'line_total', '')::numeric, d
  from jsonb_array_elements(coalesce(items, '[]'::jsonb)) i;

  insert into public.price_alerts (invoice_id, store_id, user_id, vendor, item_key, description, unit, old_price,
                                   new_price, pct_change, quantity, impact, invoice_date)
  select new_id, sid, uid, inv->>'vendor', a->>'item_key', a->>'description', coalesce(a->>'unit', ''),
         (a->>'old_price')::numeric, (a->>'new_price')::numeric, (a->>'pct_change')::numeric,
         nullif(a->>'quantity', '')::numeric, nullif(a->>'impact', '')::numeric, d
  from jsonb_array_elements(coalesce(alerts, '[]'::jsonb)) a;

  return new_id;
end $$;
revoke execute on function public.save_invoice_v2(jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_invoice_v2(jsonb, jsonb, jsonb, jsonb) to service_role;
