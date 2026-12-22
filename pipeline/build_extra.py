"""Ergänzt die Daten des Adress-Checks um aktuellere Gemeindewerte und die PLZ-Suche.

Läuft nach build.py und schreibt in denselben Ausgabeordner:
  gemeinden.json  bekommt je Gemeinde ew25 und ew24 (Einwohner 31.12.2025 und 31.12.2024,
                  beide fortgeschrieben auf Basis des Zensus 2022) und mr (Angebotsmieten je Jahr)
  plz.json        je Postleitzahl: Gemeinden mit Einwohneranteil, Mittelpunkt, Angebotsmieten

Eingaben
  --zensus     Ordner z22_data_100m (für die Einwohner je Rasterzelle)
  --gv         Gemeindeverzeichnis von destatis, z. B. 31122025_Auszug_GV.xlsx
  --gv-prev    Vorjahresausgabe, z. B. 31122024_Auszug_GV.xlsx (erste auf Zensus-2022-Basis;
               ältere Ausgaben beruhen auf dem Zensus 2011 und sind nicht vergleichbar)
  --redx       RWIGEOREDX_APRENT_V17_PUF_YEAR_ABS.xlsx (RWI-GEO-REDX, Angebotsmieten)
  --plz        PLZ-Flächen als GeoJSON (Eigenschaft "plz"), WGS84
  --out        Ausgabeordner (web/data)
"""
import argparse, json, sys
from pathlib import Path

import numpy as np
import pandas as pd

AB_JAHR = 2019  # Angebotsmieten ab diesem Jahr; das jüngste Jahr kommt aus der Datei


class FormatFehler(Exception):
    """Die Quelldatei hat einen anderen Aufbau als erwartet: lieber abbrechen als Falsches veröffentlichen."""


def read_gv(p: Path) -> dict:
    # Quelle: gv (Gemeindeverzeichnis, Auszug GV, Blatt 2: Satzart 60 = Gemeinde, Spalte 9 = Einwohner)
    d = pd.read_excel(p, sheet_name=1, header=None, skiprows=6, dtype=str)
    if d.shape[1] < 10 or not (d[0] == "60").any():
        raise FormatFehler(f"{p.name}: kein Gemeindeverzeichnis im erwarteten Aufbau (Satzart 60, mindestens 10 Spalten)")
    g = d[d[0] == "60"]
    ags = g[2] + g[3] + g[4] + g[6]
    ew = pd.to_numeric(g[9], errors="coerce")
    out = {a: int(e) for a, e in zip(ags, ew) if pd.notna(e)}
    if len(out) < 10000 or not 75e6 < sum(out.values()) < 90e6:
        raise FormatFehler(f"{p.name}: {len(out)} Gemeinden, {sum(out.values()):,} Einwohner, unplausibel")
    return out


def read_redx(p: Path, ganz: bool = False):
    # Quelle: redx (RWI-GEO-REDX, Angebotsmieten je m², Jahreswerte)
    names = pd.ExcelFile(p).sheet_names

    def sheet(name, key, width):
        if name not in names:
            raise FormatFehler(f"{p.name}: Blatt {name} fehlt (vorhanden: {', '.join(names)})")
        d = pd.read_excel(p, sheet_name=name)
        years = sorted(int(c[6:]) for c in d.columns if str(c).startswith("pindex") and str(c)[6:].isdigit() and int(c[6:]) >= AB_JAHR)
        need = [key, "pindex2022"] + ([] if years and years[-1] >= 2025 else ["pindex2025"])
        if missing := [c for c in need if c not in d.columns]:
            raise FormatFehler(f"{p.name}/{name}: Spalten fehlen: {', '.join(missing)}")
        d = d[pd.to_numeric(d[key], errors="coerce").notna()]  # Zeilen wie "Weighted Mean" raus
        d[key] = pd.to_numeric(d[key]).astype(int).astype(str).str.zfill(width)
        out = {}
        for _, r in d.iterrows():
            v = {str(y): (int(round(float(r[f"pindex{y}"]))) if ganz else round(float(r[f"pindex{y}"]), 2)) for y in years if pd.notna(r.get(f"pindex{y}"))}
            if v:
                out[r[key]] = v
        return out
    return (sheet("Munic_RegionEff_abs_yearly", "gid2019", 8),
            sheet("Distr_RegionEff_abs_yearly", "kid2019", 5),
            sheet("Zip_RegionEff_abs_yearly", "zipcodeid", 5))


