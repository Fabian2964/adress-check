# Adress-Check: Wie wohnt meine Straße?

Leserprodukt-Prototyp: Adresse oder Postleitzahl eingeben und sehen, was neue Mietwohnungen und
Eigentum kosten und wie die direkte Nachbarschaft wohnt: Miete, Leerstand, Heizung, Baujahr,
Eigentümerquote, Alter und Wohnfläche im Umkreis von 300 Metern, im Vergleich zu Gemeinde, Bundesland
und Deutschland. Dazu eine Karte mit jeder 100-Meter-Rasterzelle.

Konzept: Idee „Wie wohnt meine Straße? Der Adress-Check“ aus dem Datenradar. Gebaut nach den Skills
im Repository `themenkompass` (Wettbewerb, Daten, Aktualität, Design, Qualität).

## Starten

Die App ist eine statische Seite ohne Build-Schritt und ohne Server-Logik.

```bash
python3 -m http.server 8000 -d docs
# http://localhost:8000/?plz=60322 oder http://localhost:8000/?adresse=Leopoldstraße%2050%2C%20München
```

Veröffentlichung: GitHub Actions `pages.yml` stellt `docs/` nach bestandenen Tests von `main` auf
GitHub Pages (einmalig Settings → Pages → Source: GitHub Actions). Übergangsweise liegt eine Kopie
im Zweig `gh-pages`.

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `docs/index.html`, `docs/style.css`, `docs/app.js` | Die App, HTML/CSS/JS ohne Oberflächen-Bibliothek, Gestaltung nach Apples Human Interface Guidelines |
| `docs/laea.js` | Umrechnung WGS84 ↔ EPSG:3035 (LAEA) ohne Bibliothek, gegen proj4 auf Millimeter geprüft |
| `docs/vendor/maplibre-gl/` | MapLibre GL 4.7.1 (BSD-3), lokal statt CDN, CSP-Variante |
| `docs/data/quellen.json` | Jede Quelle mit Rolle, Stand, Abruf, Rhythmus, Höchstalter, Prüftermin; Erläuterungswerte mit Beleg |
| `docs/data/tiles/<tx>_<ty>.csv` | Zensus-Rasterzellen, je Kachel 10 × 10 km (EPSG:3035) |
| `docs/data/gemeinden.json` | Vergleichswerte für 10.841 Gemeinden, Länder und Deutschland, Einwohner 2024/2025, Angebotsmieten und Kaufpreise |
| `docs/data/plz.json` | je Postleitzahl: Gemeinden mit Einwohneranteil, Mittelpunkt, Angebotsmieten und Kaufpreise |
| `docs/werte-aktualisieren.md` | Ablauf zum Aktualisieren |
| `pipeline/build.py`, `pipeline/build_extra.py` | Erzeugen die Daten aus den Rohdaten |
| `pipeline/aktualisieren.py`, `pipeline/check.py` | Neue Fassungen finden und laden; gegen die letzte Fassung prüfen |
| `tests/` | Belege, amtliche Vergleichswerte, Pipeline mit fiktiven Daten, Browsertests |
| `recherche/` | Wettbewerb und mögliche Ergänzungen |

Die App lädt pro Adresse nur die Kacheln in der Nähe (meist 20 bis 150 KB komprimiert).

## Quellen

