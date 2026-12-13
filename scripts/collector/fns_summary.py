# Сводка по отобранным записям ФНС (только чтение). Печатает агрегаты, без данных отдельных компаний.
import collections, gzip, json, os, statistics, urllib.request

def load(name):
    out = {}
    p = f"art/fns-{name}/{name}.jsonl.gz"
    if os.path.exists(p):
        for line in gzip.open(p, "rt", encoding="utf-8"):
            r = json.loads(line); out[r["inn"]] = r["doc"]
    return out

def kids(d, tag):
    return [k for k in d.get("__", []) if k["_"] == tag]

def num(x):
    try: return float(x)
    except Exception: return None

url, key = os.environ["SUPABASE_URL"], os.environ["SUPABASE_SECRET_KEY"]
db, off = {}, 0
while True:
    req = urllib.request.Request(f"{url}/rest/v1/registry_companies?select=inn,website,logo_status&order=inn&limit=1000&offset={off}",
                                 headers={"apikey": key, "Authorization": f"Bearer {key}"})
    rows = json.loads(urllib.request.urlopen(req, timeout=60).read())
    for r in rows: db[r["inn"]] = r
    if len(rows) < 1000: break
    off += 1000
N = len(db)
pay, rev, ssh, snr, msp = (load(x) for x in ("paytax", "revexp", "sshr", "snr", "rsmp"))
pct = lambda n: f"{n} ({round(100*n/N,1)}%)"
med = lambda xs: round(statistics.median(xs)) if xs else None

# налоги
tax_freq, profit = collections.Counter(), {}
for inn, d in pay.items():
    for t in kids(d, "СвУплСумНал"):
        nm = t.get("НаимНалог", ""); tax_freq[nm] += 1
        if "прибыль" in nm.lower():
            profit[inn] = profit.get(inn, 0) + (num(t.get("СумУплНал")) or 0)
profit_pos = {i for i, v in profit.items() if v > 0}

# доходы
income = {i: num(kids(d, "СведДохРасх")[0].get("СумДоход")) for i, d in rev.items() if kids(d, "СведДохРасх")}
inc_pos = {i for i, v in income.items() if v and v > 0}

# численность
heads = {i: num(kids(d, "СведССЧР")[0].get("КолРаб")) for i, d in ssh.items() if kids(d, "СведССЧР")}
hb = collections.Counter()
for v in heads.values():
    hb["0" if not v else "1–15" if v <= 15 else "16–100" if v <= 100 else "101–250" if v <= 250 else "251–1000" if v <= 1000 else "1000+"] += 1

# спецрежимы
usn = {i for i, d in snr.items() for k in kids(d, "СведСНР") if k.get("ПризнУСН") == "1" or k.get("ПризнАУСН") == "1"}

# МСП и ОКВЭД
cat, okved_main, okved_any = collections.Counter(), collections.Counter(), 0
for d in msp.values():
    cat[{"1": "микро", "2": "малое", "3": "среднее"}.get(d.get("КатСубМСП"), d.get("КатСубМСП"))] += 1
    sv = kids(d, "СвОКВЭД")
    if sv:
        o = kids(sv[0], "СвОКВЭДОсн")
        if o:
            okved_any += 1; okved_main[o[0].get("КодОКВЭД", "")[:5]] += 1

ready = {i for i, r in db.items() if r.get("logo_status") == "ready"}
site = {i for i, r in db.items() if r.get("website")}
core = set(heads) & set(income) & set(pay)

print(json.dumps({
  "всего_в_базе": N,
  "численность_есть": pct(len(heads)), "численность_по_группам": dict(hb),
  "доходы_есть": pct(len(income)), "доход_больше_нуля": pct(len(inc_pos)),
  "медиана_дохода_руб": med([v for v in income.values() if v]),
  "налоги_есть": pct(len(pay)),
  "налог_на_прибыль_уплачен_больше_нуля": pct(len(profit_pos)),
  "на_УСН_или_АУСН_налога_на_прибыль_нет": pct(len(usn)),
  "в_реестре_МСП": pct(len(msp)), "категории_МСП": dict(cat),
  "не_в_реестре_МСП_(крупные_или_исключённые)": pct(N - len(msp)),
  "ОКВЭД_основной_есть": pct(okved_any),
  "топ_основных_ОКВЭД": okved_main.most_common(12),
  "все_три_финансовых_показателя": pct(len(core)),
  "все_три_и_сайт": pct(len(core & site)),
  "все_три_и_подтверждённый_логотип": pct(len(core & ready)),
  "налог_на_прибыль_и_подтверждённый_логотип": pct(len(profit_pos & ready)),
  "виды_налогов_(сколько_компаний_платили)": tax_freq.most_common(15),
}, ensure_ascii=False, indent=1))
