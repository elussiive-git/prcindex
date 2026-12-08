// Признаки узнаваемости → таблица company_signals.
//  1) Tranco: место домена компании в открытом рейтинге посещаемости (top-1M, https://tranco-list.eu).
//  2) Викиданные: объект компании (по ОГРН или ИНН) и статьи в русской / английской Википедии.
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const UA = "prcindex-research/1.0 (master's thesis; https://github.com/elussiive-git/prcindex)";

const reg = [];
for (let f = 0; ; f += 1000) {
  const { data, error } = await db.from("registry_companies").select("inn,ogrn,website,site_final_url,domain,site_status").order("inn").range(f, f + 999);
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
// Площадки и хостинги: страница компании на них — не её собственный сайт, рейтинг площадки к компании не относится
const PLATFORM = new Set(["google.com", "t.me", "telegram.me", "vk.com", "vk.ru", "ok.ru", "reg.ru", "nic.ru", "tilda.ws", "tilda.cc", "wixsite.com", "wix.com", "github.io", "github.com", "hh.ru", "youtube.com", "rutube.ru", "dzen.ru", "taplink.cc", "taplink.ws", "ucoz.ru", "narod.ru", "blogspot.com", "wordpress.com", "ya.ru", "yandex.ru", "mail.ru", "list.ru", "bk.ru", "gmail.com", "facebook.com", "instagram.com", "beget.tech", "timeweb.ru", "netlify.app", "vercel.app", "webflow.io", "notion.site", "jimdo.com", "satu.kz"]);
const PARKED = /(godaddy|expireddomains|sedo|dan\.com|hugedomains|afternic|parkingcrew|bodis|domainmarket|reg\.ru\/domain)/i;
const hostOf = (u) => { try { return new URL(u.startsWith("http") ? u : `http://${u}`).host.toLowerCase().replace(/^www\./, ""); } catch { return null; } };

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
  if (["domain_lost", "other_inn"].includes(r.site_status)) continue; // домен продан или сайт чужой
  const url = r.website || r.site_final_url || r.domain; // берём адрес из источника, а не куда он перенаправил
  if (PARKED.test(hostOf(r.site_final_url ?? "") ?? "")) continue;
  const dom = registrable(url);
  if (!dom) continue;
  const host = hostOf(url);
  // страница на чужой площадке (xxx.tilda.ws, t.me/xxx, disk.yandex.ru) — рейтинг площадки не берём
  if (PLATFORM.has(dom) && host !== dom) continue;
  if (PLATFORM.has(dom) && !["yandex.ru", "mail.ru", "vk.com", "vk.ru", "reg.ru", "nic.ru", "hh.ru", "ok.ru", "dzen.ru", "rutube.ru", "timeweb.ru", "beget.tech"].includes(dom)) continue;
  const s = sig.get(r.inn);
  s.tranco_domain = dom;
  s.tranco_list_date = today;
  s.tranco_rank = rank.get(dom) ?? null;
  if (s.tranco_rank) inTranco++;
}
const domCount = new Map();
for (const s of sig.values()) if (s.tranco_domain) domCount.set(s.tranco_domain, (domCount.get(s.tranco_domain) ?? 0) + 1);
console.log("Домены, общие для нескольких компаний (группы/холдинги):", [...domCount].filter(([, n]) => n > 3).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([d, n]) => `${d}×${n}`).join(", "));
console.log(`Tranco (список ${listId ?? "latest"}): доменов в рейтинге ${rank.size}; наших компаний в рейтинге — ${inTranco} из ${reg.filter((r) => r.website).length} с сайтом.`);

// ---------- 2. Викиданные ----------
async function sparql(q) {
  for (let a = 0; a < 4; a++) {
    const r = await fetch("https://query.wikidata.org/sparql", { method: "POST", headers: { "User-Agent": UA, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" }, body: `query=${encodeURIComponent(q)}` });
    if (r.ok) return (await r.json()).results.bindings;
    console.log(`SPARQL ${r.status}, повтор…`);
    await new Promise((res) => setTimeout(res, 5000 * (a + 1)));
  }
  throw new Error("SPARQL не ответил");
}
async function findProp(q, must) {
  const u = `https://www.wikidata.org/w/api.php?action=wbsearchentities&type=property&language=en&format=json&limit=10&search=${encodeURIComponent(q)}`;
  const j = await (await fetch(u, { headers: { "User-Agent": UA } })).json();
  const hit = (j.search ?? []).find((x) => must.test(`${x.label} ${x.description ?? ""}`));
  return hit?.id ?? null;
}
let pOgrn = null, pInn = null;
try {
  const props = await sparql(`SELECT ?p ?l WHERE { ?p a wikibase:Property; rdfs:label ?l . FILTER(LANG(?l) = "en")
    FILTER(CONTAINS(LCASE(?l), "ogrn") || CONTAINS(LCASE(?l), "primary state registration") || CONTAINS(LCASE(?l), "psrn") || (CONTAINS(LCASE(?l), "taxpayer") && CONTAINS(LCASE(?l), "russia")) || CONTAINS(LCASE(?l), "russian tin") || CONTAINS(LCASE(?l), "inn")) }`);
  console.log("Кандидаты свойств:", props.map((b) => `${b.p.value.split("/").pop()} ${b.l.value}`).slice(0, 20).join(" | "));
  pOgrn = props.find((b) => /ogrn|primary state registration|psrn/i.test(b.l.value))?.p.value.split("/").pop() ?? null;
  pInn = props.find((b) => /taxpayer|russian tin|\binn\b/i.test(b.l.value) && /russia|\binn\b/i.test(b.l.value))?.p.value.split("/").pop() ?? null;
} catch (e) { console.log("Не удалось найти свойства:", e.message); }
console.log(`Свойства Викиданных: ОГРН = ${pOgrn}, ИНН = ${pInn}`);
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
// Сопоставление по официальному сайту (P856), если ОГРН/ИНН в Викиданных не указан
const byDomain = new Map();
for (const s of sig.values()) if (s.tranco_domain && (domCount.get(s.tranco_domain) ?? 0) === 1) byDomain.set(s.tranco_domain, s.inn);
const doms = [...byDomain.keys()];
let bySite = 0;
for (let i = 0; i < doms.length; i += 250) {
  const values = doms.slice(i, i + 250).flatMap((d) => [`<https://${d}/>`, `<http://${d}/>`, `<https://www.${d}/>`, `<http://www.${d}/>`, `<https://${d}>`, `<http://${d}>`, `<https://www.${d}>`, `<http://www.${d}>`]).join(" ");
  let rows = [];
  try {
    rows = await sparql(`SELECT ?item ?site ?ru ?en WHERE { VALUES ?site { ${values} } ?item wdt:P856 ?site .
      OPTIONAL { ?ru schema:about ?item; schema:isPartOf <https://ru.wikipedia.org/> }
      OPTIONAL { ?en schema:about ?item; schema:isPartOf <https://en.wikipedia.org/> } }`);
  } catch (e) { console.log("пачка сайтов пропущена:", e.message); }
  for (const b of rows) {
    const inn = byDomain.get(registrable(b.site.value));
    if (!inn) continue;
    const s = sig.get(inn);
    if (s.wikidata_id) continue;
    s.wikidata_id = b.item.value.split("/").pop(); s.wikidata_by = "site"; bySite++;
    if (b.ru) s.wiki_ru = decodeURIComponent(b.ru.value);
    if (b.en) s.wiki_en = decodeURIComponent(b.en.value);
  }
  await new Promise((res) => setTimeout(res, 800));
}
console.log(`Викиданные по официальному сайту: ещё ${bySite}.`);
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
