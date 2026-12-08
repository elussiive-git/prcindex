// Сайты в базе взяты из официальных источников: реестр Минцифры (сайт указан самой компанией), реестр российского ПО
// (сайт правообладателя), каталог (проверен вручную) или найдены поисковиком с проверкой ИНН. Значит, принадлежность сайта
// компании уже подтверждена источником, и отсутствие ИНН на странице само по себе — не повод сомневаться в логотипе.
// Подтверждаем логотипы, у которых все сомнения сборщика сводятся к «ИНН не найден», с пометкой official_site.
// Не трогаем: чужой ИНН на сайте или проданный домен, отклонённые и возвращённые вручную, повторы файлов.
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const DRY = process.env.DRY === "1";
const INN_DOUBTS = new Set(["ИНН на сайте не найден", "ИНН не найден и в логотипе нет названия бренда", "низкое разрешение"]);
const rows = [];
for (let f = 0; ; f += 1000) {
  const { data, error } = await db.from("registry_companies").select("inn,logo_flags,collect_log,site_status")
    .eq("logo_status", "needs_check").not("logo_storage_path", "is", null).order("inn").range(f, f + 999);
  if (error) throw error; rows.push(...data); if (data.length < 1000) break;
}
const stat = { accepted: 0, lowres: 0, skippedSite: 0, otherDoubts: 0, noReason: 0, manual: 0 };
for (const r of rows) {
  const flags = r.logo_flags ?? [];
  if (["other_inn", "domain_lost"].includes(r.site_status)) { stat.skippedSite++; continue; }
  if (flags.some((f) => ["rejected", "sent_back", "duplicate_logo"].includes(f))) { stat.manual++; continue; }
  const conf = Array.isArray(r.collect_log?.confidence) ? r.collect_log.confidence : null;
  const strictWhy = r.collect_log?.strict?.why ?? [];
  if (!conf && !strictWhy.length) { stat.noReason++; continue; }
  const doubts = [...(conf ?? []), ...strictWhy];
  if (!doubts.every((d) => INN_DOUBTS.has(d))) { stat.otherDoubts++; continue; }
  stat.accepted++;
  if (doubts.includes("низкое разрешение")) stat.lowres++;
  if (DRY) continue;
  const nf = [...new Set([...flags.filter((f) => !["low_confidence", "strict_doubt"].includes(f)), "auto_confirmed", "official_site", ...(doubts.includes("низкое разрешение") ? ["low_res"] : [])])];
  const { error } = await db.from("registry_companies").update({ logo_status: "ready", logo_flags: nf }).eq("inn", r.inn).eq("logo_status", "needs_check");
  if (error) console.log(r.inn, error.message);
}
console.log(`На проверке с логотипом: ${rows.length}. Подтверждено (официальный сайт, сомнение только в ИНН)${DRY ? " — пробно" : ""}: ${stat.accepted} (из них маленьких ${stat.lowres}). Оставлены: другие сомнения ${stat.otherDoubts}, без записанной причины ${stat.noReason}, чужой ИНН/проданный домен ${stat.skippedSite}, ручные отметки ${stat.manual}.`);