| Quelle | Rolle | Art, Format | Umfang | Rhythmus | Lizenz | Bekannte Lücken |
| --- | --- | --- | --- | --- | --- | --- |
| RWI-GEO-REDX V17 (Zenodo) | Hauptdaten | Excel, Jahreswerte je Gemeinde, Kreis, PLZ | Angebotsmieten, Kaufpreise Wohnung und Haus, 2008 bis 11/2025 | etwa jährlich | Registrierung, Zitat, Meldung an FDZ Ruhr; kommerziell klären | nur Gebiete mit genug Inseraten (sonst Kreiswert), Angebots- statt Vertragspreise |
| Gemeindeverzeichnis destatis | Hauptdaten | Excel, je Gemeinde | Einwohner 31.12.2024 und 31.12.2025 | jährlich (Herbst) | dl-de/by-2-0 | ältere Ausgaben auf Zensus-2011-Basis, nicht vergleichbar |
| Zensus 2022, 100-m-Gitter | Ergänzung (sichtbarer Stand Mai 2022) | Parquet-Spiegel der amtlichen CSV | 3,4 Mio. Zellen, Miete, Leerstand, Heizung, Baujahr, Alter u. a. | etwa alle 10 Jahre | dl-de/by-2-0 | Geheimhaltung kleiner Fallzahlen |
| Zensus 2011, 100-m-Gitter | Ergänzung | Parquet | Einwohner | abgeschlossen | dl-de/by-2-0 | nur Einwohner |
| VG250 (BKG) | Ergänzung | GeoJSON-Spiegel | Gemeindegrenzen 1.1.2026 | jährlich | dl-de/by-2-0 | – |
| PLZ-Gebiete (OSM) | Ergänzung | GeoJSON | 8.177 Gebiete | laufend | ODbL | PLZ ohne Einwohner fehlen |

Die Seite zeigt den Stand der Hauptdaten an und warnt selbst, wenn sie älter sind als in
`quellen.json` erlaubt. Ein Test bricht dann ab, die Veröffentlichung unterbleibt.

**Reihenfolge der Aussagen:** Vorn stehen die neuesten Daten (Angebotsmieten, Einwohner), der Zensus
ergänzt mit dem Hinweis „Zensus · Mai 2022“. Umschalten: `NEW_FIRST` in `docs/app.js`.

## Daten neu erzeugen

```bash
pip install -r pipeline/requirements.txt
# Zensus 2022, 100-m-Gitter, als Parquet (Spiegel der amtlichen CSV-Dateien)
git clone --depth 1 https://github.com/jslth/z22data /tmp/z22data
# Gemeindegrenzen VG250 (BKG) als GeoJSON
git clone --depth 1 --filter=blob:none --sparse https://github.com/MichaelKreil/verwaltungsgebiete /tmp/vg
git -C /tmp/vg sparse-checkout set data/2026-01-01
python3 pipeline/build.py --zensus /tmp/z22data/z22_data_100m \
  --gemeinden /tmp/vg/data/2026-01-01/5_gemeinden.geojson.br --out docs/data
```

Danach die neueren Daten und die PLZ-Zuordnung ergänzen (muss nach jedem Lauf von `build.py` wiederholt werden,
weil `build_extra.py` die `gemeinden.json` erweitert):

```bash
# Gemeindeverzeichnis 31.12.2025 und 31.12.2024 (destatis, Auszug GV, xlsx)
GV=https://www.destatis.de/DE/Themen/Laender-Regionen/Regionales/Gemeindeverzeichnis/Administrativ/Archiv/GVAuszugJ
curl -o /tmp/gv25.xlsx "$GV/31122025_Auszug_GV.xlsx?__blob=publicationFile"
curl -o /tmp/gv24.xlsx "$GV/31122024_Auszug_GV.xlsx?__blob=publicationFile"
# RWI-GEO-REDX V17 (Zenodo-Datensatz 22654875), daraus RWIGEOREDX_APRENT_V17_PUF_YEAR_ABS.xlsx
# PLZ-Flächen (OSM-basiert): github.com/B-Stefan/de_postal_codes, data/plz-5stellig.geojson
python3 pipeline/build_extra.py --zensus /tmp/z22data/z22_data_100m --gv /tmp/gv25.xlsx --gv-prev /tmp/gv24.xlsx \
  --redx /tmp/redx/RWIGEOREDX_APRENT_V17_PUF_YEAR_ABS.xlsx \
  --redx-wohnung /tmp/redx/RWIGEOREDX_APPURC_V17_PUF_YEAR_ABS.xlsx --redx-haus /tmp/redx/RWIGEOREDX_HOUPURC_V17_PUF_YEAR_ABS.xlsx \
  --plz /tmp/plz-5stellig.geojson --out docs/data
# Ohne --zensus/--plz bleibt die PLZ-Zuordnung, nur Einwohner, Mieten und Kaufpreise werden erneuert.
```

