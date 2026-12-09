import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  ImageOff,
  Plus,
  Search,
  Tags,
  Trash2,
  X,
} from "lucide-react";
import { supabase } from "./auth";
import { IT_CODES, SEGMENTS, codeInfo, primarySegment } from "./it-codes";
import { scanUrl, SCANNER_VERSION, type ScanResult } from "./color-scan";
import "./registry-pilot.css";

// Кандидаты нового корпуса: все действующие компании реестра Минцифры (таблица registry_companies).
// Данные больше не встраиваются в сборку — грузятся из Supabase постранично и только после входа.

type PaletteColor = { name: string; hex: string; share?: number };
type LogoStatus = "needs_search" | "needs_check" | "ready";
type Candidate = {
  name: string;
  brand: string;
  inn: string;
  ogrn: string;
  registry: string;
  decision: string;
  decisionNumber: string;
  headcount: number | null;
  website: string;
  segment: string;
  tags: string[];
  confidence: string;
  evidence: string;
  evidenceUrl: string;
  palette: PaletteColor[];
  paletteType: "Одноцветный" | "Двухцветный" | "Многоцветный";
  logoDomain: string;
  logoStatus: LogoStatus;
  classificationStatus: "needs" | "ready";
  customLogo?: string;
  itCodes: string[];
  segmentSource: "codes" | "description" | "manual" | null;
  codesUrl: string;
  codesState: "found" | "none" | "untrusted" | "failed" | "";
  codesHow: string;
  codesReason: string;
  codesSteps: string[];
  segmentExtra: string;
  segmentExtraNote: string;
  finalColor: boolean;
  segmentLegacy: string;
  primaryCode: string;
  logoFlags: string[];
  siteStatus: string;
  siteNote: string;
  storagePath: string;
  colorScanned: boolean;
  displayLogo?: string;
  primaryAuto: boolean;
  siteDescription: string;
};
type DbRow = {
  inn: string;
  ogrn: string | null;
  registry_number: string | null;
  name: string;
  decision_date: string | null;
  decision_number: string | null;
  headcount: number | null;
  website: string | null;
  domain: string | null;
  brand: string | null;
  segment: string;
  tags: string[] | null;
  confidence: string;
  evidence: string | null;
  evidence_url: string | null;
  palette: PaletteColor[] | null;
  palette_type: Candidate["paletteType"] | null;
  logo_url: string | null;
  logo_status: LogoStatus;
  classification_status: "needs" | "ready";
  it_codes: string[] | null;
  segment_source: "codes" | "description" | "manual" | null;
  codes_check: { state?: Candidate["codesState"]; how?: string; reason?: string | null; steps?: string[] } | null;
  segment_extra: string | null;
  segment_extra_note: string | null;
  color_scanner: string | null;
  codes_found_url: string | null;
  segment_legacy: string | null;
  primary_code: string | null;
  logo_flags: string[] | null;
  site_status: string | null;
  site_note: string | null;
  logo_storage_path: string | null;
  color_scanned_at: string | null;
  primary_code_auto: boolean | null;
  site_description: string | null;
  created_at: string;
};
const columns =
  "inn,ogrn,registry_number,name,decision_date,decision_number,headcount,website,domain,brand,segment,tags,confidence,evidence,evidence_url,palette,palette_type,logo_url,logo_status,classification_status,it_codes,segment_source,codes_found_url,segment_legacy,primary_code,logo_flags,site_status,site_note,logo_storage_path,color_scanned_at,primary_code_auto,site_description,created_at,codes_check,segment_extra,segment_extra_note,color_scanner";

