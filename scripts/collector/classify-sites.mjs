// Сегмент по сайту компании.
//  • Есть коды Минцифры с сайта, но они из разных сегментов → выбираем среди этих сегментов тот, о котором говорит
//    описание сайта (официальный сегмент: он всё равно из кодов компании).
//  • Кодов нет → НЕОФИЦИАЛЬНЫЙ сегмент по описанию / тексту сайта: пишется в segment_extra, официальный сегмент
//    не трогается, в «Готово» такая карточка не попадает (решение владельца 09.12.2026). Нужен, чтобы компании
//    без кодов не выпадали из сегментации, но было видно, что сегмент не официальный.
// Сегмент ставится, только если описание явно указывает на один сегмент (есть совпадения и заметный отрыв от второго).
// Ручные решения (segment_source = manual, или выбор основного кода владельцем) не трогаем.
// REDO=1 — пересчитать неофициальный сегмент и там, где он уже есть.
import { createClient } from "@supabase/supabase-js";
import { SEG } from "./codes.mjs";

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const DRY = process.env.DRY === "1";
// DEEP=1: если по заголовку и описанию сегмент не ясен — читаем текст главной страницы и страниц «О компании» / «Услуги»
const DEEP = process.env.DEEP === "1";
const REDO = process.env.REDO === "1";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
async function fetchText(url, ms = 12000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ru" }, redirect: "follow", signal: ctl.signal });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    let html = buf.toString("utf8");
    if (/charset=["']?windows-1251/i.test(html.slice(0, 3000)) || /windows-1251/i.test(r.headers.get("content-type") ?? "")) html = new TextDecoder("windows-1251").decode(buf);
    return { url: r.url, html };
  } catch { return null; } finally { clearTimeout(t); }
}
const visible = (html) => html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ");
async function siteText(website) {
  const home = await fetchText(website);
  if (!home) return null;
  let text = visible(home.html).slice(0, 6000);
  const links = [];
  for (const m of home.html.matchAll(/href\s*=\s*["']([^"'#]+)["'][^>]*>([^<]{0,60})/gi)) {
    if (/(о компании|о нас|about|услуги|services|решения|продукт|чем мы|направлени)/i.test(`${m[1]} ${m[2]}`)) {
      try { const u = new URL(m[1], home.url); if (u.host === new URL(home.url).host) links.push(u.href); } catch {}
    }
    if (links.length >= 2) break;
  }
  for (const l of [...new Set(links)]) { const p = await fetchText(l, 10000); if (p) text += " " + visible(p.html).slice(0, 5000); }
  return text;
}

const S = {
  DEV: "Разработка ПО, информационных систем и сайтов",
  SALES: "Продажа и лицензирование ПО",
  AUTO: "Автоматизация и цифровизация",
  INFRA: "Инфраструктура, облака, ЦОД, хостинг",
  SEC: "Информационная безопасность",
  DATA: "Данные и искусственный интеллект",
  WEB: "Интернет-сервисы и платформы",
  FIN: "Финтех и электронный документооборот",
  HW: "Электроника, оборудование, робототехника",
  GAMES: "Видеоигры",
  SCI: "Научные исследования",
};
// Признаки: начало слова (кириллица/латиница). Вес 2 — сильный признак, 1 — слабый.
const W = (s) => new RegExp(`(?:^|[^а-яёa-z0-9])(?:${s})`, "i");
const RULES = {
  DEV: [[W("разработк|программн(ое|ых|ого) обеспечени|заказн(ая|ой|ую) разработ|веб-разработ|мобильн(ые|ых|ое) прилож|создани[ея] сайт|software development|custom software|аутсорс(инг)? разработ|outsourc|frontend|backend"), 2], [W("приложени|сайт(ов|ы)? под ключ|development|it-компани|ит-компани|digital-агентств|веб-студи|web studio"), 1]],
  SALES: [[W("дистрибут|лицензи(и|й|рован)|реселлер|поставк[аи] (программ|по)|продаж[аи] (программ|по|лицензий)|интернет-магазин (программ|софта)"), 2], [W("партн[её]р (microsoft|1с|kaspersky|касперск)|софт"), 1]],
  AUTO: [[W("автоматизац|внедрени|цифровизац|цифров(ая|ой) трансформац|1с|1c|erp|crm|bpm|mes|асу ?тп|scada|ecm"), 2], [W("учет|учёт|бизнес-процесс|интеграци"), 1]],
  INFRA: [[W("хостинг|дата-центр|центр обработки данных|цод|облачн|облак|cloud|vps|vds|colocation|ит-аутсорсинг|it-аутсорсинг|обслуживани[ея] (компьютер|ит-инфраструктур|it-инфраструктур)|системн(ая|ое|ый) интегра|интернет-провайдер|провайдер|телеком|сет(и|ей) связи|ит-инфраструктур|it-инфраструктур"), 2], [W("сервер|сетев|администрирован|техническ(ая|ое) поддержк|связь|видеонаблюден"), 1]],
  SEC: [[W("информационн(ая|ой|ую) безопасност|кибербезопасност|защит[аыу] информац|сзи|антивирус|dlp|siem|пентест|криптограф|аттестаци[яи] объект|удостоверяющ"), 2], [W("безопасност|security|защищ[её]нн"), 1]],
  DATA: [[W("искусственн(ый|ого) интеллект|нейросет|нейронн|машинн(ое|ого) обучени|machine learning|computer vision|компьютерн(ое|ого) зрени|распознавани|big data|больши[ех] данны|анализ данных|аналитик[аи] данных|data science|llm|генеративн"), 2], [W("ai|ии|аналитик|bi|данны[ех]"), 1]],
  WEB: [[W("маркетплейс|онлайн-сервис|онлайн-платформ|агрегатор|бронировани|онлайн-школ|онлайн-образован|edtech|электронн(ое|ого) обучени|интернет-реклам|контекстн(ая|ой) реклам|таргет|seo|продвижени[ея] сайт|медиа|соцсет|социальн(ая|ой) сет|доставк[аи] еды|такси|каршеринг|стриминг|онлайн-кинотеатр"), 2], [W("сервис для|платформ[аы]|портал|онлайн|маркетинг|реклам|интернет-магазин"), 1]],
  FIN: [[W("финтех|fintech|платеж|платёж|эквайринг|электронн(ый|ого) документооборот|эдо|электронн(ая|ой|ую) подпис|отч[её]тност|онлайн[- ]касс|касс[аы] для|офд|фискальн|банковск|страхов|кредит|бухгалтер"), 2], [W("финанс|банк|касс[аы]"), 1]],
  HW: [[W("оборудовани|электроник|радиоэлектрон|приборостро|микроэлектрон|робот|датчик|сенсор|беспилот|бпла|дрон|контроллер|печатн(ые|ых) плат|производств[оа] (устройств|оборудован|электрон)|телеметри|навигационн|аппаратн"), 2], [W("устройств|производств|железо|hardware|iot|интернет вещей"), 1]],
  GAMES: [[W("игр(ы|а|ов|овой|овых|ы)?(?![а-яё])|game|gamedev|геймдев|видеоигр|игров"), 3], [W("гейм"), 1]],
  SCI: [[W("научн|ниокр|научно-исследоват|лаборатори|r&d"), 2], [W("исследовани"), 1]],
};

function score(text) {
  const t = ` ${text.toLowerCase().replace(/ё/g, "е")} `;
  const res = {};
  for (const [k, rules] of Object.entries(RULES)) {
    let sc = 0, strong = 0;
    const hits = [];
    for (const [re, w] of rules) {
      const g = new RegExp(re.source, "gi");
      const m = t.match(g);
      if (m) { sc += w * Math.min(m.length, 3); if (w >= 2) strong++; hits.push(...m.map((x) => x.trim()).slice(0, 3)); }
    }
    if (sc) res[S[k]] = { sc, strong, hits: [...new Set(hits)] };
  }
  return res;
}
// для неофициального сегмента (кодов нет) правило мягче: лидер с хотя бы одним сильным признаком, отрыв от второго ≥ 1
function pickLoose(scores) {
  const arr = Object.entries(scores).sort((a, b) => b[1].sc - a[1].sc);
  if (!arr.length) return null;
  const [top, second] = arr;
  if (top[1].strong > 0 && top[1].sc - (second?.[1].sc ?? 0) >= 1) return { segment: top[0], hits: top[1].hits, runner: second?.[0] ?? null };
  return null;
}
function pick(scores, allowed) {
  const arr = Object.entries(scores).filter(([seg]) => !allowed || allowed.includes(seg)).sort((a, b) => b[1].sc - a[1].sc);
  if (!arr.length) return null;
  const [top, second] = arr;
  const margin = top[1].sc - (second?.[1].sc ?? 0);
  // явный лидер: сильный признак и отрыв
  if (top[1].strong > 0 && top[1].sc >= 2 && margin >= 2) return { segment: top[0], hits: top[1].hits, runner: second?.[0] ?? null };
  return null;
}

const rows = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("registry_companies")
    .select("inn,brand,name,website,site_description,it_codes,segment,segment_source,classification_status,evidence,segment_extra")
    .not(DEEP ? "website" : "site_description", "is", null).order("inn").range(from, from + 999);
  if (error) throw error;
  rows.push(...data);
  if (data.length < 1000) break;
}
// с кодами из разных сегментов и ещё не классифицированные — или без кодов и без неофициального сегмента
const todo = rows.filter((r) => r.segment_source !== "manual" && (r.it_codes?.length
  ? r.classification_status === "needs"
  : REDO || !r.segment_extra));
