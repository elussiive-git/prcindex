# Запись данных ФНС (артефакты задачи «Разведка открытых данных») в таблицу company_fns.
# Решения владельца и другие таблицы не трогает. В журнал — только итоговые числа.
import gzip, json, os, re, urllib.request

def load(name):
    p = f"art/fns-{name}/{name}.jsonl.gz"
    out = {}
    if os.path.exists(p):
        for line in gzip.open(p, "rt", encoding="utf-8"):
            r = json.loads(line); out[r["inn"]] = r["doc"]
    return out

def walk(d):
    yield d
    for k in d.get("__", []):
        yield from walk(k)

def find(d, tag):
    return [x for x in walk(d) if x["_"] == tag]

def num(x):
    try: return float(str(x).replace(",", "."))
    except Exception: return None

def year_of(d, default):
    for key in ("ДатаСост", "ДатаДок"):
        m = re.search(r"(\d{4})$", d.get(key, "") or "")
        if m: return int(m.group(1)) - (1 if key == "ДатаДок" else 0)
    return default

pay, rev, ssh, snr, msp = (load(x) for x in ("paytax", "revexp", "sshr", "snr", "rsmp"))
rows = {}
def row(inn):
    return rows.setdefault(inn, {"inn": inn, "headcount": None, "headcount_year": None, "income": None, "expense": None, "finance_year": None,
        "taxes": {}, "taxes_total": None, "profit_tax": None, "usn_tax": None, "vat": None, "result_tax": None, "insurance_total": None, "taxes_year": None,
        "tax_regime": None, "msp_category": None, "msp_since": None, "region_code": None, "region_name": None, "city": None,
        "okved_main": None, "okved_main_name": None, "okved_extra": [], "okved_version": None, "in_sets": [], "sources": {}})

for inn, d in ssh.items():
    r = row(inn); k = find(d, "СведССЧР")
    if k: r["headcount"] = int(num(k[0].get("КолРаб")) or 0); r["headcount_year"] = year_of(d, 2025)
    r["in_sets"].append("sshr")
for inn, d in rev.items():
    r = row(inn); k = find(d, "СведДохРасх")
    if k: r["income"] = num(k[0].get("СумДоход")); r["expense"] = num(k[0].get("СумРасход")); r["finance_year"] = year_of(d, 2025)
    r["in_sets"].append("revexp")
for inn, d in pay.items():
    r = row(inn); taxes = {}
    for t in find(d, "СвУплСумНал"):
        nm = re.sub(r"\s+", " ", t.get("НаимНалог", "")).strip()
        taxes[nm] = taxes.get(nm, 0) + (num(t.get("СумУплНал")) or 0)
    r["taxes"] = taxes; r["taxes_year"] = year_of(d, 2025)
    r["taxes_total"] = sum(taxes.values())
    low = {k.lower(): v for k, v in taxes.items()}
    pick = lambda pat: sum(v for k, v in low.items() if re.search(pat, k)) or None
    r["profit_tax"] = pick(r"на прибыль")
    r["usn_tax"] = pick(r"упрощенн")
    r["vat"] = pick(r"добавленную стоимость")
    r["insurance_total"] = pick(r"страховые|взнос")
    r["in_sets"].append("paytax")
for inn, d in snr.items():
    r = row(inn); k = find(d, "СведСНР")
    if k:
        a = k[0]
        r["tax_regime"] = "ausn" if a.get("ПризнАУСН") == "1" else "usn" if a.get("ПризнУСН") == "1" else "eshn" if a.get("ПризнЕСХН") == "1" else "srp" if a.get("ПризнСРП") == "1" else None
    r["in_sets"].append("snr")
CAT = {"1": "micro", "2": "small", "3": "medium"}
for inn, d in msp.items():
    r = row(inn)
    r["msp_category"] = CAT.get(d.get("КатСубМСП"), d.get("КатСубМСП"))
    m = re.match(r"(\d{2})\.(\d{2})\.(\d{4})", d.get("ДатаВклМСП", "") or "")
    if m: r["msp_since"] = f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    for mn in find(d, "СведМН")[:1]:
        r["region_code"] = mn.get("КодРегион")
        reg = find(mn, "Регион"); r["region_name"] = (reg[0].get("Наим") if reg else None)
        city = find(mn, "Город") or find(mn, "НаселПункт"); r["city"] = (city[0].get("Наим") if city else None)
    osn = find(d, "СвОКВЭДОсн")
    if osn: r["okved_main"] = osn[0].get("КодОКВЭД"); r["okved_main_name"] = osn[0].get("НаимОКВЭД"); r["okved_version"] = osn[0].get("ВерсОКВЭД")
    r["okved_extra"] = [x.get("КодОКВЭД") for x in find(d, "СвОКВЭДДоп") if x.get("КодОКВЭД")]
    r["in_sets"].append("rsmp")
for r in rows.values():
    if r["tax_regime"] is None and "paytax" in r["in_sets"]:
        r["tax_regime"] = "general"  # нет в наборе спецрежимов → общий режим
    r["result_tax"] = r["usn_tax"] if r["tax_regime"] in ("usn", "ausn") else r["profit_tax"]
    r["sources"] = {"paytax": "2025", "revexp": "2025", "sshr": "2025", "snr": "2026", "rsmp": "2026-11"}

url, key = os.environ["SUPABASE_URL"], os.environ["SUPABASE_SECRET_KEY"]
data = list(rows.values()); ok = 0
for i in range(0, len(data), 500):
    body = json.dumps(data[i:i + 500], ensure_ascii=False).encode()
    req = urllib.request.Request(f"{url}/rest/v1/company_fns?on_conflict=inn", data=body, method="POST",
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"})
    urllib.request.urlopen(req, timeout=120); ok += len(data[i:i + 500])
c = lambda f: sum(1 for r in data if f(r))
print(json.dumps({"записано_компаний": ok, "численность": c(lambda r: r["headcount"] is not None), "доходы": c(lambda r: r["income"] is not None),
    "налоги": c(lambda r: r["taxes"]), "налог_на_прибыль>0": c(lambda r: (r["profit_tax"] or 0) > 0), "налог_УСН>0": c(lambda r: (r["usn_tax"] or 0) > 0),
    "налог_с_результата>0": c(lambda r: (r["result_tax"] or 0) > 0), "взносы>0": c(lambda r: (r["insurance_total"] or 0) > 0),
    "режимы": {k: c(lambda r, k=k: r["tax_regime"] == k) for k in ("general", "usn", "ausn", "eshn", "srp")},
    "МСП": c(lambda r: r["msp_category"]), "регион": c(lambda r: r["region_code"]), "ОКВЭД": c(lambda r: r["okved_main"])}, ensure_ascii=False, indent=1))
