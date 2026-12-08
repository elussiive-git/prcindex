// Листы с миниатюрами логотипов для просмотра глазами: 100 логотипов на листе (10×10), у каждого номер и домен.
// Режимы (SET): check — все на проверке (logo_status = needs_check) с файлом;
//               auto — случайная выборка автоподтверждённых (SAMPLE штук) для контроля качества.
// Результат: листы и index.json ({ "001": ["ИНН", …] }) кладутся в закрытое хранилище Supabase (candidate-logos/_review/<набор>/),
// в журнал печатаются временные ссылки на листы (действуют 7 дней).
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const SET = process.env.SET ?? "check";
const SAMPLE = Number(process.env.SAMPLE ?? 1000);
const PER = 100;
const TYPE = { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

const rows = [];
for (let f = 0; ; f += 1000) {
  let q = db.from("registry_companies").select("inn,brand,name,domain,website,logo_storage_path,logo_flags,palette").not("logo_storage_path", "is", null);
  q = SET === "auto" ? q.eq("logo_status", "ready").contains("logo_flags", ["auto_confirmed"]) : q.eq("logo_status", "needs_check");
  const { data, error } = await q.order("inn").range(f, f + 999);
  if (error) throw error; rows.push(...data); if (data.length < 1000) break;
}
let list = rows.filter((r) => !(r.logo_flags ?? []).some((f) => ["rejected", "sent_back", "claude_reviewed"].includes(f)));
if (SET === "auto") list = list.map((r) => [Math.random(), r]).sort((a, b) => a[0] - b[0]).slice(0, SAMPLE).map((x) => x[1]);
console.log(`Набор «${SET}»: ${list.length} логотипов → ${Math.ceil(list.length / PER)} листов`);

const bgOf = (r) => {
  const f = r.logo_flags ?? [];
  if (f.includes("bg_white")) return "#fff"; if (f.includes("bg_grey")) return "#c7cad6"; if (f.includes("bg_black")) return "#1f2130";
  if (f.includes("inverted") || f.includes("inverted_auto")) return "#1f2130";
  if ((r.palette ?? []).some((c) => c.name === "белый")) return "#c7cad6";
  return "#fff";
};
const host = (r) => { try { return new URL(r.website.startsWith("http") ? r.website : `http://${r.website}`).host.replace(/^www\./, ""); } catch { return r.domain ?? ""; } };
const label = (r) => {
  const n = r.brand || r.name || "";
  const q = n.match(/["«“]([^"»”]+)["»”]/);
  return (q ? q[1] : n.replace(/^(общество с ограниченной ответственностью|акционерное общество|публичное акционерное общество|закрытое акционерное общество|ооо|ао|пао|зао)\s*/i, "")).trim();
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

mkdirSync("sheets", { recursive: true });
const index = {};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1400 } });
for (let s = 0; s * PER < list.length; s++) {
  const part = list.slice(s * PER, (s + 1) * PER);
  const id = String(s + 1).padStart(3, "0");
  index[id] = part.map((r) => r.inn);
  const cells = [];
  for (let i = 0; i < part.length; i++) {
    const r = part[i];
    let src = "";
    try {
      const { data: blob } = await db.storage.from("candidate-logos").download(r.logo_storage_path);
      const buf = Buffer.from(await blob.arrayBuffer());
      src = `data:${TYPE[r.logo_storage_path.split(".").pop().toLowerCase()] ?? blob.type};base64,${buf.toString("base64")}`;
    } catch {}
    cells.push(`<div class="c"><div class="p" style="background:${bgOf(r)}">${src ? `<img src="${src}">` : "нет файла"}</div><div class="t"><b>${i + 1}</b> ${esc(label(r).slice(0, 24))}<br><span>${esc(host(r).slice(0, 30))}</span></div></div>`);
  }
  await page.setContent(`<html><head><style>
    body{margin:0;padding:10px;font:12px/1.2 -apple-system,Arial,sans-serif;background:#eef0f5}
    .g{display:grid;grid-template-columns:repeat(10,164px);gap:6px}
    .c{background:#fff;border:1px solid #d5d8e0;border-radius:6px;overflow:hidden}
    .p{height:84px;display:flex;align-items:center;justify-content:center}
    .p img{max-width:150px;max-height:72px;object-fit:contain}
    .t{padding:3px 5px;height:32px;overflow:hidden;color:#222}.t b{color:#c0392b;font-size:13px}.t span{color:#777;font-size:11px}
    h1{font-size:15px;margin:0 0 8px}
  </style></head><body><h1>Лист ${id} · набор «${SET}»</h1><div class="g">${cells.join("")}</div></body></html>`, { waitUntil: "load" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `sheets/sheet-${id}.png`, fullPage: true });
}
await browser.close();
const indexJson = JSON.stringify({ set: SET, made: new Date().toISOString(), sheets: index });
writeFileSync("sheets/index.json", indexJson);
const base = `_review/${SET}`;
const { data: old } = await db.storage.from("candidate-logos").list(base, { limit: 1000 });
if (old?.length) await db.storage.from("candidate-logos").remove(old.map((o) => `${base}/${o.name}`));
await db.storage.from("candidate-logos").upload(`${base}/index.json`, Buffer.from(indexJson), { contentType: "application/json", upsert: true });
for (const id of Object.keys(index)) {
  const { readFileSync } = await import("node:fs");
  await db.storage.from("candidate-logos").upload(`${base}/sheet-${id}.png`, readFileSync(`sheets/sheet-${id}.png`), { contentType: "image/png", upsert: true });
  const { data: sig } = await db.storage.from("candidate-logos").createSignedUrl(`${base}/sheet-${id}.png`, 7 * 24 * 3600);
  console.log(`ЛИСТ ${id} ${sig?.signedUrl}`);
}
console.log("Готово.");
