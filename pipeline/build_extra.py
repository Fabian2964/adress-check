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

YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025]


def read_gv(p: Path) -> dict:
    d = pd.read_excel(p, sheet_name=1, header=None, skiprows=6, dtype=str)
    g = d[d[0] == "60"]
    ags = g[2] + g[3] + g[4] + g[6]
    ew = pd.to_numeric(g[9], errors="coerce")
    return {a: int(e) for a, e in zip(ags, ew) if pd.notna(e)}


def read_redx(p: Path):
    def sheet(name, key, width):
        d = pd.read_excel(p, sheet_name=name)
        d = d[pd.to_numeric(d[key], errors="coerce").notna()]  # Zeilen wie "Weighted Mean" raus
        d[key] = pd.to_numeric(d[key]).astype(int).astype(str).str.zfill(width)
        out = {}
        for _, r in d.iterrows():
            v = {str(y): round(float(r[f"pindex{y}"]), 2) for y in YEARS if pd.notna(r.get(f"pindex{y}"))}
            if v:
                out[r[key]] = v
        return out
    return (sheet("Munic_RegionEff_abs_yearly", "gid2019", 8),
            sheet("Distr_RegionEff_abs_yearly", "kid2019", 5),
            sheet("Zip_RegionEff_abs_yearly", "zipcodeid", 5))


def plz_index(zdir: Path, plzfile: Path, codes: list, out: Path):
    """Ordnet jede bewohnte Rasterzelle einer PLZ zu und zählt Einwohner je Gemeinde."""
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
    ap.add_argument("--zensus", required=True, type=Path)
    ap.add_argument("--gv", required=True, type=Path)
    ap.add_argument("--gv-prev", required=True, type=Path)
    ap.add_argument("--redx", required=True, type=Path)
    ap.add_argument("--plz", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()

    G = json.loads((a.out / "gemeinden.json").read_text())
    ew25 = read_gv(a.gv)
    ew24 = read_gv(a.gv_prev)
    mun, dis, zips = read_redx(a.redx)
    hit_ew = hit_mr = 0
    for code, g in zip(G["codes"], G["gem"]):
        if code in ew25:
            g["ew25"] = ew25[code]; hit_ew += 1
            if code in ew24:
                g["ew24"] = ew24[code]
        if code in mun:
            g["mr"] = mun[code]; hit_mr += 1
        elif code[:5] in dis:
            g["mr"] = dis[code[:5]]; g["mrk"] = 1  # Wert des Kreises, Gemeinde zu klein
    print(f"Einwohner 2025 für {hit_ew}, Gemeinde-Mietindex für {hit_mr} von {len(G['codes'])} Gemeinden", file=sys.stderr)
    G["de_ew25"] = sum(ew25.values())
    G["de_ew24"] = sum(ew24.values())
    (a.out / "gemeinden.json").write_text(json.dumps(G, ensure_ascii=False, separators=(",", ":")))

    P = plz_index(a.zensus, a.plz, G["codes"], a.out)
    for p, v in P.items():
        if p in zips:
            v["mr"] = zips[p]
    (a.out / "plz.json").write_text(json.dumps(P, separators=(",", ":")))


if __name__ == "__main__":
    main()
