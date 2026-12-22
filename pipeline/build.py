"""Baut die Datendateien für den Adress-Check aus dem Zensus 2022 (100-m-Gitter).

Eingaben
  --zensus   Ordner mit den Parquet-Dateien aus github.com/jslth/z22data (z22_data_100m)
  --gemeinden  BKG-VG250-Gemeinden als GeoJSON (.geojson oder .geojson.br, WGS84),
               z. B. aus github.com/MichaelKreil/verwaltungsgebiete
Ausgabe
  --out      Ordner der Web-App (web/data): tiles/<tx>_<ty>.csv, gemeinden.json, meta.json

Jede Kachel deckt 10 x 10 km im Gitter ETRS89-LAEA (EPSG:3035) ab.
"""
import argparse, json, math, os, sys
from pathlib import Path

import numpy as np
import pandas as pd

TILE = 10_000  # Meter

# Merkmal -> (Datei, Spaltenname)
SINGLE = {
    "pop": "population_0",
    "age": "age_avg_0",
    "rent": "rent_avg_0",
    "rentn": "dwellings_0",           # Zahl der Wohnungen, auf die sich die Miete stützt
    "vac": "vacancies_0",             # Leerstandsquote in %
    "own": "owner_occupier_0",        # Eigentümerquote in %
    "spc": "inhabitant_space_0",      # Wohnfläche je Bewohner in m²
    "bld": "buildings_0",
    "hh": "households_0",
    "hhs": "household_size_avg_0",       # Personen je Haushalt
}
AGES = ["a1", "a2", "a3", "a4", "a5"]  # age_short_1..5: unter 18, 18-29, 30-49, 50-64, 65+
HEAT = ["gas", "oil", "wood", "bio", "hp", "elec", "coal", "dist", "none"]  # dwelling_heat_src_1..9
YEARS = ["y1", "y2", "y3", "y4", "y5", "y6", "y7", "y8"]  # building_constr_year_1..8
COLS = ["x", "y", "g", "pop", "pop11", "age", "rent", "rentn", "vac", "own", "spc", "bld", "hh", "hhs"] + HEAT + YEARS + AGES
NEAR = 300  # Radius der Nachbarschaft in Metern, wie in der App


def load(zdir: Path) -> pd.DataFrame:
    frames = []
    for key, f in SINGLE.items():
        frames.append(pd.read_parquet(zdir / f"{f}.parquet").set_index(["x", "y"])["value"].rename(key))
    for i, key in enumerate(HEAT, 1):
        frames.append(pd.read_parquet(zdir / f"dwelling_heat_src_{i}.parquet").set_index(["x", "y"])["value"].rename(key))
    for i, key in enumerate(YEARS, 1):
        frames.append(pd.read_parquet(zdir / f"building_constr_year_{i}.parquet").set_index(["x", "y"])["value"].rename(key))
    for i, key in enumerate(AGES, 1):
        frames.append(pd.read_parquet(zdir / f"age_short_{i}.parquet").set_index(["x", "y"])["value"].rename(key))
    # Einwohner 2011 auf demselben INSPIRE-Gitter, für den Wandel seit dem Zensus 2011
    z11 = zdir.parent / "z11_data_100m" / "population_0.parquet"
    if z11.exists():
        p11 = pd.read_parquet(z11, columns=["x", "y", "value"]).astype({"x": "int64", "y": "int64"})
        frames.append(p11.set_index(["x", "y"])["value"].rename("pop11"))
    df = pd.concat(frames, axis=1, join="outer")
    if "pop11" not in df:
        df["pop11"] = np.nan
    df = df.reset_index()
    print(f"{len(df):,} Gitterzellen geladen", file=sys.stderr)
    return df


def read_geojson(p: Path):
    raw = p.read_bytes()
    if p.suffix == ".br":
        import brotli
        raw = brotli.decompress(raw)
    return json.loads(raw)


def assign_gemeinden(df: pd.DataFrame, gj) -> tuple[np.ndarray, list]:
    # Quelle: vg250 (Gemeindegrenzen), Zellen aus zensus22 und zensus11
    from pyproj import Transformer
    from shapely import STRtree, points
    from shapely.geometry import shape

    feats = [f for f in gj["features"] if f["properties"].get("GF") == 4]  # nur Landflächen
    geoms = [shape(f["geometry"]) for f in feats]
    tr = Transformer.from_crs(3035, 4326, always_xy=True)
    lon, lat = tr.transform(df["x"].to_numpy(), df["y"].to_numpy())
    pts = points(lon, lat)
    tree = STRtree(geoms)
    pi, gi = tree.query(pts, predicate="within")
    idx = np.full(len(df), -1, dtype=np.int32)
    idx[pi] = gi
    miss = (idx < 0).sum()
    if miss:  # Zellen an Küste oder Grenze: nächste Gemeinde
        m = np.where(idx < 0)[0]
        idx[m] = tree.nearest(pts[m])
    print(f"Gemeinden zugeordnet, {miss:,} Zellen über Nachbarschaft", file=sys.stderr)
    return idx, feats


def wavg(v, w):
    m = v.notna() & w.notna() & (w > 0)
    return float((v[m] * w[m]).sum() / w[m].sum()) if m.any() else None


