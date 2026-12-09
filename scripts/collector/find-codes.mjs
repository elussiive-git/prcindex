// Поиск кодов видов ИТ-деятельности (приказ Минцифры № 449) на сайте компании — всеми способами размещения.
// Логотипы не трогает. Для каждой компании записывает codes_check — что именно проверено и чем закончилось:
//   state = found  — коды найдены (how = numbers — цифрами, text — формулировками перечня);
//           none   — все способы пройдены, кодов нет (только тогда компания попадает в «без кодов»);
//           failed — проверить до конца не удалось (сайт не открылся, пустая страница и т. п.).
// Способы: главная (включая скрытые блоки и подвал) → ссылки с признаками раздела об ИТ-деятельности →
// PDF / DOC / DOCX → карта сайта (robots.txt, sitemap.xml) → типовые адреса страниц об аккредитации →
// страницы «О компании», «Реквизиты», «Документы», «Контакты».
// Коды записываются только с сайта, подтверждённого ИНН (site_status = ok) или официального (official_site).
// Ручной сегмент владельца (segment_source = manual) не меняется.
//
// Переменные: SUPABASE_URL, SUPABASE_SECRET_KEY; MODE = missing | all | failed | inns; LIMIT; INNS; SHARD, SHARDS; CONCURRENCY; DRY=1
import { appendFileSync } from "node:fs";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { SEG, findCodes, findCodesByText, suggestPrimary, unambiguousPrimary } from "./codes.mjs";

const VERSION = "codes-v2";
const env = (k, d) => process.env[k] ?? d;
const MODE = env("MODE", "missing");
const LIMIT = Number(env("LIMIT", "") || "0");
const SHARD = Number(env("SHARD", "0")), SHARDS = Number(env("SHARDS", "1"));
const CONCURRENCY = Number(env("CONCURRENCY", "4"));
const DRY = env("DRY", "") === "1";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } });
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const COLS = "inn,name,website,site_final_url,site_status,logo_flags,it_codes,codes_found_url,segment,segment_source,classification_status,primary_code,codes_check";
const BAD_SITE = ["other_inn", "domain_lost"];

// Признаки ссылок: сильные — раздел об аккредитации / видах деятельности; средние — страницы, где такие сведения часто лежат
const STRONG = /(аккредит|akkredit|akkreditat|accredit|449|ит-деятельн|it-deyat|it-activ|вид[а-я]* деятельн|vid[a-z]*-deyat|deyatelnost|минцифр|mincifr|mintsifr|mintsyfr|раскрыт|raskryt|disclosure)/i;
const INFO = /(сведени[яй]|svedeni|информаци[яи] (?:об?|для)|informaciya|informatsiya)/i;
// новости, блоги, статьи — в конец очереди и без распознавания кодов словами
const NEWS = /\/(news|novosti|blog|press|press-center|pressa|smi|media|stati|articles?|publications?|publikacii|event|sobytiya|vacanc|career|job)s?(\/|$)/i;
const MEDIUM = /(о компании|о нас|об? организац|about|company|kompani|o-nas|o_nas|реквизит|rekvizit|requisit|документ|document|doc|правов|legal|юридическ|контакт|contact|info|инфо)/i;
const FILE = /\.(pdf|docx?|rtf)(?:$|\?)/i;
const PATHS = ["/akkreditaciya", "/akkreditatsiya", "/accreditation", "/it-akkreditaciya", "/akkreditaciya-it", "/it-accreditation",
  "/svedeniya", "/svedeniya-ob-organizacii", "/raskrytie-informacii", "/disclosure", "/about", "/o-kompanii", "/company", "/rekvizity", "/documents", "/info"];