const tidyName = (name: string) =>
  name
    .replace(/^ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ\s*/i, "")
    .replace(/^Общество с ограниченной ответственностью\s*/i, "")
    .replace(/^АКЦИОНЕРНОЕ ОБЩЕСТВО\s*/i, "АО ")
    .replace(/^ПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО\s*/i, "ПАО ")
    .replace(/[«»"]/g, "")
    .trim();
const placeholder = "/candidate-logos/placeholder.svg";
const toCandidate = (x: DbRow): Candidate => ({
  name: x.name,
  brand: x.brand || tidyName(x.name),
  inn: x.inn,
  ogrn: x.ogrn || "",
  registry: x.registry_number || "",
  decision: x.decision_date
    ? new Date(x.decision_date + "T00:00:00").toLocaleDateString("ru-RU")
    : "",
  decisionNumber: x.decision_number || "",
  headcount: x.headcount,
  website: x.website || "",
  segment: x.segment || "Не определено",
  tags: x.tags || [],
  confidence: x.confidence || "Низкая",
  evidence:
    x.evidence ||
    "Карточка добавлена из реестра Минцифры. Требуется исследование официального сайта.",
  evidenceUrl: x.evidence_url || x.website || "",
  // Цвет определяет только сканер (или ручная правка). Без данных — пусто, без заглушки.
  palette: x.palette?.length ? x.palette : [],
  paletteType: x.palette_type || "Одноцветный",
  logoDomain: x.domain || "",
  logoStatus: x.logo_status,
  classificationStatus: x.classification_status,
  customLogo: x.logo_url || undefined,
  itCodes: x.it_codes || [],
  segmentSource: x.segment_source,
  codesUrl: x.codes_found_url || "",
  codesState: x.codes_check?.state || "",
  codesHow: x.codes_check?.how || "",
  codesReason: x.codes_check?.reason || "",
  codesSteps: x.codes_check?.steps || [],
  segmentExtra: x.segment_extra || "",
  segmentExtraNote: x.segment_extra_note || "",
  finalColor: x.color_scanner === "2.1-ts",
  segmentLegacy: x.segment_legacy || "",
  primaryCode: x.primary_code || "",
  logoFlags: x.logo_flags || [],
  siteStatus: x.site_status || "",
  siteNote: x.site_note || "",
  storagePath: x.logo_storage_path || "",
  colorScanned: Boolean(x.color_scanned_at),
  primaryAuto: Boolean(x.primary_code_auto),
  siteDescription: x.site_description || "",
});
const toDb = (x: Candidate) => ({
  brand: x.brand,
  segment: x.segment,
  tags: x.tags,
  palette: x.palette.length ? x.palette : null,
  palette_type: x.palette.length ? x.paletteType : null,
  logo_url: x.customLogo || null,
  logo_status: x.logoStatus,
  classification_status: x.classificationStatus,
  it_codes: x.itCodes,
  segment_source: x.segmentSource,
  codes_found_url: x.codesUrl || null,
  primary_code: x.primaryCode || null,
  primary_code_auto: x.primaryAuto,
  logo_flags: x.logoFlags,
  updated_at: new Date().toISOString(),
});
const logo = (x: Candidate) => x.displayLogo || x.customLogo || placeholder;
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Копирует логотип в хранилище (функция fetch-logo), прогоняет сканер цвета v2.1 и сохраняет результат. */
async function storeAndScan(item: Candidate): Promise<{ palette: PaletteColor[]; paletteType: Candidate["paletteType"]; storagePath: string; scan: ScanResult }> {
  if (!supabase) throw new Error("Облачное сохранение недоступно");
  if (!item.customLogo) throw new Error("У карточки нет логотипа");
  let path = item.storagePath;
  if (!path) {
    // логотипы из прежнего поиска лежат в public/ этого сайта — даём функции полный адрес
    const source = item.customLogo.startsWith("/") ? window.location.origin + item.customLogo : item.customLogo;
    const { data, error } = await supabase.functions.invoke("fetch-logo", { body: { inn: item.inn, source } });
    if (error) throw new Error((data as { error?: string })?.error || error.message);
    if ((data as { error?: string }).error) throw new Error((data as { error: string }).error);
    path = (data as { path: string }).path;
  }
  const { data: signed, error: se } = await supabase.storage.from("candidate-logos").createSignedUrl(path, 600);
  if (se) throw se;
  const scan = await scanUrl(signed.signedUrl);
  if (scan.error) throw new Error("Сканер: " + scan.error);
  const palette = (scan.colors ?? []).map((c) => ({ name: c.family, hex: c.hex.toUpperCase(), share: c.share }));
  const paletteType = capitalize(scan.palette_type ?? "одноцветный") as Candidate["paletteType"];
  const { error } = await supabase
    .from("registry_companies")
    .update({ palette, palette_type: paletteType, color_scan: scan, color_scanned_at: new Date().toISOString(), color_scanner: SCANNER_VERSION, updated_at: new Date().toISOString() })
    .eq("inn", item.inn);
  if (error) throw error;
  return { palette, paletteType, storagePath: path, scan };
}

/** Пометки по результату сканера: белый на прозрачном, низкое разрешение, ничья долей. */
function autoFlags(scan: ScanResult, current: string[]): string[] {
  const flags = new Set(current.filter((f) => !["inverted_auto", "low_res", "tie"].includes(f)));
  const white = scan.family_share?.["белый"] ?? 0;
  if (scan.background === "прозрачный" && white >= 0.6 && !flags.has("inverted")) flags.add("inverted_auto");
  if (scan.flags.includes("низкое разрешение")) flags.add("low_res");
  const c = scan.colors ?? [];
  if (c.length >= 2 && c[0].share >= 0.2 && Math.abs(c[0].share - c[1].share) < 0.005 && c[0].family !== c[1].family) flags.add("tie");
  return [...flags];
}
/** Предварительный прогон сканера по копии логотипа в хранилище — ради пометок для проверки. */
async function prescan(inn: string): Promise<void> {
  if (!supabase) return;
  const { data: row } = await supabase.from("registry_companies").select("logo_storage_path,logo_flags").eq("inn", inn).maybeSingle();
  const r = row as { logo_storage_path: string | null; logo_flags: string[] | null } | null;
  if (!r?.logo_storage_path) return;
  const { data: signed } = await supabase.storage.from("candidate-logos").createSignedUrl(r.logo_storage_path, 600);
  if (!signed) return;
  const scan = await scanUrl(signed.signedUrl);
  if (scan.error) {
    await supabase.from("registry_companies").update({ logo_flags: [...(r.logo_flags ?? []), "no_mark"] }).eq("inn", inn);
    return;
  }
  await supabase.from("registry_companies").update({
    palette: (scan.colors ?? []).map((c) => ({ name: c.family, hex: c.hex.toUpperCase(), share: c.share })),
    palette_type: capitalize(scan.palette_type ?? "одноцветный"),
    color_scan: scan, color_scanned_at: new Date().toISOString(), color_scanner: SCANNER_VERSION + "-prelim",
    logo_flags: autoFlags(scan, r.logo_flags ?? []),
  }).eq("inn", inn);
}
export const FLAG_LABEL: Record<string, string> = {
  parent_brand: "с материнским брендом",
  low_res: "низкое разрешение", sent_back: "возвращено на проверку", no_mark: "знак не найден", site_icon: "иконка сайта", rejected: "отклонён",
  auto_confirmed: "подтверждён автоматически", human_confirmed: "подтверждён вручную", low_confidence: "сборщик не уверен", duplicate_logo: "такой же логотип у другой компании", rendered: "снимок со страницы",
};

const siteStatusLabel: Record<string, string> = {
  ok: "открылся, ИНН совпадает",
  other_inn: "на сайте другой ИНН",
  no_inn: "ИНН на сайте не найден",
  unreachable: "не открывается",
  cert_error: "российский сертификат — нужен ручной просмотр",
  needs_browser: "сайт собирается в браузере — нужен проход через Chrome",
  domain_lost: "домен занят посторонним сайтом",
};
/** Фон плитки логотипа: ручной выбор (bg_white / bg_grey / bg_black) важнее автоматического. */
type Bg = "white" | "grey" | "black";
const BG_FLAGS = ["bg_white", "bg_grey", "bg_black"];
function bgOf(flags: string[], palette: PaletteColor[] | null | undefined): Bg {
  if (flags.includes("bg_white")) return "white";
  if (flags.includes("bg_grey")) return "grey";
  if (flags.includes("bg_black")) return "black";
  if (flags.some((f) => f === "inverted" || f === "inverted_auto")) return "black";
  if (palette?.some((c) => c.name === "белый")) return "grey";
  return "white";
}
const bgClass = (bg: Bg) => (bg === "black" ? " dark" : bg === "grey" ? " grey" : "");
const withBg = (flags: string[], bg: Bg) => [...flags.filter((f) => !BG_FLAGS.includes(f)), `bg_${bg}`];
function BgPicker({ value, onPick }: { value: Bg; onPick: (bg: Bg) => void }) {
  return (
    <div className="bg-picker" onClick={(e) => e.stopPropagation()} title="Фон для логотипа">
      {(["white", "grey", "black"] as Bg[]).map((bg) => (
        <button key={bg} className={`bg-${bg}${value === bg ? " on" : ""}`} aria-label={bg === "white" ? "белый фон" : bg === "grey" ? "серый фон" : "чёрный фон"} onClick={() => onPick(bg)} />
      ))}
    </div>
  );
}
const needsLogo = (x: Candidate) => x.logoStatus !== "ready";
const needsClass = (x: Candidate) => x.classificationStatus !== "ready";

const colorGroups = [
  "чёрный",
  "серый",
  "белый",
  "синий",
  "бирюзовый",
  "зелёный",
  "жёлтый",
  "оранжевый",
  "красный",
  "розовый",
  "фиолетовый",
  "коричневый",
];
const colorHexes: Record<string, string> = {
  чёрный: "#101010", серый: "#969696", белый: "#FFFFFF",
  синий: "#2878D0", бирюзовый: "#20A9A4", зелёный: "#49A45B",
  жёлтый: "#F1C62E", оранжевый: "#ED842F", красный: "#E33E36",
  розовый: "#E879AA", фиолетовый: "#7259BD", коричневый: "#855B40",
};
const paletteTypes: Candidate["paletteType"][] = [
  "Одноцветный",
  "Двухцветный",
  "Многоцветный",
];
// Старые правки, сделанные до переезда в базу, хранились только в этом браузере
const legacyKey = "prcindex-candidate-work-v3";
type Queue = "main" | "logo" | "classification" | "review" | "recheck" | "auto";
// На перепроверку через Chrome: отклонённые логотипы и сайты, которые сервер не смог разобрать
const RECHECK_SITE = ["no_inn", "needs_browser", "unreachable", "cert_error", "other_inn", "domain_lost"];
type Counts = { total: number; site: number; ready: number; logo: number; classification: number; review: number; auto: number };
type CodesFilter = "all" | "with" | "without" | "unchecked";
type CodeCounts = Record<CodesFilter, number>;
const NO_CODES = "it_codes.is.null,it_codes.eq.{}";
const pageSize = 100;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyQueue(query: any, queue: Queue) {
  if (queue === "logo") return query.neq("logo_status", "ready");
  if (queue === "review") return query.eq("logo_status", "needs_check").not("logo_storage_path", "is", null);
  if (queue === "auto") return query.contains("logo_flags", ["auto_confirmed"]);
  if (queue === "recheck") return query.or(`site_status.in.(${RECHECK_SITE.join(",")}),logo_flags.cs.{rejected},logo_flags.cs.{low_confidence}`);
  // классифицировать нужно только карточки с кодами, где основной код не выбран однозначно
  if (queue === "classification") return query.eq("classification_status", "needs").not("it_codes", "is", null).neq("it_codes", "{}");
  // строгое «Готово»: логотип + сайт подтверждён (ИНН или официальный) + коды Минцифры + сегмент из кодов + финальный цвет
  return query.eq("logo_status", "ready").eq("classification_status", "ready").eq("segment_source", "codes")
    .not("it_codes", "is", null).neq("it_codes", "{}").eq("color_scanner", "2.1-ts")
    .or("site_status.eq.ok,logo_flags.cs.{official_site}");
}
// Фильтр по кодам Минцифры. «Без кодов» — только если сборщик прошёл все способы размещения на сайте (codes_check.state = none).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyCodes(query: any, f: CodesFilter) {
  if (f === "with") return query.not("it_codes", "is", null).neq("it_codes", "{}");
  if (f === "without") return query.eq("codes_check->>state", "none").or(NO_CODES);
  if (f === "unchecked")
    return query.not("website", "is", null).or(
      "and(it_codes.is.null,codes_check.is.null),and(it_codes.is.null,codes_check->>state.neq.none),and(it_codes.eq.{},codes_check.is.null),and(it_codes.eq.{},codes_check->>state.neq.none)",
    );
  return query;
}

export function RegistryPilot({ mode }: { mode?: "recheck" } = {}) {
  const [items, setItems] = useState<Candidate[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [shownTotal, setShownTotal] = useState(0);
  const [selectedInn, setSelectedInn] = useState<string | null>(null);
  const [queue, setQueue] = useState<Queue>(mode === "recheck" ? "recheck" : "main");
  const [codesFilter, setCodesFilter] = useState<CodesFilter>("all");
  const [codeCounts, setCodeCounts] = useState<CodeCounts | null>(null);
  const [visible, setVisible] = useState(pageSize);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setVisible(pageSize), [queue, term, codesFilter]);

  const loadCounts = useCallback(async () => {
    if (!supabase) return;
    const db = supabase;
    const head = () => db.from("registry_companies").select("inn", { count: "exact", head: true });
    const [total, site, ready, logoQ, classQ, reviewQ, autoQ] = await Promise.all([
      head(),
      head().not("website", "is", null),
      applyQueue(head(), "main"),
      applyQueue(head(), "logo"),
      applyQueue(head(), "classification"),
      applyQueue(head(), "review"),
      applyQueue(head(), "auto"),
    ]);
    const failed = [total, site, ready, logoQ, classQ, reviewQ, autoQ].find((x) => x.error);
    if (failed) throw failed.error;
    setCounts({
      total: total.count ?? 0,
      site: site.count ?? 0,
      ready: ready.count ?? 0,
      logo: logoQ.count ?? 0,
      classification: classQ.count ?? 0,
      review: reviewQ.count ?? 0,
      auto: autoQ.count ?? 0,
    });
  }, []);
  // счётчики фильтра по кодам — внутри текущей очереди
  const loadCodeCounts = useCallback(async () => {
    if (!supabase) return;
    const db = supabase;
    const head = () => applyQueue(db.from("registry_companies").select("inn", { count: "exact", head: true }), queue);
    const keys: CodesFilter[] = ["all", "with", "without", "unchecked"];
    const res = await Promise.all(keys.map((k) => applyCodes(head(), k)));
    const failed = res.find((x) => x.error);
    if (failed) throw failed.error;
    setCodeCounts(Object.fromEntries(keys.map((k, i) => [k, res[i].count ?? 0])) as CodeCounts);
  }, [queue]);

  const loadPage = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    let query = applyCodes(applyQueue(
      supabase.from("registry_companies").select(columns, { count: "exact" }),
      queue,
    ), codesFilter);
    if (term) {
      const safe = term.replace(/[%,()]/g, " ");
      query = /^\d{4,}$/.test(term)
        ? query.like("inn", `${safe}%`)
        : query.or(`name.ilike.%${safe}%,brand.ilike.%${safe}%,domain.ilike.%${safe}%`);
    }
    const { data, count, error: e } = await query
      .order("headcount", { ascending: false, nullsFirst: false })
      .order("inn")
      .range(0, visible - 1);
    setLoading(false);
    if (e) throw e;
    const rows = ((data ?? []) as DbRow[]).map(toCandidate);
    const stored = rows.filter((x) => x.storagePath);
    if (stored.length) {
      const { data: signed } = await supabase.storage.from("candidate-logos").createSignedUrls(stored.map((x) => x.storagePath), 3600);
      const byPath = new Map<string, string>();
      for (const sg of signed ?? []) if (sg.path && sg.signedUrl) byPath.set(sg.path, sg.signedUrl);
      for (const x of stored) { const u = byPath.get(x.storagePath); if (u) x.displayLogo = u; }
    }
    setItems(rows);
    setShownTotal(count ?? 0);
  }, [queue, term, visible, codesFilter]);

  useEffect(() => {
    loadCounts().catch((e) => setError(String(e.message || e)));
  }, [loadCounts]);
  useEffect(() => {
    loadCodeCounts().catch((e) => setError(String(e.message || e)));
  }, [loadCodeCounts]);
  useEffect(() => {
    loadPage().catch((e) => {
      setLoading(false);
      setError(String(e.message || e));
    });
  }, [loadPage]);

  // Однократный перенос старых правок из браузера в базу
  useEffect(() => {
    if (!supabase) return;
    const db = supabase;
    type LegacyEdit = {
      brand?: string;
      segment?: string;
      tags?: string[];
      palette?: PaletteColor[];
      paletteType?: string;
      customLogo?: string;
      logoStatus?: string;
      classificationStatus?: string;
    };
    let saved: Record<string, LegacyEdit> = {};
    try {
      saved = JSON.parse(localStorage.getItem(legacyKey) || "{}");
    } catch {
      return;
    }
    const inns = Object.keys(saved);
    if (!inns.length) return;
    void (async () => {
      let moved = 0;
      for (const inn of inns) {
        const e = saved[inn];
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (e.brand) patch.brand = e.brand;
        if (e.segment) patch.segment = e.segment;
        if (e.tags) patch.tags = e.tags;
        if (e.palette) patch.palette = e.palette;
        if (e.paletteType) patch.palette_type = e.paletteType;
        if (e.customLogo) patch.logo_url = e.customLogo;
        if (e.logoStatus) patch.logo_status = e.logoStatus === "Готово" || e.logoStatus === "ready" ? "ready" : e.customLogo ? "needs_check" : "needs_search";
        if (e.classificationStatus) patch.classification_status = e.classificationStatus === "Готово" || e.classificationStatus === "ready" ? "ready" : "needs";
        const { error: err } = await db.from("registry_companies").update(patch).eq("inn", inn);
        if (err) return;
        moved++;
      }
      localStorage.setItem(legacyKey + "-moved-to-db", localStorage.getItem(legacyKey) || "{}");
      localStorage.removeItem(legacyKey);
      setNotice(`Перенесено в базу правок из этого браузера: ${moved}`);
      await Promise.all([loadCounts(), loadPage()]);
    })();
  }, [loadCounts, loadPage]);

  const [batch, setBatch] = useState("");
  const stopRef = useRef(false);
  async function collectAll(onlyOne: boolean) {
    if (!supabase) return;
    const db = supabase;
    stopRef.current = false;
    const stat: Record<string, number> = {};
    let codes = 0, logos = 0, done = 0, errors = 0;
    const label: Record<string, string> = { ok: "свой сайт", other_inn: "чужой ИНН", no_inn: "ИНН не найден", unreachable: "не открылся", cert_error: "сертификат", domain_lost: "домен потерян", needs_browser: "нужен браузер" };
    const summary = () =>
      Object.entries(stat).map(([k, v]) => `${label[k] ?? k} — ${v}`).join(", ") +
      `. Логотип найден у ${logos}, коды Минцифры — у ${codes}` + (errors ? `, ошибок функции — ${errors} (ушли в «Перепроверку»)` : "");
    for (;;) {
      if (stopRef.current) break;
      setBatch(`Собираем сайты: ${done} готово… ${summary()}`);
      const { data, error: e } = await db
        .from("registry_companies")
        .select("inn,name")
        .not("website", "is", null)
        .is("site_checked_at", null)
        .order("headcount", { ascending: false, nullsFirst: false })
        .order("inn")
        .limit(60);
      if (e) { setBatch("Ошибка: " + e.message); return; }
      const list = (data ?? []) as { inn: string; name: string }[];
      if (!list.length) break;
      const worker = async () => {
        while (list.length && !stopRef.current) {
          const it = list.shift()!;
          type CollectRes = { site_status?: string; codes?: string[]; logo?: boolean; error?: string };
          let res: CollectRes = {};
          let fail = "";
          try {
            const out = await db.functions.invoke("collect-site", { body: { inn: it.inn } });
            res = (out.data ?? {}) as CollectRes;
            if (out.error || res.error) fail = res.error || String(out.error?.message ?? "ошибка");
          } catch (err) { fail = String((err as Error).message ?? err); }
          if (fail) {
            errors++;
            // помечаем, чтобы не выбирать снова, и отправляем в перепроверку
            await db.from("registry_companies").update({
              site_status: "needs_browser", site_checked_at: new Date().toISOString(),
              site_note: "Функция сбора не справилась с сайтом (" + fail.slice(0, 120) + ") — нужен проход через Chrome.",
            }).eq("inn", it.inn);
          } else {
            stat[res.site_status ?? "?"] = (stat[res.site_status ?? "?"] ?? 0) + 1;
            if (res.codes?.length) codes++;
            if (res.logo) { logos++; try { await prescan(it.inn); } catch { /* пометки не критичны */ } }
          }
          done++;
          if (done % 5 === 0) setBatch(`Собираем сайты: ${done} готово… ${summary()}`);
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      void loadCounts();
      if (onlyOne) break;
    }
    setBatch(`${stopRef.current ? "Остановлено" : "Готово"}: обработано ${done} сайтов. ${summary()}.`);
    await Promise.all([loadCounts(), loadPage()]);
  }
  async function scanBatch() {
    if (!supabase) return;
    setBatch("Ищем карточки…");
    const { data, error: e } = await supabase
      .from("registry_companies")
      .select(columns)
      .not("logo_url", "is", null)
      .is("color_scanned_at", null)
      .order("headcount", { ascending: false, nullsFirst: false })
      .limit(50);
    if (e) { setBatch("Ошибка: " + e.message); return; }
    const list = ((data ?? []) as DbRow[]).map(toCandidate);
    let ok = 0;
    const failed: string[] = [];
    for (let i = 0; i < list.length; i++) {
      setBatch(`Определяем цвет: ${i + 1} из ${list.length}`);
      try { await storeAndScan(list[i]); ok++; } catch (err) { failed.push(`${list[i].brand}: ${(err as Error).message}`); }
    }
    setBatch(`Готово: цвет определён у ${ok} из ${list.length}.` + (failed.length ? ` Не получилось: ${failed.join("; ")}` : ""));
    await Promise.all([loadCounts(), loadPage()]);
  }
  async function reviewLogo(x: Candidate, ok: boolean) {
    if (!supabase) return;
    const patch = ok
      ? { logo_status: "ready", logo_flags: [...x.logoFlags.filter((f) => !["rejected", "low_confidence", "duplicate_logo"].includes(f)), "human_confirmed"], updated_at: new Date().toISOString() }
      : { logo_status: "needs_search", logo_flags: [...new Set([...x.logoFlags.filter((f) => f !== "auto_confirmed"), "rejected"])], logo_url: null, logo_storage_path: null,
          palette: null, palette_type: null, color_scan: null, color_scanned_at: null, updated_at: new Date().toISOString() };
    const { error: e } = await supabase.from("registry_companies").update(patch).eq("inn", x.inn);
    if (e) { setError(e.message); return; }
    setItems((cur) => cur.filter((y) => y.inn !== x.inn));
    void loadCounts();
  }
  /** Вернуть подтверждённую карточку на рассмотрение: логотип → «проверка логотипов», сегмент → «требуется классификация». */
  async function sendBack(x: Candidate, what: "logo" | "segment") {
    if (!supabase) return;
    const patch = what === "logo"
      ? { logo_status: "needs_check", logo_flags: [...new Set([...x.logoFlags.filter((f) => !["auto_confirmed", "human_confirmed"].includes(f)), "sent_back"])], updated_at: new Date().toISOString() }
      : { classification_status: "needs", updated_at: new Date().toISOString() };
    const { error: e } = await supabase.from("registry_companies").update(patch).eq("inn", x.inn);
    if (e) { setError(e.message); return; }
    setItems((cur) => cur.filter((y) => y.inn !== x.inn));
    void loadCounts();
  }
  async function setBg(x: Candidate, bg: Bg) {
    if (!supabase) return;
    const flags = withBg(x.logoFlags, bg);
    setItems((cur) => cur.map((y) => (y.inn === x.inn ? { ...y, logoFlags: flags } : y)));
    const { error: e } = await supabase.from("registry_companies").update({ logo_flags: flags }).eq("inn", x.inn);
    if (e) setError(e.message);
  }
  const selected = items.find((x) => x.inn === selectedInn) ?? null;
  async function save(item: Candidate) {
    if (!supabase) throw new Error("Облачное сохранение недоступно");
    const { error: e } = await supabase.from("registry_companies").update(toDb(item)).eq("inn", item.inn);
    if (e) throw e;
    setItems((current) => current.map((x) => (x.inn === item.inn ? item : x)));
    void loadCounts();
  }

  if (!supabase)
    return (
      <div className="queue-empty">
        <b>Кандидаты доступны только после входа</b>
        <span>Данные реестра хранятся в закрытой базе Supabase.</span>
      </div>
    );

  const fmt = (n?: number) => (n ?? 0).toLocaleString("ru-RU");
  const titles = {
    main: [
      "Готовые карточки",
      "Логотип и сайт подтверждены, коды Минцифры найдены, сегмент по кодам, финальный цвет",
    ],
    logo: [
      "Требуется поиск или проверка логотипа",
      "Найдите официальный логотип или подтвердите найденный автоматически",
    ],
    classification: [
      "Требуется классификация",
      "Уточните сегмент, специализации и цветовую разметку",
    ],
    auto: [
      "Логотип подтверждён сборщиком автоматически",
      "Выборочная проверка: «Не тот» — отправить на повторный поиск",
    ],
    recheck: [
      "Перепроверка через Chrome",
      "Отклонённые логотипы и сайты, которые сервер не смог разобрать: причина — на карточке",
    ],
    review: [
      "Проверка логотипов",
      "Логотип найден автоматически: «Верно» — подтвердить, «Не тот» — отправить на повторный поиск",
    ],
  } as const;
  return (
    <div className="registry-pilot">
      {mode === "recheck" ? (
        <section className="registry-summary">
          <div>
            <span>Очередь для прохода через Chrome</span>
            <h2>Перепроверка</h2>
            <p>Сюда автоматически попадают отклонённые логотипы и сайты без ИНН, с российским сертификатом, не открывшиеся или собирающиеся только в браузере.</p>
          </div>
          <div className="registry-count">
            <b>{fmt(shownTotal)}</b>
            <small>карточек</small>
          </div>
        </section>
      ) : (<>
      <section className="registry-summary">
        <div>
          <span>Срез реестра от 03.11.2026</span>
          <h2>Компании из реестра Минцифры</h2>
          <p>
            Все действующие аккредитованные ИТ-компании. С сайтом —{" "}
            {fmt(counts?.site)}. Карточка готова, когда подтверждены логотип и
            сайт, на сайте найдены коды Минцифры, по ним определён сегмент и
            посчитан финальный цвет.
          </p>
        </div>
        <div className="registry-count">
          <b>{counts ? fmt(counts.total) : "…"}</b>
          <small>действующих компаний</small>
        </div>
      </section>
      <div className="registry-stats">
        <button
          className={queue === "main" ? "active" : ""}
          onClick={() => setQueue("main")}
        >
          <CheckCircle2 />
          <b>{fmt(counts?.ready)}</b>
          <span>готово</span>
        </button>
        <button
          className={queue === "logo" ? "active" : ""}
          onClick={() => setQueue("logo")}
        >
          <ImageOff />
          <b>{fmt(counts?.logo)}</b>
          <span>требуется поиск / проверка</span>
        </button>
        <button
          className={queue === "classification" ? "active" : ""}
          onClick={() => setQueue("classification")}
        >
          <Tags />
          <b>{fmt(counts?.classification)}</b>
          <span>требуется классификация</span>
        </button>
        <button
          className={queue === "review" ? "active" : ""}
          onClick={() => setQueue("review")}
        >
          <CheckCircle2 />
          <b>{fmt(counts?.review)}</b>
          <span>проверка логотипов</span>
        </button>
        <button
          className={queue === "auto" ? "active" : ""}
          onClick={() => setQueue("auto")}
        >
          <CheckCircle2 />
          <b>{fmt(counts?.auto)}</b>
          <span>подтверждено автоматически</span>
        </button>
      </div>
      </>)}
      <label className="registry-search">
        <Search size={16} />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Название, домен или ИНН"
        />
      </label>
      <div className="codes-filter">
        <span>Коды Минцифры:</span>
        {([
          ["all", "все"],
          ["with", "с кодами"],
          ["without", "без кодов (сайт проверен полностью)"],
          ["unchecked", "коды ещё не проверены"],
        ] as [CodesFilter, string][]).map(([k, label]) => (
          <button key={k} className={codesFilter === k ? "active" : ""} onClick={() => setCodesFilter(k)}>
            {label} <b>{codeCounts ? fmt(codeCounts[k]) : "…"}</b>
          </button>
        ))}
      </div>
      {mode !== "recheck" && <div className="registry-tools">
        <button className="load-more" disabled={/^(Определяем|Ищем|Собираем)/.test(batch)} onClick={() => collectAll(true)}>
          Собрать следующие 60 сайтов
        </button>
        <button className="load-more" disabled={/^(Определяем|Ищем|Собираем)/.test(batch)} onClick={() => collectAll(false)}>
          Собрать все оставшиеся сайты
        </button>
        {batch.startsWith("Собираем") && (
          <button className="load-more" onClick={() => { stopRef.current = true; }}>Остановить</button>
        )}
        <button className="load-more" disabled={/^(Определяем|Ищем|Собираем)/.test(batch)} onClick={scanBatch}>
          Определить цвет у карточек с логотипом (до 50 за раз)
        </button>
        {batch && <span>{batch}</span>}
      </div>}
      {error && <p className="save-error">Не удалось загрузить данные: {error}</p>}
      {notice && <p className="save-ok">{notice}</p>}
      <div className="sectionhead">
        <div>
          <b>{titles[queue][0]}</b>
          <span>
            {titles[queue][1]} · показано {fmt(Math.min(visible, shownTotal))}{" "}
            из {fmt(shownTotal)}
          </span>
        </div>
      </div>
      {loading && !items.length ? (
        <div className="queue-empty">
          <span>Загружаем карточки…</span>
        </div>
      ) : items.length ? (
        <>
          <section className="candidate-grid">
            {items.map((x) => (
              <article key={x.inn} onClick={() => setSelectedInn(x.inn)}>
                <div className={"candidate-pic" + bgClass(bgOf(x.logoFlags, x.palette))}>
                  <BgPicker value={bgOf(x.logoFlags, x.palette)} onPick={(bg) => setBg(x, bg)} />
                  <img src={logo(x)} alt={x.brand} loading="lazy" />
                  {needsLogo(x) && (
                    <span>{x.customLogo ? "проверить логотип" : "нет логотипа"}</span>
                  )}
                  {!needsLogo(x) && needsClass(x) && <span>классифицировать</span>}
                </div>
                {x.logoFlags.filter((f) => FLAG_LABEL[f] && f !== "rejected").length > 0 && (
                  <div className="candidate-flags">
                    {x.logoFlags.filter((f) => FLAG_LABEL[f] && f !== "rejected").map((f) => <i key={f}>{FLAG_LABEL[f]}</i>)}
                  </div>
                )}
                {queue === "recheck" && (
                  <div className="candidate-flags recheck-reason">
                    {x.logoFlags.includes("rejected") && <i>логотип отклонён</i>}
                    {x.logoFlags.includes("low_confidence") && <i>сборщик не уверен в логотипе</i>}
                    {x.siteStatus && x.siteStatus !== "ok" && <i>{siteStatusLabel[x.siteStatus] ?? x.siteStatus}</i>}
                  </div>
                )}
                {(queue === "review" || queue === "auto" || (queue === "recheck" && x.logoStatus === "needs_check" && x.storagePath)) && (
                  <div className="review-buttons" onClick={(e) => e.stopPropagation()}>
                    <button className="ok" onClick={() => reviewLogo(x, true)}>Верно</button>
                    {queue === "auto" && <button className="back" title="Логотип под сомнением — в очередь «проверка логотипов»" onClick={() => sendBack(x, "logo")}>Проверить</button>}
                    <button className="bad" onClick={() => reviewLogo(x, false)}>Не тот</button>
                  </div>
                )}
                {queue === "main" && (
                  <div className="review-buttons" onClick={(e) => e.stopPropagation()}>
                    <button className="back" title="Вернуть логотип в «проверку логотипов»" onClick={() => sendBack(x, "logo")}>↩ Логотип</button>
                    <button className="back" title="Вернуть в «требуется классификация»" onClick={() => sendBack(x, "segment")}>↩ Сегмент</button>
                  </div>
                )}
                <div className="candidate-meta">
                  <b>{x.brand}</b>
                  <small>
                    {x.website ? x.website.replace(/^https?:\/\//, "") : "сайт не указан"}
                  </small>
                  {x.segment !== "Не определено" ? (
                    <small className="candidate-segment-line" title={x.itCodes.join(", ")}>
                      {x.segment}
                      {x.primaryCode ? ` · ${x.primaryCode}` : x.itCodes.length ? ` · ${x.itCodes.length} код.` : x.segmentSource === "manual" ? " · вручную, без кодов" : " · по описанию"}
                    </small>
                  ) : x.segmentExtra ? (
                    <small className="candidate-segment-line unofficial" title={x.segmentExtraNote}>
                      {x.segmentExtra} · неофициальный
                    </small>
                  ) : null}
                  {!x.itCodes.length && x.website && (
                    <small className="candidate-codes-state">{x.codesState === "none" ? "кодов на сайте нет" : x.codesState === "failed" ? "коды проверить не удалось" : x.codesState === "untrusted" ? "коды на неподтверждённом сайте" : "коды не проверены"}</small>
                  )}
                  <div>
                    {x.palette.length ? (
                      <>
                        <span className="candidate-palette-dots">
                          {x.palette.map((c, i) => (
                            <i key={i} style={{ background: c.hex }} />
                          ))}
                        </span>
                        {x.palette.map((c) => c.name).join(" + ")}
                        <em>{x.paletteType}</em>
                      </>
                    ) : (
                      <span className="color-pending">цвет не определён</span>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </section>
          {visible < shownTotal && (
            <button
              className="load-more"
              disabled={loading}
              onClick={() => setVisible((x) => x + pageSize)}
            >
              {loading ? "Загружаем…" : "Показать ещё 100"}
            </button>
          )}
        </>
      ) : (
        <div className="queue-empty">
          <CheckCircle2 />
          <b>{term ? "Ничего не найдено" : "Очередь разобрана"}</b>
          <span>
            {term
              ? "Попробуйте другое название, домен или ИНН."
              : "Все карточки из этого блока перенесены в готовые."}
          </span>
        </div>
      )}
      {selected && (
        <CandidateDrawer
          item={selected}
          close={() => setSelectedInn(null)}
          save={save}
          rescan={async (it) => {
            const r = await storeAndScan(it);
            const next = { ...it, palette: r.palette, paletteType: r.paletteType, storagePath: r.storagePath, colorScanned: true };
            setItems((cur) => cur.map((x) => (x.inn === it.inn ? { ...x, ...next } : x)));
            return next;
          }}
        />
      )}
    </div>
  );
}

function CandidateDrawer({
  item,
  close,
  save,
  rescan,
}: {
  item: Candidate;
  close: () => void;
  save: (item: Candidate) => Promise<void>;
  rescan: (item: Candidate) => Promise<Candidate>;
}) {
  const [palette, setPalette] = useState(item.palette),
    [paletteType, setPaletteType] = useState(item.paletteType),
    [segment, setSegment] = useState(item.segment),
    [codes, setCodes] = useState<string[]>(item.itCodes),
    [codesUrl, setCodesUrl] = useState(item.codesUrl),
    [primaryCode, setPrimaryCode] = useState(item.primaryCode),
    [logoFlags, setLogoFlags] = useState<string[]>(item.logoFlags),
    [tags, setTags] = useState(item.tags.join(", ")),
    [customLogo, setCustomLogo] = useState(item.customLogo || ""),
    [logoConfirmed, setLogoConfirmed] = useState(
      item.logoStatus === "ready",
    ),
    [saving, setSaving] = useState(false),
    [scanning, setScanning] = useState(false),
    [message, setMessage] = useState("");
  useEffect(() => {
    setPalette(item.palette);
    setPaletteType(item.paletteType);
    setSegment(item.segment);
    setCodes(item.itCodes);
    setCodesUrl(item.codesUrl);
    setPrimaryCode(item.primaryCode);
    setLogoFlags(item.logoFlags);
    setTags(item.tags.join(", "));
    setCustomLogo(item.customLogo || "");
    setLogoConfirmed(item.logoStatus === "ready");
    setMessage("");
  }, [item]);
  function readLogo(file?: File) {
    if (!file) return;
    if (file.size > 1500000) {
      setMessage(
        "Файл больше 1,5 МБ — используйте ссылку или уменьшите изображение",
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCustomLogo(String(reader.result));
      setLogoConfirmed(true);
    };
    reader.readAsDataURL(file);
  }
  const activePrimary = codes.includes(primaryCode) ? primaryCode : "";
  const codeSegment = activePrimary
    ? codeInfo(activePrimary)?.segment ?? null
    : primarySegment(codes);
  function toggleCode(code: string) {
    setCodes((current) =>
      current.includes(code) ? current.filter((c) => c !== code) : [...current, code],
    );
  }
  function toggleFlag(flag: string) {
    setLogoFlags((current) =>
      current.includes(flag) ? current.filter((f) => f !== flag) : [...current, flag],
    );
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (palette.some((x) => !/^#[0-9a-f]{6}$/i.test(x.hex))) {
      setMessage("Проверьте HEX: нужен формат #RRGGBB");
      return;
    }
    const next = {
      ...item,
      palette: palette.map((x) => ({ ...x, hex: x.hex.toUpperCase() })),
      // пустая палитра = цвет ещё не определён сканером
      paletteType,
      segment: codeSegment || segment,
      itCodes: codes,
      codesUrl,
      primaryCode: activePrimary,
      primaryAuto: false,
      logoFlags,
      segmentSource: (codeSegment
        ? "codes"
        : segment && segment !== "Не определено"
          ? "manual"
          : null) as Candidate["segmentSource"],
      tags: tags
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
      customLogo: customLogo || undefined,
      logoStatus: (logoConfirmed && customLogo
        ? "ready"
        : customLogo
          ? "needs_check"
          : "needs_search") as LogoStatus,
      classificationStatus: ((codeSegment || segment) && (codeSegment || segment) !== "Не определено"
        ? "ready"
        : "needs") as Candidate["classificationStatus"],
    };
    setSaving(true);
    try {
      await save(next);
      setMessage(
        next.logoStatus === "ready" && next.classificationStatus === "ready"
          ? "Сохранено — карточка перенесена в готовые"
          : "Сохранено — карточка остаётся в очереди",
      );
    } catch (err) {
      setMessage("Не удалось сохранить: " + String((err as Error).message || err));
    } finally {
      setSaving(false);
    }
  }
  const segments = [...SEGMENTS, "Не определено"];
  return (
    <div className="backdrop" onClick={close}>
      <aside
        className="drawer candidate-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="close" onClick={close}>
          <X />
        </button>
        <div className={"candidate-detail-logo" + bgClass(bgOf(logoFlags, item.palette))}>
          <BgPicker value={bgOf(logoFlags, item.palette)} onPick={(bg) => { const f = withBg(logoFlags, bg); setLogoFlags(f); void save({ ...item, logoFlags: f }); }} />
          <img src={customLogo || logo(item)} alt={item.brand} />
        </div>
        <span
          className={
            needsLogo(item) || needsClass(item)
              ? "candidate-warn"
              : "candidate-ok"
          }
        >
          {needsLogo(item)
            ? item.customLogo ? "Требуется проверка логотипа" : "Требуется логотип"
            : needsClass(item)
              ? "Требуется классификация"
              : "Готово"}
        </span>
        <h2>{item.brand}</h2>
        {item.website ? (
          <a href={item.website} target="_blank" rel="noreferrer">
            {item.website}
          </a>
        ) : (
          <a>Сайт в реестре не указан</a>
        )}
        <form className="candidate-palette-editor" onSubmit={submit}>
          <div className="work-section">
            <b>Официальный логотип</b>
            <label>
              Ссылка на файл
              <input
                value={
                  customLogo.startsWith("data:")
                    ? "Загружен локальный файл"
                    : customLogo
                }
                disabled={customLogo.startsWith("data:")}
                onChange={(e) => {
                  setCustomLogo(e.target.value);
                  setLogoConfirmed(Boolean(e.target.value));
                }}
                placeholder="https://site.ru/logo.svg"
              />
            </label>
            <label className="file-button">
              Загрузить PNG, JPG, SVG
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => readLogo(e.target.files?.[0])}
              />
            </label>
            <label className="confirm-check">
              <input
                type="checkbox"
                checked={logoConfirmed}
                onChange={(e) => setLogoConfirmed(e.target.checked)}
              />
              Подтверждаю, что это официальный логотип
            </label>
            <label className="confirm-check">
              <input
                type="checkbox"
                checked={logoFlags.includes("inverted")}
                onChange={() => toggleFlag("inverted")}
              />
              Версия для тёмного фона (цветной на сайте нет)
            </label>
            <label className="confirm-check">
              <input
                type="checkbox"
                checked={logoFlags.includes("parent_brand")}
                onChange={() => toggleFlag("parent_brand")}
              />
              В связке с материнским брендом
            </label>
          </div>
          <div className="work-section">
            <b>Классификация по перечню Минцифры (приказ № 449)</b>
            <small className="codes-hint">
              Отметьте все коды, указанные на сайте, и выберите основной — тот,
              что лучше всего описывает главный бизнес компании. Сегмент
              берётся по основному коду.
            </small>
            <div className="codes-list">
              {SEGMENTS.map((seg) => (
                <fieldset key={seg}>
                  <legend>{seg}</legend>
                  {IT_CODES.filter((c) => c.segment === seg).map((c) => (
                    <div key={c.code} className="code-row">
                      <label className="code-check">
                        <input
                          type="checkbox"
                          checked={codes.includes(c.code)}
                          onChange={() => toggleCode(c.code)}
                        />
                        <b>{c.code}</b> {c.title}
                      </label>
                      {codes.includes(c.code) && (
                        <label className="code-primary" title="Основной вид деятельности">
                          <input
                            type="radio"
                            name="primary-code"
                            checked={activePrimary === c.code}
                            onChange={() => setPrimaryCode(c.code)}
                          />
                          основной
                        </label>
                      )}
                    </div>
                  ))}
                </fieldset>
              ))}
            </div>
            <label>
              Где указаны коды (ссылка на страницу)
              <input
                value={codesUrl}
                onChange={(e) => setCodesUrl(e.target.value)}
                placeholder="https://site.ru/about"
              />
            </label>
            {item.primaryAuto && activePrimary === item.primaryCode && (
              <p className="save-error">
                Основной код {item.primaryCode} предложен автоматически. Проверьте по описанию
                сайта и сохраните карточку — это подтвердит выбор.
              </p>
            )}
            {codeSegment ? (
              <p className="codes-result">
                {activePrimary ? `Основной код ${activePrimary} → ` : "Основной код не выбран, сегмент по большинству кодов → "}
                <b>{codeSegment}</b> · все коды:{" "}
                {codes.map((c) => codeInfo(c)?.code ?? c).join(", ")}
              </p>
            ) : (
              <small className="codes-hint">
                Кодов нет — выберите сегмент по описанию услуг, он будет помечен
                «по описанию».
              </small>
            )}
            <label>
              Основной сегмент
              <select
                value={codeSegment || segment}
                disabled={Boolean(codeSegment)}
                onChange={(e) => setSegment(e.target.value)}
              >
                {segments.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Специализации
              <input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="через запятую"
              />
            </label>
          </div>
          <div className="palette-editor-title">
            <span className="candidate-palette-dots large">
              {palette.map((c, i) => (
                <i key={i} style={{ background: c.hex }} />
              ))}
            </span>
            <div>
              <b>Цветовая разметка</b>
              <small>
                {item.colorScanned
                  ? "Определена сканером цвета v2.1 (доли — в процентах площади знака)"
                  : "Сканер ещё не запускался"}
              </small>
            </div>
          </div>
          <button
            type="button"
            className="add-color"
            disabled={scanning || !(customLogo && !customLogo.startsWith("data:") ? true : Boolean(item.customLogo))}
            onClick={async () => {
              setScanning(true);
              setMessage("");
              try {
                const next = await rescan({ ...item, customLogo: customLogo || item.customLogo });
                setPalette(next.palette);
                setPaletteType(next.paletteType);
                setMessage("Сохранено — цвет определён сканером");
              } catch (err) {
                setMessage("Не удалось определить цвет: " + String((err as Error).message || err));
              } finally {
                setScanning(false);
              }
            }}
          >
            {scanning ? "Определяем…" : item.colorScanned ? "Определить цвет заново" : "Определить цвет сканером"}
          </button>
          <label>
            Тип палитры
            <select
              value={paletteType}
              onChange={(e) =>
                setPaletteType(e.target.value as Candidate["paletteType"])
              }
            >
              {paletteTypes.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <div className="palette-rows">
            {palette.map((c, i) => (
              <div className="palette-row" key={i}>
                <span style={{ background: c.hex }} />
                <select
                  value={c.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    setPalette((p) => p.map((x, n) => n === i ? { name, hex: colorHexes[name] } : x));
                  }}
                >
                  {colorGroups.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                <input
                  value={c.hex}
                  maxLength={7}
                  onChange={(e) =>
                    setPalette((p) =>
                      p.map((x, n) =>
                        n === i ? { ...x, hex: e.target.value } : x,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  aria-label="Удалить цвет"
                  onClick={() => setPalette((p) => p.filter((_, n) => n !== i))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
          <button
            className="add-color"
            type="button"
            onClick={() =>
              setPalette((p) => [...p, { name: "синий", hex: "#2878D0" }])
            }
          >
            <Plus size={15} />
            Добавить цвет
          </button>
          {message && (
            <p
              className={
                message.startsWith("Сохранено") ? "save-ok" : "save-error"
              }
            >
              {message}
            </p>
          )}
          <button className="primary" type="submit" disabled={saving}>
            {saving ? "Сохраняем…" : "Сохранить карточку"}
          </button>
        </form>
        <dl>
          {[
            ["Юридическое название", item.name],
            ["ИНН", item.inn],
            ["ОГРН", item.ogrn],
            ["Запись в реестре", "№ " + item.registry],
            ["Решение", item.decisionNumber],
            ["Дата аккредитации", item.decision],
            ["Источник", "Реестр Минцифры, срез 03.11.2026"],
            ["Сотрудников", item.headcount === null ? "нет данных" : item.headcount.toLocaleString("ru-RU")],
            ["Сайт", siteStatusLabel[item.siteStatus] || "не проверялся"],
            ...(item.siteDescription ? [["Описание с сайта", item.siteDescription]] : []),
            ...(item.siteNote ? [["Заметка", item.siteNote]] : []),
            ["Коды Минцифры", item.itCodes.length ? item.itCodes.join(", ") : "не указаны"],
            ["Основной код", item.primaryCode || "—"],
            ["Основание сегмента", item.segmentSource === "codes" ? "коды на сайте" : item.segmentSource === "manual" ? "выбран вручную, без кодов" : item.segmentSource === "description" ? "по описанию услуг" : "—"],
            ["Проверка кодов на сайте", item.itCodes.length ? (item.codesHow === "text" ? "найдены, указаны словами" : "найдены") : item.codesState === "none" ? `кодов нет — проверено: ${item.codesSteps.join("; ")}` : item.codesState === "failed" ? `не удалось: ${item.codesReason}` : item.codesState === "untrusted" ? item.codesReason : "ещё не проверялось"],
            ...(item.segmentExtra ? [["Неофициальный сегмент", `${item.segmentExtra}${item.segmentExtraNote ? ` — ${item.segmentExtraNote}` : ""}`]] : []),
            ...(item.segmentLegacy ? [["Сегмент по старому списку", item.segmentLegacy]] : []),
            ["Уверенность", item.confidence],
          ].map(([a, b]) => (
            <div key={a}>
              <dt>{a}</dt>
              <dd>{b}</dd>
            </div>
          ))}
        </dl>
        <div className="candidate-evidence">
          <small>Основание классификации</small>
          <p>{item.evidence}</p>
          {item.evidenceUrl && (
            <a href={item.evidenceUrl} target="_blank" rel="noreferrer">
              Открыть источник <ExternalLink size={13} />
            </a>
          )}
        </div>
      </aside>
    </div>
  );
}
