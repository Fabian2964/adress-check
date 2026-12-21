# Adress-Check: Wie wohnt meine Straße?

Leserprodukt-Prototyp: Adresse eingeben und sehen, wie in der direkten Nachbarschaft gewohnt wird.
Miete, Leerstand, Heizung, Baujahr, Eigentümerquote, Alter und Wohnfläche im Umkreis von 300 Metern,
im Vergleich zur Gemeinde, zum Bundesland und zu Deutschland. Dazu eine Karte mit jeder 100-Meter-Rasterzelle.

Konzept: Idee „Wie wohnt meine Straße? Der Adress-Check“ aus dem Datenradar.

## Starten

Die App ist eine statische Seite ohne Build-Schritt.

```bash
python3 -m http.server 8000 -d web
# dann http://localhost:8000 öffnen, z. B. http://localhost:8000/?adresse=Leopoldstraße%2050%2C%20München
```

Für eine Veröffentlichung reicht jedes statische Hosting (GitHub Pages, S3, CDN) mit dem Ordner `web/`.

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `web/index.html`, `web/style.css`, `web/app.js` | Die App (Vanilla JS, MapLibre GL, proj4) |
| `web/data/tiles/<tx>_<ty>.csv` | Zensus-Rasterzellen, je Kachel 10 × 10 km (EPSG:3035) |
| `web/data/gemeinden.json` | Vergleichswerte für 10.831 Gemeinden, alle Bundesländer und Deutschland |
| `pipeline/build.py` | Erzeugt die Daten aus den Rohdaten |

Die App lädt pro Adresse nur die ein bis vier Kacheln in der Nähe (meist 20 bis 150 KB komprimiert).

## Daten neu erzeugen

```bash
pip install -r pipeline/requirements.txt
# Zensus 2022, 100-m-Gitter, als Parquet (Spiegel der amtlichen CSV-Dateien)
git clone --depth 1 https://github.com/jslth/z22data /tmp/z22data
# Gemeindegrenzen VG250 (BKG) als GeoJSON
git clone --depth 1 --filter=blob:none --sparse https://github.com/MichaelKreil/verwaltungsgebiete /tmp/vg
git -C /tmp/vg sparse-checkout set data/2026-01-01
python3 pipeline/build.py --zensus /tmp/z22data/z22_data_100m \
  --gemeinden /tmp/vg/data/2026-01-01/5_gemeinden.geojson.br --out web/data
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
  --redx /tmp/redx/RWIGEOREDX_APRENT_V17_PUF_YEAR_ABS.xlsx --plz /tmp/plz-5stellig.geojson --out web/data
```

Laufzeit etwa zwei Minuten. Für die Produktion sollten die Rohdaten direkt von destatis.de bzw. zensus2022.de
und vom BKG bezogen werden; die Spiegel sind praktisch, aber nicht amtlich.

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
- Angebotsmieten: RWI (2025): RWI-GEO-REDX: Regional Real Estate Price Index for Germany, 2008-11/2025. Version: 17. RWI – Leibniz-Institut für Wirtschaftsforschung. doi:10.7807/immo:redx:puf:v17. Nutzung ohne Datennutzungsvertrag, aber mit Registrierung und Zitierpflicht; Veröffentlichungen dem FDZ Ruhr melden. Eine kommerzielle Nutzung (etwa hinter der Paywall) vorher mit dem FDZ Ruhr klären.

## Nächste Schritte

- Bodenrichtwerte (BORIS) für den Pilot Rhein-Main: Hessen stellt sie als Open Data bereit. Für München Lizenz mit dem Gutachterausschuss klären.
- GENESIS-Zugang (Regionaldatenbank) registrieren, um Wohnungsbestand und Baufertigstellungen je Gemeinde ab 2022 zu ergänzen.
- Paywall-Anbindung und Tracking der Abo-Abschlüsse.