async function pageAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let data, error;
    for (let attempt = 0; attempt < 5; attempt++) {
      ({ data, error } = await build().range(from, from + 999));
      if (!error) break;
      await new Promise((r) => setTimeout(r, 10000 * (attempt + 1)));
    }
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
async function selectCompanies() {
  let rows;
  if (MODE === "inns") {
    const inns = env("INNS", "").split(/[,\s]+/).filter(Boolean);
    ({ data: rows } = await db.from("registry_companies").select(COLS).in("inn", inns));
  } else {
    rows = await pageAll(() => db.from("registry_companies").select(COLS).not("website", "is", null)
      .order("headcount", { ascending: false, nullsFirst: false }).order("inn"));
    rows = rows.filter((r) => !BAD_SITE.includes(r.site_status));
    if (MODE === "missing") rows = rows.filter((r) => !r.it_codes?.length && r.codes_check?.state !== "none" && r.codes_check?.state !== "found");
    if (MODE === "failed") rows = rows.filter((r) => r.codes_check?.state === "failed");
    // MODE === "all": все с сайтом, в том числе с уже найденными кодами (повторная строгая проверка)
  }
  rows = (rows ?? []).filter((r) => Number(BigInt(r.inn) % BigInt(SHARDS)) === SHARD);
  return LIMIT > 0 ? rows.slice(0, LIMIT) : rows;
}

// ---------- текст из файлов ----------
let pdfjs = null, mammoth = null, WordExtractor = null;
async function fileText(buf, kind) {
  if (kind === "pdf") {
    pdfjs ??= await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: new Uint8Array(buf), disableFontFace: true, useSystemFonts: false, isEvalSupported: false, verbosity: 0 });
    const doc = await task.promise;
    let text = "";
    for (let i = 1; i <= Math.min(doc.numPages, 15); i++) {
      const page = await doc.getPage(i);
      const c = await page.getTextContent();
      text += " " + c.items.map((x) => x.str).join(" ");
    }
    try { await task.destroy(); } catch { /* */ }
    return text;
  }
  if (kind === "docx") {
    mammoth ??= (await import("mammoth")).default;
    return (await mammoth.extractRawText({ buffer: buf })).value;
  }
  if (kind === "doc") {
    WordExtractor ??= (await import("word-extractor")).default;
    return (await new WordExtractor().extract(buf)).getBody();
  }
  if (kind === "rtf") return buf.toString("latin1").replace(/\\'([0-9a-f]{2})/gi, (_, h) => new TextDecoder("windows-1251").decode(Uint8Array.of(parseInt(h, 16)))).replace(/\\[a-z]+-?\d* ?|[{}]/gi, " ");
  return "";
}
const kindOf = (u, type = "") => /pdf/i.test(type) || /\.pdf(?:$|\?)/i.test(u) ? "pdf"
  : /officedocument\.wordprocessing/i.test(type) || /\.docx(?:$|\?)/i.test(u) ? "docx"
  : /msword/i.test(type) || /\.doc(?:$|\?)/i.test(u) ? "doc"
  : /rtf/i.test(type) || /\.rtf(?:$|\?)/i.test(u) ? "rtf" : "";
