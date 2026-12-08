// Автоподтверждение «маленьких» логотипов: ИНН компании на сайте найден (site_status = ok), и единственное сомнение
// сборщика — низкое разрешение картинки. Подтверждаем с пометкой low_res (в анализе её можно отфильтровать).
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const DRY = process.env.DRY === "1";
const rows = [];
for (let f = 0; ; f += 1000) {
  const { data, error } = await db.from("registry_companies").select("inn,logo_flags,collect_log,site_status")
    .eq("logo_status", "needs_check").eq("site_status", "ok").not("logo_storage_path", "is", null).order("inn").range(f, f + 999);
  if (error) throw error; rows.push(...data); if (data.length < 1000) break;
}
let n = 0;
for (const r of rows) {
  const conf = r.collect_log?.confidence;
  const flags = r.logo_flags ?? [];
  if (!Array.isArray(conf) || conf.length !== 1 || conf[0] !== "низкое разрешение") continue;
  if (r.collect_log?.strict || flags.includes("rejected") || flags.includes("sent_back") || flags.includes("duplicate_logo")) continue;
  n++;
  if (DRY) continue;
  const nf = [...new Set([...flags.filter((f) => !["low_confidence", "strict_doubt"].includes(f)), "auto_confirmed", "low_res"])];
  const { error } = await db.from("registry_companies").update({ logo_status: "ready", logo_flags: nf }).eq("inn", r.inn).eq("logo_status", "needs_check");
  if (error) console.log(r.inn, error.message);
}
console.log(`На проверке с совпавшим ИНН: ${rows.length}. Подтверждено как «маленький логотип»${DRY ? " (пробно)" : ""}: ${n}.`);
