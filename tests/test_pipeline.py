"""Pipeline mit fiktiven Beispieldaten, ohne Netz (Skill themenkompass-daten)."""
import json
import sys

import numpy as np
import pandas as pd
import pytest

from conftest import ROOT

sys.path.insert(0, str(ROOT / "pipeline"))
import build  # noqa: E402
import build_extra  # noqa: E402
import check  # noqa: E402


def zellen(**spalten):
    n = len(next(iter(spalten.values())))
    d = {c: [np.nan] * n for c in build.COLS}
    d.update(spalten)
    for k in build.HEAT + build.YEARS + build.AGES:
        d[k] = spalten.get(k, [0] * n)
    return pd.DataFrame(d)


def test_summarize_gewichtet_und_leerstand_als_untergrenze():
    d = zellen(x=[50, 150], y=[50, 50], pop=[100, 300], pop11=[90, np.nan], rent=[10.0, 6.0], rentn=[30, 10],
               vac=[10.0, np.nan], gas=[50, 50], hh=[50, 150], hhs=[2.0, 2.0])
    s = build.summarize(d)
    assert s["pop"] == 400
    assert s["rent"] == 9.0  # (10*30 + 6*10) / 40
    assert s["vac"] == 5.0   # geheime Zelle zählt als 0: (10*50 + 0*50) / 100
    assert s["pop11"] == 90 and s["pop22b"] == 100  # nur Zellen mit beiden Werten


def test_nachbarschaftsmiete_300m():
    d = zellen(x=[50, 150, 1050], y=[50, 50, 50], rent=[10.0, 8.0, 20.0], rentn=[10, 10, 10])
    r = build.neighbourhood_rent(d).set_index("x")
    assert r.loc[50, "nrent"] == 9.0   # Nachbarzelle 100 m entfernt zählt mit
    assert r.loc[1050, "nrent"] == 20.0  # 900 m entfernt: allein


def gv_datei(tmp_path, zeilen):
    rows = [[None] * 10 for _ in range(6)]
    for ags, ew in zeilen:
        r = [None] * 10
        r[0], r[2], r[3], r[4], r[6], r[9] = "60", ags[:2], ags[2], ags[3:5], ags[5:], ew
        rows.append(r)
    p = tmp_path / "gv.xlsx"
    with pd.ExcelWriter(p) as w:
        pd.DataFrame([["Info"]]).to_excel(w, sheet_name="Info", header=False, index=False)
        pd.DataFrame(rows).to_excel(w, sheet_name="GV", header=False, index=False)
    return p


def test_gv_lesen_und_unplausibles_abbrechen(tmp_path):
    viele = [(f"{i:08d}", 8000) for i in range(10200)]
    assert len(build_extra.read_gv(gv_datei(tmp_path, viele))) == 10200
    with pytest.raises(build_extra.FormatFehler):
        build_extra.read_gv(gv_datei(tmp_path, viele[:50]))


def test_redx_fehlende_spalte_bricht_ab(tmp_path):
    p = tmp_path / "redx.xlsx"
    with pd.ExcelWriter(p) as w:
        for name, key in [("Munic_RegionEff_abs_yearly", "gid2019"), ("Distr_RegionEff_abs_yearly", "kid2019"), ("Zip_RegionEff_abs_yearly", "zipcodeid")]:
            pd.DataFrame({key: [6412000], "pindex2025": [14.85]}).to_excel(w, sheet_name=name, index=False)
    with pytest.raises(build_extra.FormatFehler, match="Spalten fehlen"):
        build_extra.read_redx(p)


def daten(tmp_path, name, n_gem, n_plz, stand="2025-11-30"):
    d = tmp_path / name
    (d / "tiles").mkdir(parents=True)
    for i in range(3):
        (d / "tiles" / f"{i}_0.csv").write_text("cx,cy,g\n")
    G = {"codes": [f"{i:08d}" for i in range(n_gem)], "gem": [{"name": "X", "ew25": 100, "mr": {"2025": 9.0}} for _ in range(n_gem)], "de_ew25": 83e6}
    (d / "gemeinden.json").write_text(json.dumps(G))
    (d / "plz.json").write_text(json.dumps({f"{i:05d}": {"g": [[0, 1.0]]} for i in range(n_plz)}))
    (d / "quellen.json").write_text(json.dumps({"quellen": {"redx": {"stand": stand}}}))
    return d


def test_vergleich_mit_letzter_fassung(tmp_path):
    alt = daten(tmp_path, "alt", 1000, 800)
    assert check.vergleiche(alt, daten(tmp_path, "gut", 1000, 805)) == []
    assert check.vergleiche(alt, daten(tmp_path, "weniger", 900, 800))  # Anzahl eingebrochen
    assert check.vergleiche(alt, daten(tmp_path, "aelter", 1000, 800, stand="2024-11-30"))  # Stand älter
