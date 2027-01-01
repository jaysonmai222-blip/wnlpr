-- What AEVUM keeps for each account. Already applied to the project named in js/config.js; kept
-- here so that the database can be understood, and made again: first this file, then limits.sql.
--
-- The browser holds a full copy and does all the reading. This side only has to keep each
-- account's records apart, refuse to write over what a device has not seen, and hand out changes in
-- the order they happened. A record's fields are checked in the browser: js/data/schema.js.

create table public.records (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  store text not null check (store in ('journals', 'trades', 'images', 'tags', 'transactions',
    'backtests', 'backtestTrades', 'backtestImages', 'settings')), -- the last four came with backtests.sql and settings.sql
  id text not null check (length(id) between 1 and 200),
  data jsonb,               -- null once deleted; the row stays, to tell the other devices
  device text not null check (length(device) <= 100), -- which browser wrote it last
  rev bigint not null,      -- rises with every write
  day text generated always as (case when store = 'journals' then data ->> 'date' end) stored,
  primary key (user_id, store, id),
  check (pg_column_size(data) < 2000000),
  -- One journal a day. Checked at the end, since two journals may trade days in one go.
  constraint one_journal_a_day unique (user_id, day) deferrable initially deferred
);
create unique index records_in_order on public.records (user_id, rev);
create sequence public.records_rev;

alter table public.records enable row level security;
create policy "own records" on public.records for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.records from anon, authenticated;
revoke all on sequence public.records_rev from anon, authenticated;
grant select, insert, update on public.records to authenticated;
grant usage on sequence public.records_rev to authenticated;

-- Takes [{ store, id, base, data }], where base is the rev the device last saw, or null.
-- Whatever has changed since is left alone and left out of the answer, [{ store, id, rev }].
create function public.push_records(device text, changes jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := auth.uid();
  change jsonb;
  seen bigint;
  turn bigint;
  done jsonb := '[]';
begin
  if me is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  -- One push at a time for each account, so that a rev never appears after a later one.
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  for change in select value from jsonb_array_elements(changes) loop
    seen := null;
    select r.rev into seen from public.records r
      where r.user_id = me and r.store = change ->> 'store' and r.id = change ->> 'id';
    continue when seen is distinct from (change ->> 'base')::bigint;
    turn := nextval('public.records_rev');
    insert into public.records as r (user_id, store, id, data, device, rev)
      values (me, change ->> 'store', change ->> 'id', nullif(change -> 'data', 'null'), push_records.device, turn)
      on conflict (user_id, store, id)
      do update set data = excluded.data, device = excluded.device, rev = excluded.rev;
    done := done || jsonb_build_object('store', change -> 'store', 'id', change -> 'id', 'rev', turn);
  end loop;
  return done;
end $$;
revoke all on function public.push_records(text, jsonb) from public, anon;
grant execute on function public.push_records(text, jsonb) to authenticated;

-- The images themselves, each at <account>/<image id>. Private: only their owner can read them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('images', 'images', false, 15728640, array['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

create policy "read own images" on storage.objects for select to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text);
-- limits.sql makes the next one stricter.
create policy "add own images" on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete own images" on storage.objects for delete to authenticated
  using (bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text);
