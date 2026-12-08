// Признаки узнаваемости → таблица company_signals.
//  1) Tranco: место домена компании в открытом рейтинге посещаемости (top-1M, https://tranco-list.eu).
//  2) Викиданные: объект компании (по ОГРН или ИНН) и статьи в русской / английской Википедии.
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const UA = "prcindex-research/1.0 (master's thesis; https://github.com/elussiive-git/prcindex)";

const reg = [];
for (let f = 0; ; f += 1000) {
  const { data, error } = await db.from("registry_companies").select("inn,ogrn,website,site_final_url,domain").order("inn").range(f, f + 999);
  if (error) throw error; reg.push(...data); if (data.length < 1000) break;
}
const SLD2 = new Set(["com.ru", "net.ru", "org.ru", "msk.ru", "spb.ru", "msk.su", "spb.su", "pp.ru", "co.uk", "com.ua", "com.kz", "org.kz"]);
const registrable = (u) => {
  if (!u) return null;
  try {
    const h = new URL(u.startsWith("http") ? u : `http://${u}`).host.toLowerCase().replace(/^www\./, "");
    const p = h.split(".");
    if (p.length <= 2) return h;
    const last2 = p.slice(-2).join(".");
    return SLD2.has(last2) ? p.slice(-3).join(".") : last2;
  } catch { return null; }
};
const sig = new Map(reg.map((r) => [r.inn, { inn: r.inn }]));

// ---------- 1. Tranco ----------
execSync("curl -sL -o /tmp/tranco.zip https://tranco-list.eu/top-1m.csv.zip && unzip -o -q /tmp/tranco.zip -d /tmp/tranco");
const rank = new Map();
for (const line of (await import("node:fs")).readFileSync("/tmp/tranco/top-1m.csv", "utf8").split("\n")) {
  const [r, d] = line.trim().split(",");
  if (d && !rank.has(d)) rank.set(d.toLowerCase(), Number(r));
}
let listId = null;
try { listId = (await (await fetch("https://tranco-list.eu/api/lists/date/latest", { headers: { "User-Agent": UA } })).json())?.list_id ?? null; } catch {}
const today = new Date().toISOString().slice(0, 10);
let inTranco = 0;
for (const r of reg) {
  const dom = registrable(r.site_final_url) || registrable(r.website) || registrable(r.domain);
  if (!dom) continue;
  const s = sig.get(r.inn);
  s.tranco_domain = dom;
  s.tranco_list_date = today;
  s.tranco_rank = rank.get(dom) ?? null;
  if (s.tranco_rank) inTranco++;
}
console.log(`Tranco (список ${listId ?? "latest"}): доменов в рейтинге ${rank.size}; наших компаний в рейтинге — ${inTranco} из ${reg.filter((r) => r.website).length} с сайтом.`);

// ---------- 2. Викиданные ----------
async function findProp(q, must) {
  const u = `https://www.wikidata.org/w/api.php?action=wbsearchentities&type=property&language=en&format=json&limit=10&search=${encodeURIComponent(q)}`;
  const j = await (await fetch(u, { headers: { "User-Agent": UA } })).json();
  const hit = (j.search ?? []).find((x) => must.test(`${x.label} ${x.description ?? ""}`));
  return hit?.id ?? null;
}
const pOgrn = await findProp("OGRN", /ogrn|primary state registration/i);
const pInn = await findProp("Russian taxpayer identification number", /russia|INN/i);
console.log(`Свойства Викиданных: ОГРН = ${pOgrn}, ИНН = ${pInn}`);
async function sparql(q) {
  for (let a = 0; a < 4; a++) {
    const r = await fetch("https://query.wikidata.org/sparql", { method: "POST", headers: { "User-Agent": UA, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" }, body: `query=${encodeURIComponent(q)}` });
    if (r.ok) return (await r.json()).results.bindings;
    await new Promise((res) => setTimeout(res, 5000 * (a + 1)));
  }
  throw new Error("SPARQL не ответил");
}
const byOgrn = new Map(reg.filter((r) => r.ogrn).map((r) => [String(r.ogrn), r.inn]));
let wd = 0;
for (const [prop, keyOf, keys] of [[pOgrn, (v) => byOgrn.get(v), [...byOgrn.keys()]], [pInn, (v) => (sig.has(v) ? v : null), [...sig.keys()]]]) {
  if (!prop) continue;
  for (let i = 0; i < keys.length; i += 400) {
    const values = keys.slice(i, i + 400).map((k) => `"${k}"`).join(" ");
    const rows = await sparql(`SELECT ?item ?v ?ru ?en WHERE { VALUES ?v { ${values} } ?item wdt:${prop} ?v .
      OPTIONAL { ?ru schema:about ?item; schema:isPartOf <https://ru.wikipedia.org/> }
      OPTIONAL { ?en schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> } }`);
    for (const b of rows) {
      const inn = keyOf(b.v.value);
      if (!inn) continue;
      const s = sig.get(inn);
      if (!s.wikidata_id) wd++;
      s.wikidata_id = b.item.value.split("/").pop();
      if (b.ru) s.wiki_ru = decodeURIComponent(b.ru.value);
      if (b.en) s.wiki_en = decodeURIComponent(b.en.value);
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
}
const all = [...sig.values()];
console.log(`Викиданные: найдено компаний — ${wd}; со статьёй в ру-Википедии — ${all.filter((s) => s.wiki_ru).length}, в англ. — ${all.filter((s) => s.wiki_en).length}.`);

// ---------- запись ----------
const rows = all.map((s) => ({ inn: s.inn, tranco_rank: s.tranco_rank ?? null, tranco_domain: s.tranco_domain ?? null, tranco_list_date: s.tranco_list_date ?? null, wikidata_id: s.wikidata_id ?? null, wiki_ru: s.wiki_ru ?? null, wiki_en: s.wiki_en ?? null, updated_at: new Date().toISOString() }));
for (let i = 0; i < rows.length; i += 500) {
  const { error } = await db.from("company_signals").upsert(rows.slice(i, i + 500), { onConflict: "inn" });
  if (error) throw error;
}
console.log(`Записано строк: ${rows.length}.`);
const top = all.filter((s) => s.tranco_rank).sort((a, b) => a.tranco_rank - b.tranco_rank).slice(0, 15).map((s) => `${s.tranco_domain} #${s.tranco_rank}`);
console.log("Самые посещаемые сайты из выборки:", top.join(", "));
