-- Данные из открытых наборов ФНС (отдельная таблица: сборщик логотипов её не трогает).
-- Источники: sshr2019 (численность), revexp (доходы/расходы), paytax (уплаченные налоги),
-- snr (спецрежимы), rsmp (реестр МСП: категория, регион, ОКВЭД). Даты наборов — в sources.
create table if not exists public.company_fns (
  inn text primary key references public.registry_companies(inn) on delete cascade,
  -- численность
  headcount integer,                 -- среднесписочная численность
  headcount_year integer,
  -- бухотчётность
  income numeric,                    -- сумма доходов по отчётности, руб.
  expense numeric,                   -- сумма расходов, руб.
  finance_year integer,
  -- налоги
  taxes jsonb not null default '{}'::jsonb,  -- {"Налог на прибыль": 123, ...} — все виды как в наборе
  taxes_total numeric,               -- все налоги и взносы
  profit_tax numeric,                -- налог на прибыль
  insurance_total numeric,           -- страховые взносы (прокси фонда оплаты труда)
  taxes_year integer,
  tax_regime text,                   -- usn / ausn / general (общий режим)
  -- реестр МСП
  msp_category text,                 -- micro / small / medium; null = нет в реестре МСП
  msp_since date,
  region_code text,
  region_name text,
  city text,
  okved_main text,
  okved_main_name text,
  okved_extra text[] not null default '{}',
  okved_version text,
  -- служебное
  in_sets text[] not null default '{}',     -- в каких наборах компания нашлась
  sources jsonb not null default '{}'::jsonb, -- {"paytax": "data-20260401", ...}
  updated_at timestamptz not null default now()
);
alter table public.company_fns enable row level security;
drop policy if exists fns_active_read on public.company_fns;
drop policy if exists fns_owner_write on public.company_fns;
create policy fns_active_read on public.company_fns for select using (active_profile());
create policy fns_owner_write on public.company_fns for all using (is_owner()) with check (is_owner());
-- отдельные налоги для сравнения компаний на разных режимах
alter table public.company_fns
  add column if not exists usn_tax numeric,      -- налог при УСН
  add column if not exists vat numeric,          -- НДС
  add column if not exists result_tax numeric;   -- налог с результата: налог на прибыль или налог при УСН (что платит компания)
