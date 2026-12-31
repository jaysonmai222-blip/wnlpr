-- Lets an account keep its starting balance. For a project made before schema.sql named settings; running
-- it twice does no harm, and no record is changed. To be run before the site that writes them goes live.
alter table public.records drop constraint if exists records_store_check;
alter table public.records add constraint records_store_check check (store in
  ('journals', 'trades', 'images', 'tags', 'transactions', 'backtests', 'backtestTrades', 'backtestImages', 'settings'));
