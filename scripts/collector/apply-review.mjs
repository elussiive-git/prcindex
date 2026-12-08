// Записывает в базу решения по листам с миниатюрами (просмотр глазами).
// Файл data/review/<имя>.json: { "set": "check"|"auto", "made": "<время сборки листов из index.json>", "sheets": { "001": { "bad": [3, 17], "unsure": [42] }, … } }
// Номера — ячейки листа (1–100). Всё, что не в bad/unsure, считается верным логотипом.
//   верный  → logo_status = ready, пометка claude_reviewed (снимаются low_confidence / strict_doubt);
//   bad     → logo_status = needs_search, пометки rejected + claude_reviewed (логотип не тот / не логотип);
//   unsure  → без изменений, пометка claude_unsure (оставить человеку).
// Индекс листов (какой ИНН в какой ячейке) берётся из хранилища: candidate-logos/_review/<набор>/index.json
import { readFileSync, readdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const ONLY = process.env.REVIEW ?? "";
const dir = new URL("./data/review/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".json") && (!ONLY || f.startsWith(ONLY)));
for (const f of files) {
  const dec = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  const { data: blob, error: ie } = await db.storage.from("candidate-logos").download(`_review/${dec.set}/index.json`);
  if (ie) throw ie;
  const idxFile = JSON.parse(await blob.text());
  if (dec.made && idxFile.made !== dec.made) throw new Error(`${f}: листы пересобраны после просмотра (${idxFile.made} ≠ ${dec.made}) — номера ячеек могли сдвинуться`);
  const idx = idxFile.sheets;
  const stat = { ok: 0, bad: 0, unsure: 0, skipped: 0 };
  for (const [sheet, d] of Object.entries(dec.sheets)) {
    const inns = idx[sheet] ?? [];
    for (let i = 0; i < inns.length; i++) {
      const cell = i + 1, inn = inns[i];
      const verdict = d.bad?.includes(cell) ? "bad" : d.unsure?.includes(cell) ? "unsure" : "ok";
      const { data: row } = await db.from("registry_companies").select("logo_status,logo_flags").eq("inn", inn).single();
      if (!row) { stat.skipped++; continue; }
      const flags = row.logo_flags ?? [];
      if (flags.includes("human_confirmed") || flags.includes("rejected") || flags.includes("sent_back")) { stat.skipped++; continue; } // ручное решение важнее
      let patch;
      if (verdict === "ok") patch = { logo_status: "ready", logo_flags: [...new Set([...flags.filter((x) => !["low_confidence", "strict_doubt"].includes(x)), "claude_reviewed"])] };
      else if (verdict === "bad") patch = { logo_status: "needs_search", logo_flags: [...new Set([...flags.filter((x) => !["auto_confirmed", "low_confidence", "strict_doubt"].includes(x)), "rejected", "claude_reviewed"])] };
      else patch = { logo_flags: [...new Set([...flags, "claude_unsure"])] };
      const { error } = await db.from("registry_companies").update({ ...patch, updated_at: new Date().toISOString() }).eq("inn", inn);
      if (error) { console.log(inn, error.message); stat.skipped++; } else stat[verdict]++;
    }
  }
  console.log(`${f}: верных ${stat.ok}, не тот ${stat.bad}, оставлено человеку ${stat.unsure}, пропущено ${stat.skipped}.`);
}
