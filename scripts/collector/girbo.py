# Сбор бухотчётности из ГИР БО (bo.nalog.gov.ru): выручка (2110), валовая прибыль (2100), прибыль от продаж (2200),
# прибыль до налогообложения (2300), чистая прибыль (2400), активы (1600), капитал (1300) — по всем годам, тыс. руб.
# Пишет в company_fns: girbo {год: {...}}, revenue / net_profit / revenue_year (последний год), girbo_id, girbo_checked_at.
# Переменные: SUPABASE_URL, SUPABASE_SECRET_KEY, SHARD, SHARDS, MODE (missing | all), LIMIT
import json, os, time, urllib.request, urllib.error, datetime

URL, KEY = os.environ["SUPABASE_URL"], os.environ["SUPABASE_SECRET_KEY"]
SHARD, SHARDS = int(os.environ.get("SHARD", 0)), int(os.environ.get("SHARDS", 1))
MODE, LIMIT = os.environ.get("MODE", "missing"), int(os.environ.get("LIMIT") or 0)
H = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}
UA = {"User-Agent": "Mozilla/5.0 (prcindex research)", "Accept": "application/json"}

def db_get(path):
    return json.loads(urllib.request.urlopen(urllib.request.Request(f"{URL}/rest/v1/{path}", headers=H), timeout=60).read())

def db_upsert(rows):
    req = urllib.request.Request(f"{URL}/rest/v1/company_fns?on_conflict=inn", data=json.dumps(rows, ensure_ascii=False).encode(), method="POST",
        headers={**H, "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"})
    urllib.request.urlopen(req, timeout=120)

def get(url):
    for a in range(4):
        try:
            return json.loads(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40).read())
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504): time.sleep(5 * (a + 1)); continue
            raise
        except Exception:
            time.sleep(3 * (a + 1))
    raise RuntimeError("нет ответа")

# список: все ИНН реестра; для missing — кроме уже проверенных
inns, off = [], 0
while True:
    rows = db_get(f"registry_companies?select=inn&order=inn&limit=1000&offset={off}")
    inns += [r["inn"] for r in rows]
    if len(rows) < 1000: break
    off += 1000
done = set()
if MODE == "missing":
    off = 0
    while True:
        rows = db_get(f"company_fns?select=inn&girbo_checked_at=not.is.null&order=inn&limit=1000&offset={off}")
        done |= {r["inn"] for r in rows}
        if len(rows) < 1000: break
        off += 1000
todo = [i for k, i in enumerate(inns) if k % SHARDS == SHARD and i not in done]
if LIMIT: todo = todo[:LIMIT]
print(f"Часть {SHARD + 1}/{SHARDS}: компаний {len(todo)}")

KEYS = {"2110": "revenue", "2100": "gross_profit", "2200": "sales_profit", "2300": "pretax_profit", "2400": "net_profit"}
BKEYS = {"1600": "assets", "1300": "equity"}
st = {"found": 0, "with_revenue": 0, "not_found": 0, "errors": 0}
batch = []
now = lambda: datetime.datetime.utcnow().isoformat() + "Z"
for n, inn in enumerate(todo, 1):
    rec = {"inn": inn, "girbo_checked_at": now()}
    try:
        s = get(f"https://bo.nalog.gov.ru/advanced-search/organizations/search?query={inn}&page=0")
        hit = next((c for c in s.get("content") or [] if inn in (c.get("inn") or "")), None)
        if not hit:
            st["not_found"] += 1
        else:
            st["found"] += 1
            rec["girbo_id"] = str(hit["id"])
            years = {}
            for r in get(f"https://bo.nalog.gov.ru/nbo/organizations/{hit['id']}/bfo/") or []:
                y = r.get("period")
                corr = (r.get("typeCorrections") or [{}])[-1].get("correction") or {}
                fr, bal = corr.get("financialResult") or {}, corr.get("balance") or {}
                v = {name: fr.get(f"current{code}") for code, name in KEYS.items() if fr.get(f"current{code}") is not None}
                v.update({name: bal.get(f"current{code}") for code, name in BKEYS.items() if bal.get(f"current{code}") is not None})
                if y and v: years[str(y)] = v
            rec["girbo"] = years
            withrev = [y for y in sorted(years) if years[y].get("revenue") is not None]
            if withrev:
                last = withrev[-1]
                rec["revenue_year"] = int(last); rec["revenue"] = years[last]["revenue"]; rec["net_profit"] = years[last].get("net_profit")
                st["with_revenue"] += 1
    except Exception:
        st["errors"] += 1
        rec.pop("girbo_checked_at")  # не отмечаем — повторим в следующий раз
    if "girbo_checked_at" in rec:
        for k in ("girbo_id", "girbo", "revenue", "net_profit", "revenue_year"):
            rec.setdefault(k, None if k != "girbo" else {})
        batch.append(rec)
    if len(batch) >= 50:
        db_upsert(batch); batch = []
    if n % 500 == 0: print(f"{n}/{len(todo)}: {st}")
    time.sleep(0.6)
if batch: db_upsert(batch)
print(f"Итог части {SHARD + 1}: {st}")