const htmlText = (html) => html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|&#160;/g, " ").replace(/&laquo;|&raquo;|&quot;/g, "\"").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ");
function decode(buf, type = "") {
  let s = buf.toString("utf8");
  if (/windows-1251|cp1251/i.test(type) || /charset=["']?windows-1251/i.test(s.slice(0, 3000))) s = new TextDecoder("windows-1251").decode(buf);
  return s;
}

const registrable = (host) => host.replace(/^www\./, "").split(".").slice(-2).join(".");
function detect(text, url) {
  const nums = findCodes(text);
  if (nums.length) return { codes: nums, how: "numbers" };
  let path = ""; try { path = new URL(url).pathname; } catch { /* */ }
  if (NEWS.test(path)) return null;
  const words = findCodesByText(text);
  return words.length ? { codes: words, how: "text" } : null;
}

async function checkOne(browser, row) {
  const log = { v: VERSION, at: new Date().toISOString(), steps: [], pages: [], files: [], errors: [] };
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, userAgent: UA, locale: "ru-RU", viewport: { width: 1366, height: 900 } });
  ctx.setDefaultTimeout(20000);
  const page = await ctx.newPage();
  let best = null; // { codes, how, url }
  // страница группы компаний: если на ней указаны ИНН, берём только часть текста от ИНН нашей компании до следующего ИНН;
  // если ИНН есть, но нашего среди них нет — коды принадлежат другой компании группы, не засчитываем
  const ownPart = (text) => {
    const inns = [...text.matchAll(/(?<!\d)(\d{10}|\d{12})(?!\d)/g)].filter((m) => /инн/i.test(text.slice(Math.max(0, m.index - 25), m.index)));
    if (!inns.length) return text;
    const mine = inns.findIndex((m) => m[1] === row.inn);
    if (mine < 0) return inns.some((m) => m[1] !== row.inn) ? "" : text;
    const others = inns.filter((m) => m[1] !== row.inn);
    if (!others.length) return text;
    const from = inns[mine].index, next = inns.find((m, i) => i > mine && m[1] !== row.inn);
    const prev = [...inns].reverse().find((m) => m.index < from && m[1] !== row.inn);
    return text.slice(prev ? Math.max(prev.index + 12, from - 3000) : Math.max(0, from - 3000), next ? next.index : undefined);
  };
  const consider = (text, url) => {
    const r = detect(ownPart(text), url);
    if (!r) return false;
    // цифрами — надёжнее, чем словами; при равенстве способа берём больше кодов
    if (!best || (best.how === "text" && r.how === "numbers") || (best.how === r.how && r.codes.length > best.codes.length)) best = { ...r, url };
    return best.how === "numbers";
  };
  const fetchRaw = async (url, timeout = 20000) => {
    const r = await ctx.request.get(url, { timeout, maxRedirects: 5 });
    return { ok: r.ok(), status: r.status(), url: r.url(), type: r.headers()["content-type"] || "", buf: Buffer.from(await r.body()) };
  };
  try {
    // 1. главная
    const start = row.site_final_url || row.website;
    let resp = null;
    try { resp = await page.goto(start, { waitUntil: "domcontentloaded", timeout: 35000 }); }
    catch (e) {
      log.errors.push("главная: " + String(e.message).split("\n")[0].slice(0, 120));
      if (start.startsWith("https://")) { try { resp = await page.goto(start.replace("https://", "http://"), { waitUntil: "domcontentloaded", timeout: 25000 }); } catch { /* ниже */ } }
    }
    if (!resp) return { state: "failed", reason: "сайт не открылся", log };
    if (resp.status() >= 400) return { state: "failed", reason: `сайт ответил ошибкой ${resp.status()}`, log };
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(1000);
    const home = new URL(page.url());
    const site = registrable(home.host);
    // видимый текст + скрытые блоки (аккордеоны, всплывающие окна, подвал)
    const homeText = await page.evaluate(() => {
      const c = document.body?.cloneNode(true);
      if (!c) return "";
      c.querySelectorAll("script,style,noscript,svg").forEach((n) => n.remove());
      return `${document.body.innerText} ${c.textContent}`;
    }).catch(() => "");
    const links = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => [`${a.innerText || ""} ${a.title || ""} ${a.getAttribute("aria-label") || ""}`.trim().slice(0, 100), a.href])).catch(() => []);
    log.steps.push("главная");
    log.pages.push(home.href);
    if (homeText.replace(/\s+/g, "").length < 200 && links.length < 3) return { state: "failed", reason: "главная пустая или закрыта защитой от ботов", log };
    if (/(captcha|подтвердите, что вы не робот|checking your browser|ddos-guard|access denied)/i.test(homeText.slice(0, 3000)) && homeText.length < 3000) return { state: "failed", reason: "сайт показывает проверку на робота", log };
    if (consider(homeText, home.href)) return { state: "found", log, best };

    // 2. карта сайта
    const fromSitemap = [];
    try {
      const sitemaps = new Set([`${home.origin}/sitemap.xml`]);
      const robots = await fetchRaw(`${home.origin}/robots.txt`, 10000).catch(() => null);
      if (robots?.ok) for (const m of robots.buf.toString("utf8").matchAll(/^\s*sitemap:\s*(\S+)/gim)) sitemaps.add(m[1]);
      const queue = [...sitemaps].slice(0, 4);
      let read = 0;
      while (queue.length && read < 6) {
        const sm = await fetchRaw(queue.shift(), 15000).catch(() => null);
        read++;
        if (!sm?.ok) continue;
        const xml = sm.buf.toString("utf8");
        const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
        if (/<sitemapindex/i.test(xml)) queue.push(...locs.slice(0, 5));
        else fromSitemap.push(...locs);
      }
      log.steps.push(`карта сайта (${fromSitemap.length} адресов)`);
    } catch { log.steps.push("карта сайта (нет)"); }

    // 3. кандидаты: ссылки главной + карта сайта + типовые адреса
    const cand = new Map(); // url → { score, label }
    const add = (href, label, base) => {
      let u; try { u = new URL(href, home.href); } catch { return; }
      if (!/^https?:$/.test(u.protocol) || registrable(u.host) !== site) return;
      u.hash = "";
      const key = u.href;
      if (key === home.href || key === home.origin + "/") return;
      const s = `${label} ${decodeURIComponent(u.pathname)}`;
      const score = base + (STRONG.test(s) ? 10 : 0) + (INFO.test(s) ? 4 : 0) + (MEDIUM.test(s) ? 3 : 0) + (FILE.test(u.pathname) && STRONG.test(s) ? 5 : 0) - (NEWS.test(u.pathname) ? 9 : 0);
      if (score < 3) return;
      const prev = cand.get(key);
      if (!prev || prev.score < score) cand.set(key, { score, label });
    };
    for (const [label, href] of links) add(href, label, 1); // настоящие ссылки сайта — выше типовых адресов
    for (const u of fromSitemap) add(u, "", 0);
    for (const p of PATHS) add(home.origin + p, "", 0);
    const ordered = [...cand.entries()].sort((a, b) => b[1].score - a[1].score);
    const strongPages = ordered.filter(([u, c]) => c.score >= 10 && !FILE.test(new URL(u).pathname)).slice(0, 10);
    const strongFiles = ordered.filter(([u, c]) => c.score >= 10 && FILE.test(new URL(u).pathname)).slice(0, 6);
    const mediumPages = ordered.filter(([u, c]) => c.score < 10 && !FILE.test(new URL(u).pathname)).slice(0, 6);
    log.steps.push(`ссылок-кандидатов: сильных ${strongPages.length + strongFiles.length}, прочих ${mediumPages.length}`);

    const homeSig = homeText.replace(/\s+/g, " ").slice(0, 1500);
    const browserText = async (url) => {
      const r = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
      if (!r || r.status() >= 400) { if (r && ![404, 410].includes(r.status())) failedUrls.add(url); return null; }
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
      const fin = new URL(page.url());
      if (fin.pathname === "/" || fin.pathname === "") return null; // увело на главную — такой страницы нет
      const more = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => [a.innerText || "", a.href])).catch(() => []);
      for (const [l, h] of more) if (STRONG.test(`${l} ${h}`)) (FILE.test(h) ? extraFiles : extraPages).add(h);
      return await page.evaluate(() => { const c = document.body?.cloneNode(true); if (!c) return ""; c.querySelectorAll("script,style,noscript,svg").forEach((n) => n.remove()); return `${document.body.innerText} ${c.textContent}`; }).catch(() => "");
    };
    const visitPage = async (url) => {
      try {
        // сначала быстро без браузера; если сайт отказал или страница собрана скриптами — открываем браузером
        let raw = null;
        try { raw = await fetchRaw(url, 15000); } catch { /* ниже браузером */ }
        if (raw?.ok && kindOf(raw.url, raw.type)) return await visitFileBuf(raw, url);
        if (raw && [404, 410].includes(raw.status)) return;
        let text = "";
        if (raw?.ok) {
          const finPath = new URL(raw.url).pathname;
          if (finPath === "/" || finPath === "") return;
          const html = decode(raw.buf, raw.type);
          text = htmlText(html);
          for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,600})/gi)) {
            const label = htmlText(m[2].split(/<\/a>/i)[0]).slice(0, 200);
            if (STRONG.test(`${label} ${m[1]}`)) { try { const u = new URL(m[1], raw.url).href; (FILE.test(m[1]) ? extraFiles : extraPages).add(u); } catch { /* */ } }
          }
        }
        if (!raw?.ok || text.length < 500) text = (await browserText(url)) ?? "";
        if (!text || text.replace(/\s+/g, " ").slice(0, 1500) === homeSig) return; // та же главная под другим адресом
        log.pages.push(url);
        return consider(text, url);
      } catch (e) { failedUrls.add(url); log.errors.push(`${url}: ${String(e.message).split("\n")[0].slice(0, 80)}`); }
    };
    const visitFileBuf = async (raw, url) => {
      const k = kindOf(raw.url, raw.type);
      if (!k || raw.buf.length > 25e6) return;
      try {
        const text = await fileText(raw.buf, k);
        log.files.push(url);
        return consider(text, url);
      } catch (e) { log.errors.push(`файл ${url}: ${String(e.message).slice(0, 80)}`); }
    };
    const visitFile = async (url) => {
      try {
        const raw = await fetchRaw(url, 30000);
        if (raw.ok) return await visitFileBuf(raw, url);
        if (![404, 410].includes(raw.status)) failedUrls.add(url);
        log.errors.push(`файл ${url}: ответ ${raw.status}`);
      }
      catch (e) { failedUrls.add(url); log.errors.push(`файл ${url}: ${String(e.message).split("\n")[0].slice(0, 80)}`); }
    };
    const extraFiles = new Set();
    const failedUrls = new Set();
    const extraPages = new Set();

    for (const [u] of strongPages) if (await visitPage(u)) return { state: "found", log, best };
    // второй уровень: страницы, на которые ведут разделы об аккредитации (например, отдельные юрлица группы)
    const seenPage = new Set([home.href, ...strongPages.map(([u]) => u)]);
    const second = [...extraPages].filter((u) => { try { const x = new URL(u); return registrable(x.host) === site && !seenPage.has(x.href) && !NEWS.test(x.pathname); } catch { return false; } }).slice(0, 8);
    for (const u of second) if (await visitPage(u)) return { state: "found", log, best };
    log.steps.push(`страницы об ИТ-деятельности${second.length ? ` (и вложенные: ${second.length})` : ""}`);
    for (const [u] of strongFiles) if (await visitFile(u)) return { state: "found", log, best };
    for (const u of [...extraFiles].slice(0, 6)) if (!log.files.includes(u) && await visitFile(u)) return { state: "found", log, best };
    log.steps.push("файлы PDF/DOC");
    for (const [u] of mediumPages) if (await visitPage(u)) return { state: "found", log, best };
    // ссылки об аккредитации, найденные на страницах «О компании», «Документы» и т. п.
    for (const [u] of mediumPages) seenPage.add(u);
    for (const u of second) seenPage.add(u);
    const third = [...extraPages].filter((u) => { try { const x = new URL(u); return registrable(x.host) === site && !seenPage.has(x.href) && !NEWS.test(x.pathname); } catch { return false; } }).slice(0, 6);
    for (const u of third) if (await visitPage(u)) return { state: "found", log, best };
    for (const u of [...extraFiles].slice(0, 6)) if (!log.files.includes(u) && await visitFile(u)) return { state: "found", log, best };
    log.steps.push("страницы о компании, реквизиты, документы, контакты");
    if (best) return { state: "found", log, best };
    // страница об аккредитации есть, но не открылась — «кодов нет» сказать нельзя
    const strongFailed = [...strongPages.map(([u]) => u), ...strongFiles.map(([u]) => u)].filter((u) => failedUrls.has(u) && !log.pages.includes(u));
    if (strongFailed.length && !strongPages.some(([u]) => log.pages.includes(u))) return { state: "failed", reason: "страница об ИТ-деятельности не открылась", log };
    return { state: "none", log };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function save(row, res) {
  const trusted = row.site_status === "ok" || (row.logo_flags ?? []).includes("official_site");
  const check = {
    v: VERSION, at: res.log.at, state: res.state, reason: res.reason ?? null,
    steps: res.log.steps, pages: res.log.pages.slice(0, 20), files: res.log.files.slice(0, 10), errors: res.log.errors.slice(0, 10),
  };
  const patch = { updated_at: new Date().toISOString() };
  if (res.state === "found") {
    check.how = res.best.how; check.url = res.best.url; check.codes = res.best.codes;
    if (!trusted) { check.state = "untrusted"; check.reason = "коды найдены, но сайт не подтверждён ИНН"; }
  }
  // уже найденные раньше коды не теряем: если сейчас не нашли — оставляем прежние и помечаем
  if (check.state !== "found" && row.it_codes?.length) { check.prev_codes = row.it_codes; check.state = "found"; check.how = "earlier"; check.url = row.codes_found_url; }
  patch.codes_check = check;
  if (check.state === "found" && res.state === "found" && trusted) {
    const codes = [...new Set([...(row.it_codes ?? []), ...res.best.codes])].sort((a, b) => parseFloat(a) - parseFloat(b));
    Object.assign(patch, { it_codes: codes, codes_found_url: res.best.url });
    if (row.segment_source !== "manual") {
      const sure = unambiguousPrimary(codes);
      // основной код, уже подтверждённый владельцем и входящий в коды, сохраняем
      const keep = row.classification_status === "ready" && row.segment_source === "codes" && row.primary_code && codes.includes(row.primary_code);
      const primary = keep ? row.primary_code : sure ?? suggestPrimary(codes);
      Object.assign(patch, {
        primary_code: primary, primary_code_auto: !keep && !sure,
        segment: primary ? SEG[primary] : "Не определено", segment_source: "codes",
        classification_status: keep || sure ? "ready" : "needs",
        evidence: `Коды видов ИТ-деятельности по приказу Минцифры № 449 найдены на сайте компании (${res.best.how === "numbers" ? "указаны цифрами" : "указаны словами, код определён по формулировке перечня"}).` +
          (keep || sure ? "" : " Основной код предложен автоматически — подтвердить."),
        evidence_url: res.best.url,
      });
    }
  }
  if (DRY) return check;
  const { error } = await db.from("registry_companies").update(patch).eq("inn", row.inn);
  if (error) throw error;
  return check;
}

