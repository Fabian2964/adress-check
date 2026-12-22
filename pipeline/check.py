"""Neue Daten gegen die letzte veröffentlichte Fassung prüfen, bevor sie live gehen.

  python3 pipeline/check.py --alt <Ordner der letzten Fassung> --neu docs/data

Bricht mit Exit-Code 1 ab, wenn Anzahlen einbrechen, Werte fehlen oder ein Stand älter wird.
"""
import argparse
import json
import sys
from pathlib import Path

GRENZE = 0.02  # höchstens 2 % weniger Einträge


def zahlen(d: Path) -> dict:
    G = json.loads((d / "gemeinden.json").read_text())
    P = json.loads((d / "plz.json").read_text())
    return {
        "Gemeinden": len(G["codes"]),
        "Gemeinden mit Einwohnern 2025": sum("ew25" in g for g in G["gem"]),
        "Gemeinden mit Angebotsmiete": sum("mr" in g or "mrk" in g for g in G["gem"]),
        "Postleitzahlen": len(P),
        "Kacheln": len(list((d / "tiles").glob("*.csv"))),
    }


def vergleiche(alt: Path, neu: Path) -> list[str]:
    fehler = []
    a, n = zahlen(alt), zahlen(neu)
    for k in a:
        if n[k] < a[k] * (1 - GRENZE):
            fehler.append(f"{k}: {n[k]} statt bisher {a[k]}")
    qa = json.loads((alt / "quellen.json").read_text())["quellen"]
    qn = json.loads((neu / "quellen.json").read_text())["quellen"]
    for k, v in qa.items():
        if k in qn and qn[k]["stand"] < v["stand"]:
            fehler.append(f"Quelle {k}: Stand {qn[k]['stand']} älter als bisher {v['stand']}")
    return fehler


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--alt", required=True, type=Path)
    ap.add_argument("--neu", required=True, type=Path)
    a = ap.parse_args()
    f = vergleiche(a.alt, a.neu)
    for x in f:
        print("FEHLER:", x, file=sys.stderr)
    sys.exit(1 if f else 0)
