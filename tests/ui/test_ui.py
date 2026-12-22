"""Bedienung im Browser (Skill themenkompass-qualitaet): Barrierefreiheit mit axe (WCAG 2.2 AA)
in hell und dunkel, Tastatur, 320 Pixel Breite, Chromium und WebKit. Ohne Netz: Adresssuche und
Kartenkacheln werden durch fiktive Antworten ersetzt."""
import functools
import http.server
import json
import os
import threading
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
AXE = next((p for p in [ROOT / "node_modules/axe-core/axe.min.js", Path(os.environ.get("AXE_JS", "/nonexistent"))] if p.exists()), None)
PHOTON = {"features": [{"geometry": {"coordinates": [8.6765, 50.1290]}, "properties": {
    "countrycode": "DE", "street": "Eschersheimer Landstraße", "housenumber": "100", "postcode": "60322", "city": "Frankfurt am Main", "osm_key": "place"}}]}
STYLE = {"version": 8, "sources": {}, "layers": [{"id": "bg", "type": "background", "paint": {"background-color": "#eef0f2"}}]}


@pytest.fixture(scope="session")
def server():
    class Leise(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    h = functools.partial(Leise, directory=str(DOCS))
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{s.server_address[1]}"
    s.shutdown()


def engines():
    out = ["chromium"]
    if os.environ.get("CI") or os.environ.get("WEBKIT"):
        out.append("webkit")
    return out


@pytest.fixture(scope="session", params=engines())
def browser(request):
    with sync_playwright() as p:
        kw = {}
        if request.param == "chromium" and Path("/opt/pw-browsers").exists() and not os.environ.get("CI"):
            kw["executable_path"] = "/usr/bin/google-chrome" if Path("/usr/bin/google-chrome").exists() else None
        b = getattr(p, request.param).launch(**{k: v for k, v in kw.items() if v})
        yield b
        b.close()


def page(browser, server, width=390, dark=False, path="/"):
    # bypass_csp nur, damit axe eingeschleust werden kann; die Inhaltsrichtlinie prüft ein eigener Test
    pg = browser.new_page(viewport={"width": width, "height": 844}, color_scheme="dark" if dark else "light", bypass_csp=True)
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.route("**/photon.komoot.io/**", lambda r: r.fulfill(json=PHOTON))
    pg.route("**/tiles.openfreemap.org/**", lambda r: r.fulfill(json=STYLE))
    pg.errors = errors
    pg.goto(server + path)
    return pg


def axe(pg):
    if not AXE:
        pytest.skip("axe-core fehlt (npm ci)")
    # Einblend-Animationen abwarten, sonst misst axe Mischfarben (in WebKit beobachtet)
    pg.evaluate("Promise.all(document.getAnimations().map(a => a.finished))")
    pg.add_script_tag(path=str(AXE))
    res = pg.evaluate("""() => axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},
                         rules: {'region': {enabled: false}}})""")
    return [f"{v['id']} ({v['impact']}): {[(n['target'], n.get('any', [{}])[0].get('message', '')[:90]) for n in v['nodes'][:3]]}" for v in res["violations"] if v["impact"] in ("serious", "critical")]


@pytest.mark.parametrize("dark", [False, True], ids=["hell", "dunkel"])
def test_barrierefreiheit_start_und_ergebnis(browser, server, dark):
    pg = page(browser, server, dark=dark)
    assert axe(pg) == []
    pg.goto(server + "/?plz=60322")
    pg.wait_for_selector("#cards .card")
    pg.wait_for_timeout(500)
    assert axe(pg) == []
    assert pg.errors == []


def test_tastatur_plz_bis_ergebnis(browser, server):
    pg = page(browser, server, width=1280)
    pg.keyboard.press("Tab")
    for _ in range(5):
        if pg.evaluate("document.activeElement.id") == "q":
            break
        pg.keyboard.press("Tab")
    assert pg.evaluate("document.activeElement.id") == "q"
    pg.keyboard.type("60322")
    pg.keyboard.press("Enter")
    pg.wait_for_selector("#cards .card")
    assert "Frankfurt am Main" in pg.inner_text("#headline")
    assert "plz=60322" in pg.url


def test_adresse_mit_vorschlag(browser, server):
    pg = page(browser, server, width=1280)
    pg.fill("#q", "Eschersheimer")
    pg.wait_for_selector("#sugg li")
    pg.keyboard.press("ArrowDown")
    pg.keyboard.press("Enter")
    pg.wait_for_selector("#cards .card")
    assert "Nachbarschaft" in pg.inner_text("#cards")
    assert pg.errors == []


def test_320_pixel_ohne_seitliches_scrollen(browser, server):
    pg = page(browser, server, width=320, path="/?plz=60322")
    pg.wait_for_selector("#cards .card")
    pg.wait_for_timeout(300)
    assert pg.evaluate("document.documentElement.scrollWidth") <= 320
    assert pg.is_visible("#tabbar")


def test_mehrere_gemeinden_liste_gekuerzt(browser, server):
    pg = page(browser, server, width=390, path="/?plz=53520")
    pg.wait_for_selector("#choose:not([hidden]) button")
    sichtbar = pg.locator("#choose button[data-g]:visible").count()
    assert sichtbar == 6
    pg.click("[data-more]")
    assert pg.locator("#choose button[data-g]:visible").count() > 6
    pg.click("#choose button[data-g] >> nth=0")
    pg.wait_for_selector("#cards .card")


def test_warnt_bei_veralteten_hauptdaten(browser, server):
    q = json.loads((DOCS / "data/quellen.json").read_text(encoding="utf-8"))
    q["quellen"]["redx"]["stand"] = "2020-01-01"
    pg = browser.new_page()
    pg.route("**/data/quellen.json", lambda r: r.fulfill(json=q))
    pg.goto(server + "/")
    pg.wait_for_selector("#stale:not([hidden])")
    assert "älter als vorgesehen" in pg.inner_text("#stale")


def test_keine_verbindung_zu_fremden_servern_beim_start(browser, server):
    pg = browser.new_page()
    pg.route("**/tiles.openfreemap.org/**", lambda r: r.fulfill(json=STYLE))
    fremd = []
    pg.on("request", lambda r: fremd.append(r.url) if not r.url.startswith(server) else None)
    pg.goto(server + "/?plz=60322")
    pg.wait_for_selector("#cards .card")
    # Nur die Kartenkacheln dürfen nach außen, keine Schriften, keine Statistik, keine CDN-Skripte
    assert all("tiles.openfreemap.org" in u for u in fremd), fremd
