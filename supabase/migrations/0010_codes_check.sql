-- Проверка кодов Минцифры на сайте и неофициальный (дополнительный) сегмент.
-- codes_check: что проверил сборщик кодов (find-codes.mjs) и чем закончилось — state = found | none | untrusted | failed.
--   «Без кодов» = state none: все способы размещения на сайте проверены, кодов нет.
-- segment_extra: сегмент по описанию / тексту сайта для компаний без кодов. Официальным не считается,
--   в «Готово» не учитывается; нужен, чтобы компании без кодов не выпадали из сегментации.
alter table public.registry_companies
  add column if not exists codes_check jsonb,
  add column if not exists segment_extra text,
  add column if not exists segment_extra_note text;

create index if not exists registry_companies_codes_state_idx on public.registry_companies ((codes_check->>'state'));

-- Источник сегмента «manual» — выбор владельца без кодов (раньше записывался как description).
alter table public.registry_companies drop constraint if exists registry_segment_source_chk;
alter table public.registry_companies add constraint registry_segment_source_chk check (segment_source is null or segment_source in ('codes','description','manual'));
