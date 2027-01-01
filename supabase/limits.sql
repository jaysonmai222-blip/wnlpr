-- How much one account may keep, and the way to delete an account. To be run once after schema.sql;
-- running it twice does no harm, and no record or image is changed by it. Until it has been run the site
-- works as before, and says that deleting an account is not available yet.
--
-- The limits are far above what a journal kept by hand comes to. To change one, change the number and
-- run this file again. js/account/server.js knows the refusals by their words.

-- ---------- Records ----------

-- One record may be just under 2 MB: see the check in schema.sql. A page of 200,000 characters that was put
-- together from two devices, in any script, stays below it.

-- What one push may bring: 12 MB. The site sends about 2 MB at a time, and never above 7.
create or replace function public.limit_push() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  so_far bigint := coalesce(nullif(current_setting('aevum.pushed', true), ''), '0')::bigint
    + coalesce(pg_column_size(new.data), 0);
begin
  if so_far > 12000000 then raise exception 'push too large' using errcode = 'PT413'; end if;
  perform set_config('aevum.pushed', so_far::text, true); -- forgotten when the transaction ends
  return new;
end $$;
revoke all on function public.limit_push() from public, anon, authenticated;

-- What an account may hold: 100,000 records, those deleted among them, and 100 MB as they are stored.
-- Counted once for each push, at its very end. Whatever does not add anything always passes, so that
-- an account that is full can still be tidied.
create or replace function public.limit_records() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  held record;
begin
  if tg_op = 'UPDATE' and coalesce(pg_column_size(new.data), 0) <= coalesce(pg_column_size(old.data), 0) then return null; end if;
  if current_setting('aevum.counted', true) = new.user_id::text then return null; end if;
  -- The same turn as in push_records: two at once must not each count without the other.
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  select count(*) as records, coalesce(sum(pg_column_size(r.data)), 0) as bytes into held
    from public.records r where r.user_id = new.user_id;
  if held.records > 100000 or held.bytes > 100000000 then
    raise exception 'records full' using errcode = 'PT413';
  end if;
  perform set_config('aevum.counted', new.user_id::text, true);
  return null;
end $$;
revoke all on function public.limit_records() from public, anon, authenticated;

create or replace trigger limit_push before insert on public.records
  for each row execute function public.limit_push();
drop trigger if exists limit_records on public.records;
create constraint trigger limit_records after insert or update on public.records
  deferrable initially deferred for each row execute function public.limit_records();

-- ---------- Images ----------

-- Each at most 15 MB, and of a kind the site can show. Storage goes by the kind it is told: what is inside
-- a file is looked at only in the browser, in js/data/pictures.js.
update storage.buckets set public = false, file_size_limit = 15728640,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif'] where id = 'images';

-- 10,000 images and 2 GB for an account. Storage asks before it knows the size of a file, so the last ones
-- may reach a little beyond. Nobody else is told anything: it only ever looks at who asks.
create or replace function public.has_image_room() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from auth.users u where u.id = auth.uid())
    and count(*) < 10000 and coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 2000000000
  from storage.objects o
  where o.bucket_id = 'images' -- the names that begin with "<account>/"; "0" comes right after "/"
    and o.name collate "C" >= auth.uid()::text || '/' and o.name collate "C" < auth.uid()::text || '0'
$$;
revoke all on function public.has_image_room() from public, anon;
grant execute on function public.has_image_room() to authenticated; -- the policy asks in their name

-- Each at <account>/<image id>, and no deeper. No addresses for sending later: they would pass the count.
alter policy "add own images" on storage.objects with check (
  bucket_id = 'images' and (storage.foldername(name))[1] = (select auth.uid())::text
  and array_length(storage.foldername(name), 1) = 1
  and coalesce(current_setting('storage.operation', true), '') not like '%sign%'
  and (select public.has_image_room()));

-- ---------- Deleting an account ----------

-- Deletes whoever asks, and can be told of nobody else. Their records, sessions and the rest hang on the
-- row in auth.users and go with it, all at once or not at all. The files of the images have to go first,
-- through Storage: taking away their rows here would leave the files behind, and newer versions forbid it.
-- Asked again for an account that is gone already, it does nothing.
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0)); -- not in the middle of a push
  if exists (select from storage.objects o where o.bucket_id = 'images'
    and o.name collate "C" >= me::text || '/' and o.name collate "C" < me::text || '0') then
    raise exception 'images left' using errcode = 'PT409';
  end if;
  delete from auth.users u where u.id = me;
end $$;
revoke all on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;

-- So that the other devices of a deleted account can say so, when their sign-in has ended with it. It
-- answers anyone, but only about an id that they know already, and those are random.
-- Last in this file: the site takes it as the sign that all of the above is here.
create or replace function public.account_is_gone(who uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select from auth.users u where u.id = who)
$$;
revoke all on function public.account_is_gone(uuid) from public;
grant execute on function public.account_is_gone(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