const list = await selectCompanies();
console.log(`Режим ${MODE}${DRY ? " (пробный, без записи)" : ""}, задание ${SHARD + 1}/${SHARDS}: компаний ${list.length}`);
const browser = await chromium.launch({ args: ["--ignore-certificate-errors"], executablePath: process.env.CHROME_PATH || undefined });
const stat = {}, how = {};
let done = 0;
const queue = [...list];
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  for (let row; (row = queue.shift()); ) {
    let res;
    try {
      res = await Promise.race([checkOne(browser, row), new Promise((_, rej) => setTimeout(() => rej(new Error("таймаут 240 с")), 240000))]);
    } catch (e) {
      res = { state: "failed", reason: String(e.message).slice(0, 120), log: { v: VERSION, at: new Date().toISOString(), steps: [], pages: [], files: [], errors: [] } };
    }
    try {
      const c = await save(row, res);
      stat[c.state] = (stat[c.state] ?? 0) + 1;
      if (c.how) how[c.how] = (how[c.how] ?? 0) + 1;
      console.log(`${++done}/${list.length} ${row.inn} ${c.state}${c.how ? ` (${c.how})` : ""}${c.codes ? " " + c.codes.join(",") : ""}${c.reason ? " — " + c.reason : ""} | ${row.site_final_url || row.website}`);
      if (env("VERBOSE", "") === "1") console.log(`   шаги: ${c.steps.join("; ")}\n   страницы: ${c.pages.join(" ")}\n   файлы: ${c.files.join(" ")}\n   ошибки: ${(c.errors ?? []).join(" ; ")}${c.url ? `\n   найдено: ${c.url}` : ""}`);
    } catch (e) { done++; console.log(`${row.inn} ошибка записи: ${e.message}`); }
  }
}));
await browser.close();
const summary = `Проверено ${done}. Найдены коды: ${stat.found ?? 0} (цифрами ${how.numbers ?? 0}, словами ${how.text ?? 0}, оставлены прежние ${how.earlier ?? 0}); ` +
  `кодов нет после всех способов: ${stat.none ?? 0}; коды на неподтверждённом сайте: ${stat.untrusted ?? 0}; проверить не удалось: ${stat.failed ?? 0}.`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Задание ${SHARD + 1}/${SHARDS}\n${summary}\n`);
process.exit(0);
