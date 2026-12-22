"""Belege und Aktualität (Skills themenkompass-qualitaet und themenkompass-aktualitaet)."""
import re
from datetime import date

from conftest import DOCS, ROOT

PFLICHT = ["name", "zitat", "url", "lizenz", "rolle", "stand", "abruf", "rhythmus", "maxAlterMonate", "pruefenBis"]


def monate_seit(d: str, heute: date) -> int:
    j, m, _ = map(int, d.split("-"))
    return (heute.year - j) * 12 + heute.month - m


def test_jede_quelle_vollstaendig(quellen):
    for k, q in quellen["quellen"].items():
        fehlt = [f for f in PFLICHT if f not in q]
        assert not fehlt, f"{k}: es fehlt {fehlt}"
        assert q["rolle"] in ("haupt", "ergaenzung"), k
        assert q["url"].startswith("https://"), k


def test_hauptdaten_nicht_zu_alt(quellen):
    heute = date.today()
    alt = [f"{k} ({q['stand']}, höchstens {q['maxAlterMonate']} Monate)" for k, q in quellen["quellen"].items()
           if q["rolle"] == "haupt" and q["maxAlterMonate"] and monate_seit(q["stand"], heute) > q["maxAlterMonate"]]
    assert not alt, "Hauptdaten zu alt, nicht veröffentlichen: " + ", ".join(alt)


def test_keine_ueberfaelligen_pruefungen(quellen):
    heute = date.today().isoformat()
    faellig = [k for k, q in quellen["quellen"].items() if q["pruefenBis"] < heute]
    faellig += [k for k, w in quellen["werte"].items() if w["pruefenBis"] < heute]
    assert not faellig, "Prüftermin überschritten, siehe docs/werte-aktualisieren.md: " + ", ".join(faellig)


def test_jede_zahl_hat_eine_quelle_und_jede_quelle_wird_genutzt(quellen):
    app = (DOCS / "app.js").read_text(encoding="utf-8")
    pipeline = "".join(p.read_text(encoding="utf-8") for p in (ROOT / "pipeline").glob("*.py"))
    genannt = set(re.findall(r'src: \[([^\]]+)\]', app))
    ids = {i.strip().strip('"') for g in genannt for i in g.split(",")}
    ids |= set(re.findall(r'\["(\w[\w-]*)"(?:, "[\w-]+")*\]\.map\(k => q\.quellen', app))
    unbekannt = ids - set(quellen["quellen"])
    assert not unbekannt, f"In app.js genannt, aber nicht in quellen.json: {unbekannt}"
    for k, w in quellen["werte"].items():
        assert w["quelle"] in quellen["quellen"], f"Wert {k} ohne gültige Quelle"
        assert f'W("{k}")' in app, f"Wert {k} wird auf der Seite nicht genutzt"
    genutzt = ids | {w["quelle"] for w in quellen["werte"].values()} | {k for k in quellen["quellen"] if f"Quelle: {k}" in pipeline or f"und {k}" in pipeline or f"aus {k}" in pipeline}
    ungenutzt = set(quellen["quellen"]) - genutzt
    assert not ungenutzt, f"Ungenutzte Quellen: {ungenutzt}"
