// Разделение официального и неофициального сегмента (решение владельца 09.12.2026).
// Сегмент, определённый автоматически по описанию / тексту сайта (без кодов Минцифры), официальным не считается:
// переносим его в segment_extra (неофициальный сегмент), а официальный сегмент очищаем — карточка уходит из «Готово».
// Сегмент, выбранный владельцем вручную без кодов, остаётся на месте с источником «manual».
// Ничего не удаляется: прежний сегмент и основание сохраняются в segment_extra / segment_extra_note.
// DRY=1 — только посчитать.
import { appendFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const DRY = process.env.DRY === "1";
const rows = [];
for (let f = 0; ; f += 1000) {
  const { data, error } = await db.from("registry_companies").select("inn,segment,segment_source,classification_status,evidence,it_codes")
    .eq("segment_source", "description").order("inn").range(f, f + 999);
  if (error) throw error; rows.push(...data); if (data.length < 1000) break;
}
const AUTO = /(определ[её]н автоматически|выбран среди сегментов|по описанию сайта|по тексту сайта)/i;
let moved = 0, manual = 0, errors = 0;
for (const r of rows) {
  const isAuto = AUTO.test(r.evidence ?? "");
  const patch = isAuto
    ? { segment_extra: r.segment, segment_extra_note: r.evidence, segment: "Не определено", segment_source: null, classification_status: "needs", evidence: null, primary_code: r.it_codes?.length ? undefined : null }
    : { segment_source: "manual" };
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
  if (isAuto) moved++; else manual++;
  if (DRY) continue;
  const { error } = await db.from("registry_companies").update({ ...patch, updated_at: new Date().toISOString() }).eq("inn", r.inn).eq("segment_source", "description");
  if (error) { errors++; console.log(r.inn, error.message); }
}
const msg = `Сегмент «по описанию»: всего ${rows.length}; перенесено в неофициальный сегмент — ${moved}; выбран владельцем вручную (оставлен, источник manual) — ${manual}; ошибок — ${errors}${DRY ? " (пробный прогон, без записи)" : ""}.`;
console.log(msg);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Итог\n${msg}\n`);
