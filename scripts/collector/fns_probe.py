# Разведка открытых данных ФНС (только чтение базы).
# Скачивает набор, отбирает записи по ИНН из registry_companies,
# сохраняет их в out/<набор>.jsonl.gz (артефакт задачи) и печатает покрытие.
import gzip, json, os, re, sys, urllib.request, zipfile
import xml.etree.ElementTree as ET

SET = sys.argv[1]
DATASET = {
    "paytax": "7707329152-paytax",   # уплаченные налоги по видам
    "revexp": "7707329152-revexp",   # доходы и расходы по бухотчётности
    "sshr": "7707329152-sshr2019",   # среднесписочная численность
    "snr": "7707329152-snr",         # специальные налоговые режимы (УСН и др.)
    "rsmp": "7707329152-rsmp",       # реестр МСП: категория, ОКВЭД
}[SET]
UA = {"User-Agent": "Mozilla/5.0 (prcindex research; open data)"}


def get(url, timeout=60):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read()


def inns():
    url, key = os.environ["SUPABASE_URL"], os.environ["SUPABASE_SECRET_KEY"]
    out, off = set(), 0
    while True:
        req = urllib.request.Request(
            f"{url}/rest/v1/registry_companies?select=inn&order=inn&limit=1000&offset={off}",
            headers={"apikey": key, "Authorization": f"Bearer {key}"})
        rows = json.loads(urllib.request.urlopen(req, timeout=60).read())
        out.update(r["inn"] for r in rows)
        if len(rows) < 1000:
            return out
        off += 1000


def exists(url):
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, headers=UA, method="HEAD"), timeout=30)
        return r.status == 200
    except Exception:
        return False


def find_zip():
    # страницы nalog.gov.ru закрыты для серверов GitHub, а файлы на file.nalog.ru — нет:
    # перебираем возможные имена архивов от свежих к старым
    base = f"https://file.nalog.ru/opendata/{DATASET}/"
    structs = ["12052026", "10062025"] if SET == "rsmp" else ["20180110", "20230425", "20200408", "20190924", "20200410"]
    days = ["10"] if SET == "rsmp" else ["25", "01", "10", "15"]
    for y in (2026, 2025):
        for m in range(12, 0, -1):
            for d in days:
                date = f"{d}{m:02d}{y}" if SET == "rsmp" else f"{y}{m:02d}{d}"
                for s in structs:
                    u = f"{base}data-{date}-structure-{s}.zip"
                    if exists(u):
                        return u
    return find_zip_pages()


def find_zip_pages():
    pat = re.compile(rf"https?://file\.nalog\.ru/opendata/{re.escape(DATASET)}/data-(\d+)-structure-(\d+)\.zip")
    for page in (f"https://www.nalog.gov.ru/opendata/{DATASET}/",
                 f"https://www.nalog.gov.ru/opendata/{DATASET}/meta.csv",
                 f"https://www.nalog.gov.ru/rn77/opendata/{DATASET}/"):
        try:
            found = pat.findall(get(page).decode("utf-8", "ignore"))
            print("страница", page, "→ ссылок:", len(found))
            if found:
                d, s = max(found)
                return f"https://file.nalog.ru/opendata/{DATASET}/data-{d}-structure-{s}.zip"
        except Exception as e:
            print("страница", page, "→ ошибка:", e)
    return None


def to_dict(el):
    d = {"_": el.tag, **el.attrib}
    kids = [to_dict(k) for k in el]
    if kids:
        d["__"] = kids
    return d


def main():
    ours = inns()
    print("ИНН в базе:", len(ours))
    url = find_zip()
    print("архив:", url)
    if not url:
        sys.exit(1)
    os.system(f"curl -sSL --retry 3 -A 'Mozilla/5.0' -o data.zip '{url}'")
    print("размер архива, МБ:", round(os.path.getsize("data.zip") / 1e6))
    os.makedirs("out", exist_ok=True)
    hit, total, docs = set(), 0, 0
    sample = None
    with zipfile.ZipFile("data.zip") as z, gzip.open(f"out/{SET}.jsonl.gz", "wt", encoding="utf-8") as w:
        names = [n for n in z.namelist() if n.lower().endswith(".xml")]
        print("файлов XML:", len(names))
        for n in names:
            with z.open(n) as f:
                for _, el in ET.iterparse(f, events=("end",)):
                    if el.tag != "Документ":
                        continue
                    docs += 1
                    inn = None
                    for x in el.iter():
                        inn = x.attrib.get("ИННЮЛ") or inn
                        if inn:
                            break
                    if inn and inn in ours:
                        rec = to_dict(el)
                        w.write(json.dumps({"inn": inn, "doc": rec}, ensure_ascii=False) + "\n")
                        hit.add(inn)
                        total += 1
                        if sample is None:
                            sample = rec
                    el.clear()
    print(json.dumps({"набор": SET, "документов_в_наборе": docs, "наших_записей": total,
                      "наших_компаний": len(hit), "доля_базы_%": round(100 * len(hit) / len(ours), 1)},
                     ensure_ascii=False))
    # структура одной записи — без названий и ИНН, только теги и поля
    def shape(d):
        return {"тег": d["_"], "поля": [k for k in d if k not in ("_", "__")],
                "вложенные": [shape(k) for k in d.get("__", [])[:12]]}
    if sample:
        print("структура записи:", json.dumps(shape(sample), ensure_ascii=False))


main()
