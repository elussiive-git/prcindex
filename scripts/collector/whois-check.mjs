// Проверка кандидатов в сайты по WHOIS (бесплатно, без запросов к Яндексу).
// Берём компании без сайта, у которых есть collect_log.site_candidates (сайт нашёлся, но ИНН на нём не найден).
// Для доменов .ru / .su / .рф спрашиваем WHOIS (whois.tcinet.ru): если владелец домена — организация с тем же названием,
// принимаем сайт с пометкой site_source = "whois" (в collect_log), чтобы его всегда можно было отличить от «ИНН на сайте».
// Переменные: SUPABASE_URL, SUPABASE_SECRET_KEY, DRY=1 — без записи.
import net from "node:net";
import { domainToUnicode } from "node:url";
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const DRY = process.env.DRY === "1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function whois(domain) {
  return new Promise((resolve) => {
    let out = "";
    const s = net.createConnection(43, "whois.tcinet.ru", () => s.write(domain + "\r\n"));
    s.setTimeout(15000, () => { s.destroy(); resolve(out); });
    s.on("data", (d) => (out += d.toString("utf8")));
    s.on("end", () => resolve(out));
    s.on("error", () => resolve(out));
  });
}

const TR = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
const LEGAL = /\b(obshchestvo s ogranichennoy otvetstvennostyu|obshchestvo s ogranichennoj otvetstvennostju|aktsionernoe obshchestvo|publichnoe|nepublichnoe|zakrytoe|otkrytoe|ooo|oao|zao|pao|ao|llc|ltd|limited|company|inc|jsc|cjsc|ojsc)\b/g;
// «скелет» названия: латиница, без правовой формы, без гласных и повторов — чтобы Romashka / Romaschka / РОМАШКА совпали
function skeleton(name) {
  let t = (name || "").toLowerCase().replace(/[а-яё]/g, (c) => TR[c] ?? c);
  t = t.replace(/[«»"'“”„]/g, " ").replace(LEGAL, " ").replace(/[^a-z0-9]+/g, "");
  t = t.replace(/shch|sch/g, "s").replace(/kh/g, "h").replace(/ts|tz/g, "c").replace(/ch/g, "c").replace(/sh/g, "s").replace(/zh|j/g, "z").replace(/ph/g, "f").replace(/w/g, "v").replace(/x/g, "ks").replace(/q/g, "k");
  t = t.replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
  return t;
}
function sameOrg(company, org) {
  const a = skeleton(company), b = skeleton(org);
  if (a.length < 3 || b.length < 3) return false;
  if (a === b) return true;
  // частичное совпадение — только для длинных названий и если короткое покрывает не меньше 75% длинного
  const [s1, l1] = a.length < b.length ? [a, b] : [b, a];
  return s1.length >= 6 && s1.length / l1.length >= 0.75 && l1.includes(s1);
}

const rows = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("registry_companies").select("inn,name,collect_log").is("website", null).not("collect_log->site_candidates", "is", null).order("inn").range(from, from + 999);
  if (error) throw error;
  rows.push(...data);
  if (data.length < 1000) break;
}
console.log(`Компаний без сайта с кандидатами: ${rows.length}`);
const st = { checked: 0, ruDomains: 0, org: 0, privatePerson: 0, accepted: 0, mismatch: 0 };
for (const row of rows) {
  for (const c of row.collect_log.site_candidates ?? []) {
    let host;
    try { host = new URL(c.url).host.replace(/^www\./, ""); } catch { continue; }
    const parts = host.split(".");
    const zone = parts.at(-1);
    if (!["ru", "su", "xn--p1ai"].includes(zone)) continue;
    const domain = parts.slice(-2).join(".");
    st.ruDomains++;
    const w = await whois(domain);
    await sleep(1200);
    st.checked++;
    const org = w.match(/^org:\s*(.+)$/im)?.[1]?.trim();
    if (!org) { if (/Private Person/i.test(w)) st.privatePerson++; continue; }
    st.org++;
    if (!sameOrg(row.name, org)) { st.mismatch++; console.log(`нет ${row.inn} ${domainToUnicode(domain)} — владелец «${org}»`); continue; }
    st.accepted++;
    console.log(`ДА  ${row.inn} ${domainToUnicode(domain)} — владелец «${org}»`);
    if (!DRY) {
      const log = { ...row.collect_log, site_source: "whois", whois: { domain, org, at: new Date().toISOString() } };
      const { error } = await db.from("registry_companies").update({ website: `https://${host}`, domain, site_status: "ok", site_note: `Владелец домена по WHOIS: ${org}`, collect_log: log }).eq("inn", row.inn).is("website", null);
      if (error) console.log("ошибка записи " + row.inn + ": " + error.message);
    }
    break;
  }
}
console.log(`Итог WHOIS: доменов .ru/.su/.рф ${st.ruDomains}, проверено ${st.checked}, владелец-организация ${st.org}, частное лицо ${st.privatePerson}, совпало название — принято ${st.accepted}${DRY ? " (пробно, без записи)" : ""}, не совпало ${st.mismatch}.`);
