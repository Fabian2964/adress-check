"""Ergebnisse gegen veröffentlichte amtliche Werte prüfen (Skill themenkompass-qualitaet)."""
import pytest


def anteil(h, k):
    return h[k] / sum(h.values()) * 100


def test_einwohner_deutschland(gemeinden):
    # Zensus 2022: 82,7 Millionen Einwohner
    # https://www.destatis.de/DE/Presse/Pressemitteilungen/Zensus2022-Pressemitteilungen/PM_zensus2022_44.html
    # Das Raster enthält nur zuordenbare Personen, deshalb etwas weniger.
    assert gemeinden["de"]["pop"] == pytest.approx(82.7e6, rel=0.01)


def test_nettokaltmiete_deutschland(gemeinden):
    # Zensus 2022: 7,34 Euro je m² über alle Haushalte
    # https://www.destatis.de/DE/Presse/Pressemitteilungen/2025/04/PD25_N016_12.html
    assert gemeinden["de"]["rent"] == pytest.approx(7.34, rel=0.02)


def test_heizung_deutschland(gemeinden):
    # Zensus 2022: Gas 56 %, Öl 19 %, Fernwärme 15 % der Wohnungen
    # https://www.destatis.de/DE/Presse/Pressemitteilungen/Zensus2022-Pressemitteilungen/PM_zenus2022_45.html
    h = gemeinden["de"]["heat"]
    assert anteil(h, "gas") == pytest.approx(56, abs=1.5)
    assert anteil(h, "oil") == pytest.approx(19, abs=1.5)
    assert anteil(h, "dist") == pytest.approx(15, abs=1.5)


def test_leerstand_ist_untergrenze(gemeinden):
    # Zensus 2022: 4,3 % Leerstand. Geheim gehaltene Zellen zählen bei uns als 0, der Wert muss darunter liegen.
    # https://www.destatis.de/DE/Presse/Pressemitteilungen/Zensus2022-Pressemitteilungen/PM_zenus2022_46.html
    assert 2.5 < gemeinden["de"]["vac"] < 4.3


def test_einwohner_2025_auf_zensusbasis(gemeinden):
    # Gemeindeverzeichnis 31.12.2025 ist auf Zensus-2022-Basis fortgeschrieben: zwischen 82 und 85 Mio.,
    # die Ausgaben auf Zensus-2011-Basis lagen bei über 84,3 Mio.
    assert 82e6 < gemeinden["de_ew25"] < 84.3e6
    assert abs(gemeinden["de_ew25"] / gemeinden["de_ew24"] - 1) < 0.01


def test_frankfurt_angebotsmiete_plausibel(gemeinden):
    i = gemeinden["codes"].index("06412000")
    g = gemeinden["gem"][i]
    assert g["name"] == "Frankfurt am Main"
    # Angebotsmieten liegen über den Bestandsmieten des Zensus
    assert g["mr"]["2025"] > g["rent"]
    assert 10 < g["mr"]["2025"] < 25


def test_kaufpreise_plausibel(gemeinden):
    i = gemeinden["codes"].index("06412000")
    g = gemeinden["gem"][i]
    # Angebotspreise Eigentumswohnung Frankfurt: mehrere Tausend Euro je m², Kreiswerte sind ausgelagert
    assert 3000 < g["kw"]["2025"] < 9000
    assert all(len(k) == 5 for k in gemeinden["kp"])