Laufzeit etwa zwei Minuten. Für die Produktion sollten die Rohdaten direkt von destatis.de bzw. zensus2022.de
und vom BKG bezogen werden; die Spiegel sind praktisch, aber nicht amtlich.

## Tests

```bash
pip install -r requirements-dev.txt && npm install && python -m playwright install chromium webkit
python -m pytest -q tests          # Daten, Belege, amtliche Vergleichswerte, Pipeline, Browser
```

Die Browsertests laufen ohne Netz (Adresssuche und Kacheln werden ersetzt) und prüfen Barrierefreiheit
mit axe (WCAG 2.2 AA) in hell und dunkel, Tastaturbedienung, 320 Pixel Breite, die gekürzte
Gemeindeliste, die Warnung bei alten Daten und dass beim Start keine fremden Server angefragt werden.
In GitHub Actions laufen sie in Chromium und WebKit.

## Datenschutz

Kein Server, keine Cookies, keine Statistik. Postleitzahlen werden nur im Browser ausgewertet. Eine
eingegebene Adresse geht zur Ortsbestimmung an Photon (komoot), die Karte lädt Kacheln von
OpenFreeMap; die Inhaltsrichtlinie der Seite lässt nur diese beiden Verbindungen zu. Eingebettet als
iframe meldet die Seite nur ihre Höhe (`postMessage` mit `type: "adress-check:height"`).

## Methodik und Grenzen

- **Nachbarschaft** = alle Rasterzellen, deren Mittelpunkt höchstens 300 m von der Adresse entfernt ist. Wohnen dort weniger als 300 Menschen oder gibt es weniger als 10 Mietwohnungen mit Angabe, wächst der Umkreis auf 500 m und dann 1 km.
- **Rang** („teurer als 93 % der Nachbarschaften“): Die Pipeline berechnet für jede Zelle mit Mietangabe die Miete im 300-m-Umkreis und speichert je Gemeinde die 5-%-Quantile (`rq` in `gemeinden.json`, nur Gemeinden mit mindestens 20 solchen Zellen).
- **Wandel seit 2011**: Einwohner 2022 gegen 2011, nur über Zellen, die in beiden Zensus-Runden Werte haben (Zensus 2011, 100-m-Gitter, gleiche INSPIRE-Zellen).
- **Haushalte und Altersgruppen**: Zahl der Haushalte, Personen je Haushalt, Einwohner nach fünf Altersgruppen.
- **Miete**: durchschnittliche Nettokaltmiete je m², gewichtet mit der Zahl der Mietwohnungen je Zelle. Bestandsmieten, Stichtag 15. Mai 2022.
- **Leerstand**: Zellen ohne Wert sind geheim gehalten oder ohne Leerstand und zählen als 0. Der Wert ist eine Untergrenze (Deutschland 3,1 % statt amtlich 4,3 %). Vergleiche innerhalb der App sind konsistent.
- **Eigentümerquote** wird aus Zellwerten gemittelt und liegt bundesweit über der amtlichen Quote, weil Zellen mit wenigen Wohnungen fehlen. Die App zeigt sie deshalb nur im Vergleich Nachbarschaft gegen Gemeinde.
- **Heizung**: Wohnungen nach Energieträger. **Baujahr**: Wohngebäude nach Baujahresklasse.
- Gemeinde einer Zelle per Punkt-in-Polygon (VG250, Stand 1. 1. 2026).
- **Seit 2022**: Einwohner Ende 2025 aus dem Gemeindeverzeichnis, verglichen mit Ende 2024. Erst diese beiden Ausgaben sind auf Zensus-2022-Basis fortgeschrieben; ältere beruhen auf dem Zensus 2011 (Deutschland Ende 2022: 84,4 statt 82,7 Mio.) und sind nicht vergleichbar. Der Rastersummen-Wert vom Mai 2022 ist für kleine Gemeinden zu ungenau für einen Vergleich.
- **Angebotsmieten**: RWI-GEO-REDX, qualitätsbereinigte Angebotsmieten je m² aus Inseraten (ImmoScout24), Jahreswerte 2019–2025, je Gemeinde, Postleitzahl und Kreis; nur Gebiete mit mindestens 50 Inseraten. Hat eine Gemeinde keinen eigenen Wert, gilt der des Kreises (`mrk: 1`).
- **PLZ-Suche**: Eine Postleitzahl wird den Gemeinden zugeordnet, in denen ihre Einwohner laut Zensus-Raster leben (Anteil ≥ 1 %). Bei mehreren Gemeinden fragt die App nach. Neuere Zahlen zu Leerstand, Heizung, Wohnungsbestand oder Neubau je Gemeinde gibt es in der Regionaldatenbank nur mit registriertem Zugang (GENESIS-Webservice).

