// Только чтение: сводка по базе реестра.
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const rows = [];
for (let f = 0; ; f += 1000) {
  const { data, error } = await db.from("registry_companies").select("website,logo_status,classification_status,logo_flags,color_scanner,segment,segment_source,segment_extra,it_codes,codes_check,updated_at,site_status,collect_log").order("inn").range(f, f + 999);
  if (error) throw error; rows.push(...data); if (data.length < 1000) break;
}
const c = (fn) => rows.filter(fn).length;
const has = (r, f) => (r.logo_flags ?? []).includes(f);
const ready = (r) => r.logo_status === "ready";
const codes = (r) => (r.it_codes ?? []).length > 0;
// строгое «Готово»: логотип + сайт подтверждён + коды Минцифры + сегмент из кодов + финальный цвет
const strict = (r) => ready(r) && r.classification_status === "ready" && r.segment_source === "codes" && codes(r) &&
  r.color_scanner === "2.1-ts" && (r.site_status === "ok" || has(r, "official_site"));
const cs = (r) => r.codes_check?.state ?? (codes(r) ? "found" : "не проверялось");
console.log(JSON.stringify({
  всего: rows.length, с_сайтом: c((r) => r.website),
  логотип_подтверждён: c(ready), из_них_вручную: c((r) => ready(r) && has(r, "human_confirmed") && !has(r, "from_catalog")), из_каталога: c((r) => ready(r) && has(r, "from_catalog")), автоматически: c((r) => ready(r) && has(r, "auto_confirmed")),
  ГОТОВО_строго: c(strict),
  готово_по_старому_правилу: c((r) => ready(r) && r.classification_status === "ready"),
  с_кодами: c(codes), с_кодами_и_логотипом: c((r) => codes(r) && ready(r)),
  без_кодов_все_способы_проверены: c((r) => !codes(r) && cs(r) === "none"),
  коды_не_проверены: c((r) => r.website && !codes(r) && cs(r) !== "none"),
  неофициальный_сегмент: c((r) => !codes(r) && r.segment_extra), сегмент_вручную_без_кодов: c((r) => r.segment_source === "manual"),
  сегмент_по_описанию_в_официальном_поле: c((r) => r.segment_source === "description"),
  на_проверке: c((r) => r.logo_status === "needs_check"), отклонено_вручную: c((r) => has(r, "rejected")), возвращено_кнопками: c((r) => has(r, "sent_back")),
  сегмент_определён: c((r) => r.classification_status === "ready"),
  финальный_цвет: c((r) => ready(r) && r.color_scanner === "2.1-ts"), подтверждённых_без_финального_цвета: c((r) => ready(r) && r.color_scanner !== "2.1-ts"),
  правки_после_29_ноября: c((r) => r.updated_at && r.updated_at > "2026-11-29T08:00:00Z"),
}, null, 1));

const withSite = rows.filter((r) => r.website);
const grp = {};
for (const r of withSite) { const k = `${r.logo_status ?? "—"} / сайт: ${r.site_status ?? "—"}`; grp[k] = (grp[k] ?? 0) + 1; }
const st = {};
for (const r of rows.filter((r) => r.website)) { const k = `${cs(r)}${r.codes_check?.how ? " / " + r.codes_check.how : ""}`; st[k] = (st[k] ?? 0) + 1; }
console.log("Проверка кодов (компании с сайтом):", JSON.stringify(st, null, 1));
const why = {};
for (const r of rows.filter((r) => r.codes_check?.state === "failed")) why[r.codes_check.reason ?? "—"] = (why[r.codes_check.reason ?? "—"] ?? 0) + 1;
console.log("Коды проверить не удалось — причины:", JSON.stringify(Object.fromEntries(Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 10)), null, 1));
console.log("С сайтом, по статусу логотипа и сайта:", JSON.stringify(Object.fromEntries(Object.entries(grp).sort((a, b) => b[1] - a[1])), null, 1));
const why2 = {};
for (const r of withSite.filter((r) => r.logo_status === "needs_check")) {
  const list = r.collect_log?.strict?.why ?? (Array.isArray(r.collect_log?.confidence) ? r.collect_log.confidence : ["нет причины"]);
  for (const w of list) why2[w] = (why2[w] ?? 0) + 1;
}
console.log("На проверке — причины:", JSON.stringify(Object.fromEntries(Object.entries(why2).sort((a, b) => b[1] - a[1]).slice(0, 12)), null, 1));
