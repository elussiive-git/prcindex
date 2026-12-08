// Только чтение: сводка по базе реестра.
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const rows = [];
for (let f = 0; ; f += 1000) {
  const { data, error } = await db.from("registry_companies").select("website,logo_status,classification_status,logo_flags,color_scanner,segment,updated_at,site_status,collect_log").order("inn").range(f, f + 999);
  if (error) throw error; rows.push(...data); if (data.length < 1000) break;
}
const c = (fn) => rows.filter(fn).length;
const has = (r, f) => (r.logo_flags ?? []).includes(f);
const ready = (r) => r.logo_status === "ready";
console.log(JSON.stringify({
  всего: rows.length, с_сайтом: c((r) => r.website),
  логотип_подтверждён: c(ready), из_них_вручную: c((r) => ready(r) && has(r, "human_confirmed") && !has(r, "from_catalog")), из_каталога: c((r) => ready(r) && has(r, "from_catalog")), автоматически: c((r) => ready(r) && has(r, "auto_confirmed")),
  готово_логотип_и_сегмент: c((r) => ready(r) && r.classification_status === "ready"),
  на_проверке: c((r) => r.logo_status === "needs_check"), отклонено_вручную: c((r) => has(r, "rejected")), возвращено_кнопками: c((r) => has(r, "sent_back")),
  сегмент_определён: c((r) => r.classification_status === "ready"),
  финальный_цвет: c((r) => ready(r) && r.color_scanner === "2.1-ts"), подтверждённых_без_финального_цвета: c((r) => ready(r) && r.color_scanner !== "2.1-ts"),
  правки_после_29_ноября: c((r) => r.updated_at && r.updated_at > "2026-11-29T08:00:00Z"),
}, null, 1));

const withSite = rows.filter((r) => r.website);
const grp = {};
for (const r of withSite) { const k = `${r.logo_status ?? "—"} / сайт: ${r.site_status ?? "—"}`; grp[k] = (grp[k] ?? 0) + 1; }
console.log("С сайтом, по статусу логотипа и сайта:", JSON.stringify(Object.fromEntries(Object.entries(grp).sort((a, b) => b[1] - a[1])), null, 1));
const why = {};
for (const r of withSite.filter((r) => r.logo_status === "needs_check")) {
  const list = r.collect_log?.strict?.why ?? (Array.isArray(r.collect_log?.confidence) ? r.collect_log.confidence : ["нет причины"]);
  for (const w of list) why[w] = (why[w] ?? 0) + 1;
}
console.log("На проверке — причины:", JSON.stringify(Object.fromEntries(Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 12)), null, 1));