def summarize(d: pd.DataFrame) -> dict:
    dw = d[HEAT].sum(axis=1, min_count=1)
    both = d["pop"].notna() & d["pop11"].notna()
    out = {
        "pop": int(d["pop"].sum()),
        "rent": wavg(d["rent"], d["rentn"]),
        # Leerstand: Zellen ohne Wert haben keinen oder einen geheim gehaltenen Leerstand.
        # Fehlende Werte zählen deshalb als 0, das ergibt eine Untergrenze.
        "vac": wavg(d["vac"].fillna(0), dw),
        "own": wavg(d["own"], dw),
        "age": wavg(d["age"], d["pop"]),
        "spc": wavg(d["spc"], d["pop"]),
        "heat": {k: int(d[k].sum()) for k in HEAT},
        "years": {k: int(d[k].sum()) for k in YEARS},
        "ages": {k: int(d[k].sum()) for k in AGES},
        "hh": int(d["hh"].sum()),
        "hhs": wavg(d["hhs"], d["hh"]),
        # Wandel nur über Zellen, die 2011 und 2022 bewohnt waren und Werte haben
        "pop11": int(d.loc[both, "pop11"].sum()),
        "pop22b": int(d.loc[both, "pop"].sum()),
    }
    return {k: (round(v, 2) if isinstance(v, float) else v) for k, v in out.items()}


def neighbourhood_rent(df: pd.DataFrame) -> pd.DataFrame:
    """Miete im 300-m-Umkreis für jede Zelle mit Mietangabe, wie die App sie rechnet."""
    r = df.loc[df["rent"].notna() & (df["rentn"] > 0), ["x", "y", "rent", "rentn"]].copy()
    r["w"] = r["rent"] * r["rentn"]
    key = r.set_index(["x", "y"])[["w", "rentn"]]
    acc = None
    k = NEAR // 100
    for dx in range(-k, k + 1):
        for dy in range(-k, k + 1):
            if math.hypot(dx * 100, dy * 100) > NEAR:
                continue
            sh = key.copy()
            sh.index = pd.MultiIndex.from_arrays([sh.index.get_level_values(0) - dx * 100, sh.index.get_level_values(1) - dy * 100], names=["x", "y"])
            sh = sh.reindex(key.index)
            acc = sh.fillna(0) if acc is None else acc + sh.fillna(0)
    out = (acc["w"] / acc["rentn"]).rename("nrent").to_frame()
    out["nn"] = acc["rentn"]
    return out.reset_index()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zensus", required=True, type=Path)
    ap.add_argument("--gemeinden", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()

    df = load(a.zensus)
    gidx, feats = assign_gemeinden(df, read_geojson(a.gemeinden))
    df["g"] = gidx

    # Gemeinde-, Kreis-, Landes- und Bundeswerte
    props = [f["properties"] for f in feats]
    ags = np.array([p["AGS"] for p in props])
    df["ags"] = ags[gidx]
    gem = {}
    for code, d in df.groupby("ags", sort=False):
        p = props[int(d["g"].iloc[0])]
        gem[code] = {"name": p["GEN"], "bez": p.get("BEZ", ""), **summarize(d)}
    # Verteilung der Nachbarschaftsmieten je Gemeinde (5-%-Schritte), für den Rang in der App
    nr = neighbourhood_rent(df).merge(df[["x", "y", "ags"]], on=["x", "y"])
    nr = nr[nr["nn"] >= 10]
    qs = np.linspace(0, 1, 21)
    for code, d in nr.groupby("ags"):
        if len(d) >= 20 and code in gem:
            gem[code]["rq"] = [round(float(v), 2) for v in d["nrent"].quantile(qs)]
    kreise = {code: summarize(d) for code, d in df.groupby(df["ags"].str[:5], sort=False)}
    laender = {code: summarize(d) for code, d in df.groupby(df["ags"].str[:2], sort=False)}
    de = summarize(df)

    # Zellen nach Gemeinde-AGS statt Index ausgeben: kompakter Index über sortierte AGS
    codes = sorted(gem)
    pos = {c: i for i, c in enumerate(codes)}
    df["g"] = df["ags"].map(pos).astype(np.int32)

    out = a.out
    (out / "tiles").mkdir(parents=True, exist_ok=True)
    for old in (out / "tiles").glob("*.csv"):
        old.unlink()
    df["tx"] = (df["x"] // TILE).astype(int)
    df["ty"] = (df["y"] // TILE).astype(int)
    # Kompakte Schreibweise: x,y als Zellnummer innerhalb der Kachel (0..99)
    df["cx"] = ((df["x"] - df["tx"] * TILE) // 100).astype(int)
    df["cy"] = ((df["y"] - df["ty"] * TILE) // 100).astype(int)
    tcols = ["cx", "cy"] + COLS[2:]
    n = 0
    for (tx, ty), d in df.groupby(["tx", "ty"], sort=False):
        d = d[tcols]
        d.to_csv(out / "tiles" / f"{tx}_{ty}.csv", index=False, float_format="%.4g", na_rep="")
        n += 1
    print(f"{n} Kacheln geschrieben", file=sys.stderr)

    (out / "gemeinden.json").write_text(json.dumps({
        "codes": codes,
        "gem": [gem[c] for c in codes],
        "kreise": kreise,
        "laender": laender,
        "de": de,
    }, ensure_ascii=False, separators=(",", ":")))
    (out / "meta.json").write_text(json.dumps({
        "tile": TILE, "cell": 100, "crs": "EPSG:3035",
        "columns": tcols, "heat": HEAT, "years": YEARS,
        "source": "Zensus 2022, Statistische Ämter des Bundes und der Länder, Datenlizenz Deutschland – Namensnennung 2.0; Verwaltungsgrenzen © GeoBasis-DE / BKG 2026",
    }, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
