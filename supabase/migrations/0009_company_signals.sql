-- Признаки узнаваемости компании (отдельная таблица, чтобы сборщик логотипов их не затирал).
-- tranco_rank — место домена в открытом рейтинге посещаемости Tranco (top-1M), null = не в рейтинге.
-- wikidata_id / wiki_ru / wiki_en — объект Викиданных и статьи в Википедии.
-- ratings — попадание в отраслевые рейтинги ИТ-компаний: [{source, year, place}].
create table if not exists public.company_signals (
  inn text primary key references public.registry_companies(inn) on delete cascade,
  tranco_rank integer,
  tranco_domain text,
  tranco_list_date date,
  wikidata_id text,
  wiki_ru text,
  wiki_en text,
  ratings jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.company_signals enable row level security;
drop policy if exists signals_active_read on public.company_signals;
drop policy if exists signals_owner_write on public.company_signals;
create policy signals_active_read on public.company_signals for select using (active_profile());
create policy signals_owner_write on public.company_signals for all using (is_owner()) with check (is_owner());