def plz_index(zdir: Path, plzfile: Path, codes: list, out: Path):
    """Ordnet jede bewohnte Rasterzelle einer PLZ zu und zählt Einwohner je Gemeinde.
    Quelle: plz (Postleitzahlgebiete aus OpenStreetMap) und zensus22 (Einwohner je Zelle)."""
    from pyproj import Transformer
    from shapely import STRtree, points
    from shapely.geometry import shape

    gj = json.loads(plzfile.read_text())
    feats = [f for f in gj["features"] if f.get("geometry")]
    geoms = [shape(f["geometry"]) for f in feats]
    plz = [str(f["properties"]["plz"]).zfill(5) for f in feats]
    pop = pd.read_parquet(zdir / "population_0.parquet")
    tr = Transformer.from_crs(3035, 4326, always_xy=True)
    lon, lat = tr.transform(pop["x"].to_numpy(), pop["y"].to_numpy())
    tree = STRtree(geoms)
    pi, gi = tree.query(points(lon, lat), predicate="within")
    pop = pop.iloc[pi].assign(plz=np.array(plz)[gi])
    # Gemeinde je Zelle aus den Kacheln von build.py lesen wäre teuer; die Zuordnung steckt in tiles/*.csv
    cell_g = {}
    for f in (out / "tiles").glob("*.csv"):
        tx, ty = map(int, f.stem.split("_"))
        t = pd.read_csv(f, usecols=["cx", "cy", "g"])
        x = tx * 10000 + t["cx"] * 100 + 50
        y = ty * 10000 + t["cy"] * 100 + 50
        cell_g.update(zip(zip(x, y), t["g"]))
    pop["g"] = [cell_g.get((x, y), -1) for x, y in zip(pop["x"], pop["y"])]
    res = {}
    for p, d in pop.groupby("plz"):
        tot = d["value"].sum()
        if tot <= 0:
            continue
        gs = d[d["g"] >= 0].groupby("g")["value"].sum().sort_values(ascending=False)
        res[p] = {
            "c": [int((d["x"] * d["value"]).sum() / tot), int((d["y"] * d["value"]).sum() / tot)],
            "ew": int(tot),
            "g": [[int(g), round(float(v / tot), 3)] for g, v in gs.items() if v / tot >= 0.01],
        }
    print(f"{len(res)} PLZ zugeordnet", file=sys.stderr)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zensus", type=Path, help="nur nötig, wenn --plz neu zugeordnet wird")
    ap.add_argument("--gv", required=True, type=Path)
    ap.add_argument("--gv-prev", required=True, type=Path)
    ap.add_argument("--redx", required=True, type=Path)
    ap.add_argument("--redx-wohnung", type=Path, help="RWIGEOREDX_APPURC_..._YEAR_ABS.xlsx (Kaufpreise Eigentumswohnungen)")
    ap.add_argument("--redx-haus", type=Path, help="RWIGEOREDX_HOUPURC_..._YEAR_ABS.xlsx (Kaufpreise Häuser)")
    ap.add_argument("--plz", type=Path, help="ohne: bestehende plz.json behalten, nur Angebotsmieten erneuern")
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()

    G = json.loads((a.out / "gemeinden.json").read_text())
    ew25 = read_gv(a.gv)
    ew24 = read_gv(a.gv_prev)
    mun, dis, zips = read_redx(a.redx)
    # Kaufpreise je m² aus derselben Quelle (redx): kw = Eigentumswohnung, kh = Haus; Kreiswert mit Suffix k
    kauf = {k: read_redx(f, ganz=True) for k, f in (("kw", a.redx_wohnung), ("kh", a.redx_haus)) if f}
    hit_ew = hit_mr = 0
    kp = {}
    for code, g in zip(G["codes"], G["gem"]):
        for k in ("mr", "mrk", "ew25", "ew24", "kw", "kwk", "kh", "khk"):
            g.pop(k, None)
        for k, (km, kd, _) in kauf.items():
            if code in km:
                g[k] = km[code]
            elif code[:5] in kd:
                g[k + "k"] = 1; kp.setdefault(code[:5], {})[k] = kd[code[:5]]
        if code in ew25:
            g["ew25"] = ew25[code]; hit_ew += 1
            if code in ew24:
                g["ew24"] = ew24[code]
        if code in mun:
            g["mr"] = mun[code]; hit_mr += 1
        elif code[:5] in dis:
            g["mrk"] = 1  # Gemeinde zu klein: Wert des Kreises, einmal je Kreis in G["kp"]
            kp.setdefault(code[:5], {})["mr"] = dis[code[:5]]
    print(f"Einwohner 2025 für {hit_ew}, Gemeinde-Mietindex für {hit_mr} von {len(G['codes'])} Gemeinden", file=sys.stderr)
    G["kp"] = kp
    G["de_ew25"] = sum(ew25.values())
    G["de_ew24"] = sum(ew24.values())
    (a.out / "gemeinden.json").write_text(json.dumps(G, ensure_ascii=False, separators=(",", ":")))

    if a.plz:
        if not a.zensus:
            ap.error("--plz braucht --zensus")
        P = plz_index(a.zensus, a.plz, G["codes"], a.out)
    else:
        P = json.loads((a.out / "plz.json").read_text())
    for p, v in P.items():
        for k in ("mr", "kw", "kh"):
            v.pop(k, None)
        if p in zips:
            v["mr"] = zips[p]
        for k, (_, _, kz) in kauf.items():
            if p in kz:
                v[k] = kz[p]
    (a.out / "plz.json").write_text(json.dumps(P, separators=(",", ":")))


if __name__ == "__main__":
    main()