## Externe Dienste im Browser

- Adresssuche: [Photon](https://photon.komoot.io) (OpenStreetMap). Für Produktion eigenen Geocoder betreiben oder einen Vertrag abschließen.
- Karte: [OpenFreeMap](https://openfreemap.org), Stil Positron.

## Lizenzen der Daten

- Zensus 2022: © Statistische Ämter des Bundes und der Länder, Datenlizenz Deutschland – Namensnennung – Version 2.0
- Verwaltungsgrenzen: © GeoBasis-DE / BKG 2026
- Kartendaten und Postleitzahlgebiete: © OpenStreetMap-Mitwirkende (ODbL)
- Gemeindeverzeichnis: © Statistisches Bundesamt (Destatis), Datenlizenz Deutschland – Namensnennung – Version 2.0
- Angebotsmieten und Kaufpreise: RWI (2025): RWI-GEO-REDX: Regional Real Estate Price Index for Germany, 2008-11/2025. Version: 17. RWI – Leibniz-Institut für Wirtschaftsforschung. doi:10.7807/immo:redx:puf:v17. Nutzung ohne Datennutzungsvertrag, aber mit Registrierung und Zitierpflicht; Veröffentlichungen dem FDZ Ruhr melden. Eine kommerzielle Nutzung (etwa hinter der Paywall) vorher mit dem FDZ Ruhr klären.

## Offene Punkte vor einer Veröffentlichung

- RWI-GEO-REDX: kommerzielle Nutzung hinter der Paywall mit dem FDZ Ruhr klären; Veröffentlichung dort melden.
- Pages-Quelle auf „GitHub Actions“ umstellen und `main` als Veröffentlichungszweig nutzen (bisher Zweig `gh-pages`).
- Adresssuche (Photon) und Kacheln (OpenFreeMap) sind fremde Dienste; für die Produktion eigene Instanzen oder Verträge prüfen.
- Leerstand ist eine Untergrenze, die Eigentümerquote überschätzt; beides steht in der Methodik.

## Nächste Schritte

- Grundsteuer-Hebesätze nach der Reform 2025 je Gemeinde (destatis Realsteuervergleich), siehe `recherche/ergaenzungen.md`.

- Bodenrichtwerte (BORIS) für den Pilot Rhein-Main: Hessen stellt sie als Open Data bereit. Für München Lizenz mit dem Gutachterausschuss klären.
- GENESIS-Zugang (Regionaldatenbank) registrieren, um Wohnungsbestand und Baufertigstellungen je Gemeinde ab 2022 zu ergänzen.
- Hitzetage je Adresse (DWD, 1-km-Raster).
- Paywall-Anbindung; Messung der Abo-Abschlüsse nur serverseitig beim Verlag, nicht in der Seite.
