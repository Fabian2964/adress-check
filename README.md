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

## Externe Dienste im Browser

- Adresssuche: [Photon](https://photon.komoot.io) (OpenStreetMap). Für Produktion eigenen Geocoder betreiben oder einen Vertrag abschließen.
- Karte: [OpenFreeMap](https://openfreemap.org), Stil Positron.

## Lizenzen der Daten

- Zensus 2022: © Statistische Ämter des Bundes und der Länder, Datenlizenz Deutschland – Namensnennung – Version 2.0
- Verwaltungsgrenzen: © GeoBasis-DE / BKG 2026
- Kartendaten: © OpenStreetMap-Mitwirkende (ODbL)

## Nächste Schritte

- Bodenrichtwerte (BORIS) für den Pilot Rhein-Main: Hessen stellt sie als Open Data bereit. Für München Lizenz mit dem Gutachterausschuss klären.
- Aktuelle Angebotsmieten als zweite Quelle, damit der Stand 2022 nicht allein steht.
- Paywall-Anbindung und Tracking der Abo-Abschlüsse.
