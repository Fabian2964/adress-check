# Werte und Daten aktualisieren

Alle Quellen stehen mit Rolle, Stand, Abrufdatum, Rhythmus, höchstem Alter und Prüftermin in
`docs/data/quellen.json`. Die Seite liest die Datei, zeigt den Datenstand an und warnt selbst, wenn
Hauptdaten älter sind als erlaubt oder ein Prüftermin überschritten ist.

## Automatisch (monatlich, GitHub Actions `daten.yml`)

1. `pipeline/aktualisieren.py` sucht eine neue Ausgabe des Gemeindeverzeichnisses (destatis, jährlich
   im Herbst) und eine neue Version von RWI-GEO-REDX auf Zenodo.
2. Gibt es eine, lädt das Skript die Originale nach `.cache/` (mit Prüfsummen), baut
   `gemeinden.json` und `plz.json` neu und vergleicht mit der letzten Fassung (`pipeline/check.py`:
   Anzahlen dürfen nicht einbrechen, kein Stand darf älter werden). Schlägt das fehl, bleiben die alten Daten.
3. Die Tests laufen, dann öffnet der Lauf einen Pull Request. Nach dem Zusammenführen auf `main`
   veröffentlicht `pages.yml` die Seite, aber nur, wenn alle Tests bestehen.
4. Scheitert etwas (auch ein überfälliger Prüftermin), legt der Lauf ein Issue an.

## Von Hand

- **Prüftermine** (`pruefenBis`) in `quellen.json`: Quelle öffnen, Wert vergleichen, Datum vorrücken.
  Das gilt besonders für den CO₂-Preis (`co2`, `werte.co2Korridor`, `werte.ets2Start`).
- **Neue REDX-Version:** Zitat in `quellen.json` anpassen (Version, Zeitraum), Lizenzbedingungen auf
  Zenodo lesen. Kommerzielle Nutzung vorab mit dem FDZ Ruhr klären.
- **Zensus:** Ein neues 100-m-Raster gibt es erst mit dem nächsten Zensus (geplant 2031). Dann
  `pipeline/build.py` und danach `pipeline/build_extra.py --zensus … --plz …` laufen lassen.
- **Postleitzahlgebiete:** selten nötig; `build_extra.py` mit `--zensus` und `--plz` neu zuordnen.

Danach immer: `python -m pytest -q tests` (Browsertests brauchen `npm install` und
`python -m playwright install chromium webkit`).