rows.length = 0; rows.push(...todo);
console.log(`Карточек для сегментации: ${rows.length} (с кодами из разных сегментов — ${rows.filter((r) => r.it_codes?.length).length}, без кодов — ${rows.filter((r) => !r.it_codes?.length).length})`);
const stat = { byCodes: 0, byText: 0, left: 0, errors: 0 };
const bySeg = {};
const samples = [];
const queue = [...rows];
async function one(r) {
  let text = `${r.site_description ?? ""}`;
  let sc = score(text);
  if (DEEP) { const deep = await siteText(r.website); if (!deep) { stat.left++; return; } text = `${text} ${deep}`; sc = score(text); }
  const codeSegs = [...new Set((r.it_codes ?? []).filter((c) => c !== "1.01" && c !== "2.01").map((c) => SEG[c]).filter(Boolean))];
  const hasCodes = Boolean(r.it_codes?.length);
  if (hasCodes && codeSegs.length < 2) { stat.left++; return; }
  const res = hasCodes ? pick(sc, codeSegs) : (pick(sc) ?? pickLoose(sc));
  const source = hasCodes ? "codes" : "description";
  if (!res) { stat.left++; return; }
  stat[source === "codes" ? "byCodes" : "byText"]++;
  bySeg[res.segment] = (bySeg[res.segment] ?? 0) + 1;
  if (samples.length < 40) samples.push(`${r.inn} «${r.brand ?? r.name}» → ${res.segment}${hasCodes ? "" : " (неофиц.)"} [${res.hits.join(", ")}] :: ${text.slice(0, 120)}`);
  if (DRY) return;
  const { error } = hasCodes
    ? await db.from("registry_companies").update({
        segment: res.segment, segment_source: "codes", classification_status: "ready", updated_at: new Date().toISOString(),
        evidence: `Сегмент выбран среди сегментов кодов с сайта по описанию сайта (признаки: ${res.hits.join(", ")}).`,
      }).eq("inn", r.inn).eq("classification_status", "needs")
    : await db.from("registry_companies").update({
        segment_extra: res.segment, updated_at: new Date().toISOString(),
        segment_extra_note: `Неофициальный сегмент: кодов Минцифры на сайте нет, сегмент определён автоматически по ${DEEP ? "тексту сайта" : "описанию сайта"} (признаки: ${res.hits.join(", ")}).`,
      }).eq("inn", r.inn);
  if (error) { stat.errors++; console.log(r.inn, error.message); }
}
await Promise.all(Array.from({ length: DEEP ? 8 : 1 }, async () => { for (let r; (r = queue.shift()); ) await one(r); }));
console.log(samples.join("\n"));
console.log("По сегментам:", JSON.stringify(bySeg));
console.log(`Итог${DRY ? " (пробный, без записи)" : ""}: выбрано среди кодов — ${stat.byCodes}, неофициальный сегмент по описанию — ${stat.byText}, не определено — ${stat.left}, ошибок — ${stat.errors}.`);
