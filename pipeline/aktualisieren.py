"""Neue Fassungen der Hauptdaten finden, laden und einbauen (Skill themenkompass-aktualitaet).

  python3 pipeline/aktualisieren.py --pruefen      # nur melden, Exit-Code 2 bei neuen Daten
  python3 pipeline/aktualisieren.py                # laden, bauen, gegen letzte Fassung prüfen

Hauptdaten: Gemeindeverzeichnis (destatis, jährlich) und RWI-GEO-REDX (Zenodo, etwa jährlich).
Originale landen unverändert in .cache/ mit Prüfsumme. Die PLZ-Zuordnung bleibt, weil sie den
Zensus braucht; nur die Angebotsmieten je PLZ werden erneuert.
"""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "docs/data"
CACHE = ROOT / ".cache"
GV_URL = ("https://www.destatis.de/DE/Themen/Laender-Regionen/Regionales/Gemeindeverzeichnis/"
          "Administrativ/Archiv/GVAuszugJ/3112{jahr}_Auszug_GV.xlsx?__blob=publicationFile")
UA = {"User-Agent": "adress-check-datenpruefung"}


def hole(url: str, ziel: Path | None = None, versuche: int = 4):
    for i in range(versuche):
        try:
            req = urllib.request.Request(url, headers=UA, method="GET")
            with urllib.request.urlopen(req, timeout=120) as r:
                if ziel is None:
                    return r.read()
                ziel.parent.mkdir(parents=True, exist_ok=True)
                with open(ziel, "wb") as f:
                    shutil.copyfileobj(r, f)
                return ziel
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code != 429 and e.code < 500:
                raise
        except urllib.error.URLError:
            pass
        time.sleep(5 * 2 ** i)
    raise RuntimeError(f"{url} nicht erreichbar")


def gibt_es(url: str) -> bool:
    try:
        req = urllib.request.Request(url, headers=UA, method="HEAD")
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status == 200 and "html" not in r.headers.get("Content-Type", "")
    except urllib.error.HTTPError:
        return False


def neueste_redx(konzept: int) -> dict:
    j = json.loads(hole(f"https://zenodo.org/api/records?q=conceptrecid:{konzept}&all_versions=true&sort=mostrecent&size=1"))
    return j["hits"]["hits"][0]


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pruefen", action="store_true", help="nur nach neuen Fassungen suchen")
    a = ap.parse_args()
    Q = json.loads((DATA / "quellen.json").read_text(encoding="utf-8"))
    q = Q["quellen"]
    neu = []
    gv_jahr = int(q["gv"]["stand"][:4]) + 1
    if gibt_es(GV_URL.format(jahr=gv_jahr)):
        neu.append(f"Gemeindeverzeichnis zum 31.12.{gv_jahr}")
    rec = neueste_redx(q["redx"]["zenodoKonzept"])
    if rec["id"] != q["redx"]["zenodoRecord"]:
        neu.append(f"RWI-GEO-REDX Version {rec['metadata'].get('version')} ({rec['metadata']['title']})")
    for n in neu:
        print("NEU:", n)
    if a.pruefen:
        sys.exit(2 if neu else 0)
    if not neu:
        print("Keine neuen Daten.")
        return

    # Laden: Originale unverändert in .cache/
    jahr = gv_jahr if neu and neu[0].startswith("Gemeindeverzeichnis") else gv_jahr - 1
    gv, gvp = CACHE / f"gv_{jahr}.xlsx", CACHE / f"gv_{jahr - 1}.xlsx"
    for j, p in [(jahr, gv), (jahr - 1, gvp)]:
        if not p.exists() and not hole(GV_URL.format(jahr=j), p):
            sys.exit(f"Gemeindeverzeichnis {j} nicht gefunden")
    f = next(x for x in rec["files"] if x["key"].endswith(".zip"))
    z = CACHE / f["key"]
    if not z.exists():
        hole(f["links"]["self"], z)
    teile = {}
    with zipfile.ZipFile(z) as zf:
        for art in ("APRENT", "APPURC", "HOUPURC"):
            name = next(n for n in zf.namelist() if re.search(rf"{art}_.*YEAR_ABS\.xlsx$", n))
            teile[art] = CACHE / Path(name).name
            teile[art].write_bytes(zf.read(name))
    (CACHE / "pruefsummen.txt").write_text("".join(f"{sha(p)}  {p.name}\n" for p in [gv, gvp, z, *teile.values()]))

    # Bauen in einer Kopie, prüfen gegen die letzte Fassung, erst dann übernehmen
    with tempfile.TemporaryDirectory() as t:
        alt = Path(t) / "alt"
        shutil.copytree(DATA, alt, ignore=shutil.ignore_patterns("tiles"))
        (alt / "tiles").symlink_to(DATA / "tiles")
        subprocess.run([sys.executable, str(ROOT / "pipeline/build_extra.py"), "--gv", str(gv), "--gv-prev", str(gvp),
                        "--redx", str(teile["APRENT"]), "--redx-wohnung", str(teile["APPURC"]),
                        "--redx-haus", str(teile["HOUPURC"]), "--out", str(DATA)], check=True)
        heute = date.today().isoformat()
        m = re.search(r"(\d{2})/(\d{4})", rec["metadata"]["title"])
        q["gv"].update(stand=f"{jahr}-12-31", abruf=heute)
        if m:
            q["redx"].update(stand=f"{m.group(2)}-{m.group(1)}-28", abruf=heute, zenodoRecord=rec["id"])
        (DATA / "quellen.json").write_text(json.dumps(Q, ensure_ascii=False, indent=2), encoding="utf-8")
        r = subprocess.run([sys.executable, str(ROOT / "pipeline/check.py"), "--alt", str(alt), "--neu", str(DATA)])
        if r.returncode:
            for x in ["gemeinden.json", "plz.json", "quellen.json"]:
                shutil.copy(alt / x, DATA / x)
            sys.exit("Prüfung gegen die letzte Fassung fehlgeschlagen, alte Daten wiederhergestellt.")
    print("Neue Daten eingebaut. Bitte Zitat und Lizenz in quellen.json prüfen (Version, Datum).")


if __name__ == "__main__":
    main()
