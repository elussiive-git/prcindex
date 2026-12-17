// Поиск сайтов через официальный Yandex Search API (v2): запрос «ИНН <номер>» для компаний без сайта.
// Собираем адреса из выдачи (кроме справочников), сохраняем файл в закрытое хранилище candidate-logos/_yandex/<имя>.json.
// Дальше find-sites.mjs (YANDEX_FILE=<имя>) проверяет каждый адрес: сайт принимается, только если на нём есть ИНН компании.
// Бесплатно: 1000 запросов в месяц, только ночью по Москве (00:00–07:59). LIMIT по умолчанию 950 — с запасом.
// Переменные: SUPABASE_URL, SUPABASE_SECRET_KEY, YANDEX_SEARCH_KEY, YANDEX_FOLDER_ID, LIMIT, ORDER (headcount | inn), NAME
import { createClient } from "@supabase/supabase-js";

const env = (k, d) => process.env[k] ?? d;
const LIMIT = Number(env("LIMIT", "950"));
const ORDER = env("ORDER", "headcount");
const QUERY = env("QUERY", "inn"); // inn | name
const MARK = QUERY === "name" ? "yandex_api_name" : "yandex_api";
// название без правовой формы и кавычек: ООО "РОМАШКА СОФТ" → РОМАШКА СОФТ
const cleanName = (n) => (n || "").replace(/^(общество с ограниченной ответственностью|акционерное общество|публичное акционерное общество|непубличное акционерное общество|закрытое акционерное общество|автономная некоммерческая организация|ооо|ао|пао|зао|нао|ано)\s+/i, "").replace(/[«»"“”„]/g, "").replace(/\s+/g, " ").trim();
const NAME = env("NAME", `api-${new Date().toISOString().slice(0, 10)}`);
const KEY = env("YANDEX_SEARCH_KEY"), FOLDER = env("YANDEX_FOLDER_ID");
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// справочники и площадки — не сайты компаний
const SKIP = /(yandex|ya\.ru|rusprofile|list-org|checko|zachestnyibiznes|sbis|saby|kontur|focus|audit-it|e-ecolog|vbankcenter|spark-interfax|ofdata|egrul|nalog|gosuslugi|tadviser|hh\.ru|superjob|habr|vk\.com|t\.me|youtube|wiki|2gis|google|bing|avito|zoon|yell|orgpage|spravker|cataloxy|rbc\.ru|github|linkedin|facebook|instagram|ok\.ru|dzen|pikabu|reestr|digital\.gov|torgi|zakupki|b2b-center|tender|bankrot|fedresurs|arbitr|sudact|tochka|sravni|b2b\.house|klerk|credinform|vbr\.ru|companium|1prime|datanewton|banki\.ru|skrin|reputation\.ru|licexpert|otc\.ru|prima-inform|star-pro|bik-info|innproverka|statinfo|vsekompanii|kartoteka|synapsenet|prozrachno|moe-delo|tinkoff|tbank|sberbank|alfabank|vtb|rosstat|clearspending|testfirm|kompass|rejting|contact-vc|ogrn|egrul|rekvizit|kompanii|spravk|firmy|orgs|companies|sbis|checkperson|nalogia|msp\.ru|vypiska|xfirm|bazanpa|rusprofile|ogrn\.site|kartoteka|zachestny|spark-interfax)/i;

const RAW = {};
async function search(inn, name) {
  const body = {
    query: { searchType: "SEARCH_TYPE_RU", queryText: QUERY === "name" ? `${cleanName(name)} официальный сайт` : `ИНН ${inn}`, familyMode: "FAMILY_MODE_NONE", fixTypoMode: "FIX_TYPO_MODE_OFF" },
    groupSpec: { groupMode: "GROUP_MODE_FLAT", groupsOnPage: "100", docsInGroup: "1" },
    region: "225", l10N: "LOCALIZATION_RU", folderId: FOLDER, responseFormat: "FORMAT_XML",
  };
  for (let a = 0; a < 3; a++) {
    const r = await fetch("https://searchapi.api.cloud.yandex.net/v2/web/search", {
      method: "POST", headers: { Authorization: `Api-Key ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (r.status === 429 || r.status >= 500) { await sleep(3000 * (a + 1)); continue; }
    const j = await r.json();
    if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    const xml = Buffer.from(j.rawData ?? "", "base64").toString("utf8");
    const strip = (t) => (t ?? "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    // все результаты выдачи — сохраняем целиком (адрес, заголовок, фрагмент, дата): пригодятся для блоков «цифрового PR-капитала»
    const docs = [];
    for (const d of xml.matchAll(/<doc\b[\s\S]*?<\/doc>/g)) {
      const x = d[0];
      const url = x.match(/<url>([^<]+)<\/url>/)?.[1];
      if (!url) continue;
      docs.push({ url, title: strip(x.match(/<title>([\s\S]*?)<\/title>/)?.[1]).slice(0, 200),
        passage: strip(x.match(/<passage>([\s\S]*?)<\/passage>/)?.[1]).slice(0, 300),
        modtime: x.match(/<modtime>([^<]+)<\/modtime>/)?.[1] ?? null });
    }
    const found = Number(xml.match(/<found priority="all">(\d+)<\/found>/)?.[1] ?? xml.match(/<found[^>]*>(\d+)<\/found>/)?.[1] ?? 0);
    const hosts = [];
    for (const d of docs) {
      try { const h = new URL(d.url).host.replace(/^www\./, ""); if (!SKIP.test(h) && !hosts.includes(h)) hosts.push(h); } catch {}
    }
    RAW[inn] = { query: QUERY === "name" ? `${cleanName(name)} официальный сайт` : `ИНН ${inn}`, found, docs };
    return hosts.slice(0, 6);
  }
  throw new Error("нет ответа после 3 попыток");
}

const rows = [];
for (let from = 0; rows.length < LIMIT; from += 1000) {
  const { data, error } = await db.from("registry_companies").select("inn,name,collect_log").is("website", null)
    .order(ORDER === "headcount" ? "headcount" : "inn", { ascending: ORDER !== "headcount", nullsFirst: false }).order("inn").range(from, from + 999);
  if (error) throw error;
  // уже искали через API — пропускаем
  // inn: ещё не искали через API; name: по ИНН уже искали и не нашли, по названию ещё не искали
  rows.push(...data.filter((r) => QUERY === "name" ? (r.collect_log?.yandex_api && !r.collect_log?.yandex_api_name && cleanName(r.name).length >= 3) : !r.collect_log?.yandex_api));
  if (data.length < 1000) break;
}
// ЖЁСТКИЙ ПОТОЛОК: всего не больше CAP запросов за всё время (грант 4 000 ₽, ночью 360 ₽ за 1000 → 5 000 ≈ 1 800 ₽, остальное — резерв).
// Счётчик хранится в candidate-logos/_yandex/_usage.json; при достижении потолка скрипт ничего не запрашивает.
const CAP = 5000; // решение владельца 17.12: оставить резерв гранта ~2 200 ₽
let used = 0;
{ const { data } = await db.storage.from("candidate-logos").download("_yandex/_usage.json"); if (data) used = JSON.parse(await data.text()).total ?? 0; }
const allowed = Math.max(0, CAP - used);
console.log(`Израсходовано запросов всего: ${used} из ${CAP}; можно ещё: ${allowed}`);
const list = rows.slice(0, Math.min(LIMIT, allowed));
if (!list.length) { console.log("Потолок достигнут — запросов не делаем."); process.exit(0); }
let spent = 0;
const saveUsage = async () => db.storage.from("candidate-logos").upload("_yandex/_usage.json", JSON.stringify({ total: used + spent, at: new Date().toISOString() }), { upsert: true, contentType: "application/json" });
console.log(`Запрос: ${QUERY === "name" ? "по названию" : "по ИНН"}. Запросов к Search API: ${list.length}`);
const out = {}; let ok = 0, withHosts = 0, errors = 0, lastErr = "";
for (const r of list) {
  spent++;
  try { const h = await search(r.inn, r.name); out[r.inn] = h; ok++; if (h.length) withHosts++; }
  catch (e) { errors++; lastErr = String(e.message ?? e); if (errors >= 5 && ok === 0) break; }
  await sleep(250);
}
await saveUsage();
// полная выдача — в закрытое хранилище (в журнал не выводим)
{ const { gzipSync } = await import("node:zlib");
  const { error: e2 } = await db.storage.from("candidate-logos").upload(`_yandex/raw/${NAME}.json.gz`, gzipSync(JSON.stringify(RAW)), { upsert: true, contentType: "application/gzip" });
  if (e2) console.log("полная выдача не сохранилась: " + e2.message); else console.log(`Полная выдача сохранена: _yandex/raw/${NAME}.json.gz (${Object.keys(RAW).length} запросов)`); }
const { error } = await db.storage.from("candidate-logos").upload(`_yandex/${NAME}.json`, JSON.stringify(out), { upsert: true, contentType: "application/json" });
if (error) throw error;
// отметка «искали через API», чтобы не тратить запросы повторно
for (const inn of Object.keys(out)) {
  const row = list.find((x) => x.inn === inn);
  await db.from("registry_companies").update({ collect_log: { ...(row.collect_log ?? {}), [MARK]: { at: new Date().toISOString(), file: NAME, hosts: out[inn].length } } }).eq("inn", inn);
}
console.log(`Итог: ответов ${ok}, с адресами-кандидатами ${withHosts}, ошибок ${errors}${lastErr ? ` (последняя: ${lastErr.slice(0, 200)})` : ""}. Файл: _yandex/${NAME}.json`);
if (!ok) process.exit(1);
