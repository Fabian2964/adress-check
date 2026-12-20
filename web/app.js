"use strict";
{
// ---------------- Grundlagen ----------------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const nf = (v, d = 0) => v == null || isNaN(v) ? "–" : v.toLocaleString("de-DE", {minimumFractionDigits: d, maximumFractionDigits: d});
const pct = (v, d = 0) => v == null || isNaN(v) ? "–" : nf(v, d) + " %";
const eur = v => v == null || isNaN(v) ? "–" : nf(v, 2) + " €";

proj4.defs("EPSG:3035", "+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +units=m +no_defs");
const toLAEA = proj4("EPSG:4326", "EPSG:3035");

const TILE = 10000, CELL = 100, NEAR = 300, MAPR = 1500;
const HEAT = ["gas", "oil", "wood", "bio", "hp", "elec", "coal", "dist", "none"];
const YEARS = ["y1", "y2", "y3", "y4", "y5", "y6", "y7", "y8"];
const LAND = {"01": "Schleswig-Holstein", "02": "Hamburg", "03": "Niedersachsen", "04": "Bremen", "05": "Nordrhein-Westfalen", "06": "Hessen", "07": "Rheinland-Pfalz", "08": "Baden-Württemberg", "09": "Bayern", "10": "Saarland", "11": "Berlin", "12": "Brandenburg", "13": "Mecklenburg-Vorpommern", "14": "Sachsen", "15": "Sachsen-Anhalt", "16": "Thüringen"};

// Anzeigegruppen für Heizung und Baujahr
const HG = [
  {k: "Gas", c: "#d98c1f", f: h => h.gas},
  {k: "Öl", c: "#5b3d22", f: h => h.oil},
  {k: "Fernwärme", c: "#2f6fb0", f: h => h.dist},
  {k: "Wärmepumpe, Solar", c: "#2a9d6f", f: h => h.hp},
  {k: "Holz, Biomasse", c: "#b9a66b", f: h => h.wood + h.bio},
  {k: "Strom", c: "#8a77cc", f: h => h.elec},
  {k: "Sonstige", c: "#b3b3b3", f: h => h.coal + h.none},
];
const YG = [
  {k: "vor 1919", c: "#3b1f4f"}, {k: "1919–1948", c: "#5e3a7a"}, {k: "1949–1978", c: "#8a5a9e"}, {k: "1979–1990", c: "#b67fb8"},
  {k: "1991–2000", c: "#d6a5c9"}, {k: "2001–2010", c: "#e9c7d6"}, {k: "2011–2019", c: "#f2dbe0"}, {k: "ab 2020", c: "#f7ebe9"},
];

// ---------------- Daten laden ----------------
const tiles = new Map();
let gemP = null;
const gemData = () => gemP ??= fetch("data/gemeinden.json").then(r => { if (!r.ok) throw new Error("Gemeindedaten fehlen"); return r.json(); });

function parseTile(txt, tx, ty, cols) {
  const lines = txt.trim().split("\n");
  const head = lines.shift().split(",");
  return lines.map(l => {
    const v = l.split(","), o = {};
    head.forEach((h, i) => { o[h] = v[i] === "" ? null : +v[i]; });
    o.x = tx * TILE + o.cx * CELL + CELL / 2;
    o.y = ty * TILE + o.cy * CELL + CELL / 2;
    return o;
  });
}
function loadTile(tx, ty) {
  const k = tx + "_" + ty;
  if (!tiles.has(k)) tiles.set(k, fetch(`data/tiles/${k}.csv`).then(r => r.ok ? r.text() : "").then(t => t ? parseTile(t, tx, ty) : []).catch(() => []));
  return tiles.get(k);
}
async function cellsAround(X, Y, r) {
  const ps = [];
  for (let tx = Math.floor((X - r) / TILE); tx <= Math.floor((X + r) / TILE); tx++)
    for (let ty = Math.floor((Y - r) / TILE); ty <= Math.floor((Y + r) / TILE); ty++) ps.push(loadTile(tx, ty));
  const all = (await Promise.all(ps)).flat();
  return all.filter(c => (c.d = Math.hypot(c.x - X, c.y - Y)) <= r);
}

// Kennzahlen wie in pipeline/build.py
const sum = (a, f) => a.reduce((s, c) => s + (f(c) || 0), 0);
function wavg(a, fv, fw) {
  let s = 0, w = 0;
  for (const c of a) { const v = fv(c), g = fw(c); if (v != null && g > 0) { s += v * g; w += g; } }
  return w ? s / w : null;
}
function summarize(cells) {
  const dw = c => HEAT.reduce((s, k) => s + (c[k] || 0), 0);
  const heat = {}, years = {};
  HEAT.forEach(k => heat[k] = sum(cells, c => c[k]));
  YEARS.forEach(k => years[k] = sum(cells, c => c[k]));
  return {
    pop: sum(cells, c => c.pop),
    rent: wavg(cells, c => c.rent, c => c.rentn),
    rentn: sum(cells, c => c.rent != null ? c.rentn : 0),
    vac: wavg(cells, c => c.vac ?? 0, dw),
    own: wavg(cells, c => c.own, dw),
    age: wavg(cells, c => c.age, c => c.pop),
    spc: wavg(cells, c => c.spc, c => c.pop),
    heat, years,
  };
}
const shares = (obj, groups) => {
  const vals = groups.map((g, i) => g.f ? g.f(obj) : obj[YEARS[i]]);
  const t = vals.reduce((a, b) => a + b, 0);
  return t ? vals.map(v => v / t * 100) : null;
};
const fossil = h => { const s = shares(h, HG); return s ? s[0] + s[1] : null; };
const altbau = y => { const s = shares(y, YG); return s ? s[0] + s[1] : null; };

// ---------------- Adresssuche (Photon) ----------------
const GEO = "https://photon.komoot.io/api/";
const BBOX = "5.87,47.27,15.04,55.06";
let sugg = [], active = -1, ctrl = null, timer = null;
const label = p => {
  const street = [p.street || (p.osm_key === "highway" ? p.name : ""), p.housenumber].filter(Boolean).join(" ");
  const head = street || p.name || "";
  const place = [p.postcode, p.city || p.town || p.village || p.county].filter(Boolean).join(" ");
  return {head, sub: [p.district || p.locality, place].filter(Boolean).join(", ")};
};
async function geocode(q) {
  ctrl?.abort(); ctrl = new AbortController();
  const u = `${GEO}?q=${encodeURIComponent(q)}&lang=de&limit=6&bbox=${BBOX}`;
  const r = await fetch(u, {signal: ctrl.signal});
  if (!r.ok) throw new Error("Adresssuche nicht erreichbar");
  const j = await r.json();
  return j.features.filter(f => f.properties.countrycode === "DE").map(f => ({...label(f.properties), lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], p: f.properties}));
}
function showSugg() {
  const ul = $("sugg");
  ul.innerHTML = sugg.map((s, i) => `<li role="option" id="s${i}" aria-selected="${i === active}" data-i="${i}">${esc(s.head)}<small>${esc(s.sub)}</small></li>`).join("");
  ul.hidden = !sugg.length;
  $("q").setAttribute("aria-expanded", sugg.length ? "true" : "false");
}
$("q").addEventListener("input", () => {
  clearTimeout(timer);
  const q = $("q").value.trim();
  if (q.length < 3) { sugg = []; showSugg(); return; }
  timer = setTimeout(async () => {
    try { sugg = await geocode(q); active = -1; showSugg(); } catch (e) { if (e.name !== "AbortError") status(e.message, true); }
  }, 250);
});
$("q").addEventListener("keydown", e => {
  if (!sugg.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    active = (active + (e.key === "ArrowDown" ? 1 : -1) + sugg.length) % sugg.length;
    showSugg();
  } else if (e.key === "Escape") { sugg = []; showSugg(); }
});
$("sugg").addEventListener("mousedown", e => {
  const li = e.target.closest("li"); if (!li) return;
  e.preventDefault(); pick(sugg[+li.dataset.i]);
});
$("search").addEventListener("submit", async e => {
  e.preventDefault();
  if (active >= 0 && sugg[active]) return pick(sugg[active]);
  const q = $("q").value.trim(); if (!q) return;
  status("Suche Adresse …");
  try { const r = await geocode(q); r.length ? pick(r[0]) : status("Diese Adresse haben wir nicht gefunden. Bitte mit Ort versuchen.", true); }
  catch (e) { if (e.name !== "AbortError") status(e.message, true); }
});
document.querySelectorAll("[data-ex]").forEach(b => b.addEventListener("click", () => { $("q").value = b.dataset.ex; $("search").requestSubmit(); }));
document.addEventListener("click", e => { if (!e.target.closest(".search")) { sugg = []; showSugg(); } });

function status(t, err) { const s = $("status"); s.textContent = t || ""; s.className = "w status" + (err ? " err" : ""); }

function pick(s) {
  sugg = []; showSugg();
  $("q").value = [s.head, s.sub].filter(Boolean).join(", ");
  const url = new URL(location.href);
  url.searchParams.set("adresse", $("q").value);
  history.replaceState(null, "", url);
  analyse(s).catch(e => { console.error(e); status("Das hat nicht geklappt: " + e.message, true); });
}

// ---------------- Analyse ----------------
let current = null;
async function analyse(s) {
  status("Lade Zensusdaten …");
  const [X, Y] = toLAEA.forward([s.lon, s.lat]);
  const [G, cells] = await Promise.all([gemData(), cellsAround(X, Y, MAPR)]);
  const near = cells.filter(c => c.d <= NEAR);
  if (!near.length) { status("Für diese Stelle gibt es keine bewohnten Rasterzellen im Zensus. Liegt die Adresse in Deutschland und in einem Wohngebiet?", true); return; }
  const home = near.reduce((a, b) => (a.d < b.d ? a : b));
  const ags = G.codes[home.g];
  const gem = G.gem[home.g];
  const land = G.laender[ags.slice(0, 2)];
  const me = summarize(near);
  current = {s, X, Y, cells, near, me, gem, land, de: G.de, ags};
  status("");
  $("empty").hidden = true;
  $("result").hidden = false;
  render();
  drawMap();
}

function delta(a, b) { return a != null && b ? (a / b - 1) * 100 : null; }
function deltaText(d, what) {
  if (d == null) return "";
  const a = Math.abs(d);
  if (a < 3) return `etwa so viel wie ${what}`;
  return `${nf(a)} % ${d > 0 ? "mehr" : "weniger"} als ${what}`;
}

function render() {
  const {s, me, gem, land, de} = current;
  const gName = gem.name, inG = `in ${gName}`;
  $("place").textContent = [s.head, s.sub].filter(Boolean).join(" · ");

  const dR = delta(me.rent, gem.rent);
  const fos = fossil(me.heat), alt = altbau(me.years);
  let head;
  if (me.rent != null && me.rentn >= 10) {
    head = Math.abs(dR) < 3 ? `Hier wohnt man zur ortsüblichen Miete von ${gName}` :
      dR > 0 ? `Mieten hier liegen ${nf(dR)} % über dem Schnitt von ${gName}` :
        `Mieten hier liegen ${nf(-dR)} % unter dem Schnitt von ${gName}`;
  } else head = me.own != null && me.own > 60 ? "Eine Nachbarschaft der Eigentümer" : `So wohnt man hier in ${gName}`;
  $("headline").textContent = head;

  const bits = [];
  if (me.rent != null) bits.push(`Mieter in der Nachbarschaft zahlten im Mai 2022 im Schnitt ${eur(me.rent)} kalt je Quadratmeter, ${deltaText(dR, "im Gemeindeschnitt")}.`);
  if (fos != null) bits.push(`${pct(fos)} der Wohnungen wurden mit Gas oder Öl beheizt${gem ? ` (${gName}: ${pct(fossil(gem.heat))})` : ""}.`);
  if (alt != null) bits.push(alt >= 50 ? `Mehr als die Hälfte der Häuser stammt aus der Zeit vor 1949.` : `${pct(alt)} der Häuser wurden vor 1949 gebaut.`);
  $("sumtext").textContent = bits.join(" ");

  const fig = (v, l, d) => `<div class="fig"><b>${v}</b><span>${l}${d ? `<br><span class="d ${d.cls}">${esc(d.t)}</span>` : ""}</span></div>`;
  const dd = (a, b, unit = "%", good) => {
    if (a == null || b == null) return null;
    const x = unit === "%" ? a - b : delta(a, b);
    if (Math.abs(x) < (unit === "%" ? 1 : 3)) return {t: `wie ${gName}`, cls: ""};
    const t = unit === "%" ? `${x > 0 ? "+" : "−"}${nf(Math.abs(x))} Punkte ggü. ${gName}` : `${x > 0 ? "+" : "−"}${nf(Math.abs(x))} % ggü. ${gName}`;
    return {t, cls: x > 0 ? "up" : "down"};
  };
  $("figs").innerHTML = [
    fig(me.rent != null ? eur(me.rent) : "–", "Nettokaltmiete je m²", dd(me.rent, gem.rent, "rel")),
    fig(pct(me.vac, 1), "Leerstand, mindestens", dd(me.vac, gem.vac)),
    fig(pct(fos), "heizen mit Gas oder Öl", dd(fos, fossil(gem.heat))),
    fig(pct(alt), "der Häuser vor 1949 gebaut", dd(alt, altbau(gem.years))),
  ].join("");

  const lName = LAND[current.ags.slice(0, 2)] || "Bundesland";
  const rows = (f, fmt, max) => {
    const r = [["Nachbarschaft", f(me), true], [gName, f(gem)], [lName, f(land)], ["Deutschland", f(de)]];
    const m = max ?? Math.max(...r.map(x => x[1] || 0)) * 1.1;
    return `<div class="bars">${r.map(([l, v, mine]) => `<span class="${mine ? "me" : ""}">${esc(l)}</span><span class="t ${mine ? "me" : ""}"><i style="width:${v == null ? 0 : Math.min(100, v / m * 100)}%"></i></span><span class="v ${mine ? "me" : ""}">${fmt(v)}</span>`).join("")}</div>`;
  };
  const stack = (groups, get) => {
    const r = [["Nachbarschaft", get(me)], [gName, get(gem)], ["Deutschland", get(de)]];
    return `<div class="stack">${r.map(([l, o]) => { const sh = shares(o, groups); return `<div class="row"><span>${esc(l)}</span><div class="bar">${sh ? sh.map((v, i) => `<i style="width:${v}%;background:${groups[i].c}" title="${esc(groups[i].k)}: ${nf(v)} %"></i>`).join("") : ""}</div></div>`; }).join("")}</div>
      <div class="keys">${groups.map(g => `<span style="--c:${g.c}">${esc(g.k)}</span>`).join("")}</div>`;
  };
  const heatSh = shares(me.heat, HG), yrSh = shares(me.years, YG);
  const top = (sh, groups) => sh ? groups.map((g, i) => [g.k, sh[i]]).sort((a, b) => b[1] - a[1])[0] : null;
  const hTop = top(heatSh, HG), yTop = top(yrSh, YG);

  const cards = [
    {h: "Miete", say: me.rent != null ? `Durchschnittliche Nettokaltmiete je Quadratmeter, gestützt auf ${nf(me.rentn)} Mietwohnungen im Umkreis von 300 Metern.` : "Für diese Nachbarschaft weist der Zensus keine Mieten aus, meist weil es zu wenige Mietwohnungen gibt.",
      body: rows(o => o.rent, eur)},
    {h: "Leerstand", say: "Anteil der Wohnungen, die am Stichtag leer standen. Hohe Werte deuten auf Sanierungsfälle oder schwache Nachfrage, niedrige auf einen angespannten Markt.",
      body: rows(o => o.vac, v => pct(v, 1))},
    {h: "Heizung", say: hTop ? `Am häufigsten heizt man hier mit ${hTop[0]} (${pct(hTop[1])} der Wohnungen). Wichtig für die Frage, wen steigende CO₂-Preise und das Heizungsgesetz besonders treffen.` : "Keine Angaben zur Heizung.",
      body: stack(HG, o => o.heat)},
    {h: "Baujahr", say: yTop ? `Die meisten Wohngebäude wurden ${yTop[0] === "vor 1919" ? "vor 1919" : yTop[0] === "ab 2020" ? "ab 2020" : "zwischen " + yTop[0].replace("–", " und ")} gebaut (${pct(yTop[1])}).` : "Keine Angaben zum Baujahr.",
      body: stack(YG, o => o.years)},
    {h: "Eigentum", say: "Anteil der bewohnten Wohnungen, in denen die Eigentümer selbst wohnen.",
      body: rows(o => o.own, v => pct(v))},
    {h: "Nachbarschaft", say: `Im Umkreis von 300 Metern leben rund ${nf(Math.round(me.pop / 10) * 10)} Menschen.`,
      body: `<div class="bars"><span class="me">Alter</span><span></span><span class="v me">${nf(me.age, 1)} J.</span><span>${esc(gName)}</span><span></span><span class="v">${nf(gem.age, 1)} J.</span>
        <span class="me">Fläche je Kopf</span><span></span><span class="v me">${nf(me.spc)} m²</span><span>${esc(gName)}</span><span></span><span class="v">${nf(gem.spc)} m²</span></div>
        <p class="small" style="margin-top:8px">Durchschnittsalter der Bewohner und Wohnfläche je Bewohner.</p>`},
  ];
  $("cards").innerHTML = cards.map(c => `<article class="card"><h3>${esc(c.h)}</h3><p class="say">${esc(c.say)}</p>${c.body}</article>`).join("");
}

// ---------------- Karte ----------------
const LAYERS = [
  {id: "rent", k: "Miete", f: c => c.rent, stops: [6, 7.5, 9, 10.5, 12, 14, 16], fmt: v => nf(v, 2) + " €"},
  {id: "vac", k: "Leerstand", f: c => c.vac ?? (c.gas != null || c.oil != null ? 0 : null), stops: [1, 2.5, 5, 7.5, 10, 15, 20], fmt: v => nf(v, 1) + " %"},
  {id: "fos", k: "Gas und Öl", f: c => { const t = HEAT.reduce((s, k) => s + (c[k] || 0), 0); return t ? ((c.gas || 0) + (c.oil || 0)) / t * 100 : null; }, stops: [20, 40, 55, 70, 80, 90, 100], fmt: v => nf(v) + " %"},
  {id: "alt", k: "Altbau vor 1949", f: c => { const t = YEARS.reduce((s, k) => s + (c[k] || 0), 0); return t ? ((c.y1 || 0) + (c.y2 || 0)) / t * 100 : null; }, stops: [5, 15, 30, 45, 60, 75, 90], fmt: v => nf(v) + " %"},
  {id: "pop", k: "Einwohner", f: c => c.pop, stops: [10, 25, 50, 100, 200, 400, 800], fmt: v => nf(v)},
];
const RAMP = ["#fff5d6", "#fde2a0", "#fbc46b", "#f59e47", "#e5703a", "#c94335", "#9e1c2e", "#6b0f24"];
let layer = LAYERS[0], map = null, marker = null;

$("layers").innerHTML = LAYERS.map((l, i) => `<button type="button" role="radio" aria-checked="${i === 0}" data-l="${l.id}">${esc(l.k)}</button>`).join("");
$("layers").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  layer = LAYERS.find(l => l.id === b.dataset.l);
  $("layers").querySelectorAll("button").forEach(x => x.setAttribute("aria-checked", x === b));
  drawMap();
});

function cellPoly(c) {
  const inv = (x, y) => toLAEA.inverse([x, y]);
  const h = CELL / 2;
  return [[inv(c.x - h, c.y - h), inv(c.x + h, c.y - h), inv(c.x + h, c.y + h), inv(c.x - h, c.y + h), inv(c.x - h, c.y - h)]];
}
function circle(X, Y, r) {
  const pts = [];
  for (let i = 0; i <= 64; i++) { const a = i / 64 * 2 * Math.PI; pts.push(toLAEA.inverse([X + r * Math.cos(a), Y + r * Math.sin(a)])); }
  return {type: "Feature", geometry: {type: "LineString", coordinates: pts}};
}
function legend() {
  const s = layer.stops;
  $("legend").innerHTML = `<span>${layer.fmt(s[0])} und weniger</span><span class="ramp">${RAMP.map(c => `<i style="background:${c}"></i>`).join("")}</span><span>über ${layer.fmt(s[s.length - 1])}</span><span>· graue Zellen: keine Angabe</span>`;
}
function drawMap() {
  if (!current) return;
  legend();
  const {cells, s, X, Y} = current;
  const fc = {type: "FeatureCollection", features: cells.map(c => ({type: "Feature", properties: {v: layer.f(c), i: cells.indexOf(c)}, geometry: {type: "Polygon", coordinates: cellPoly(c)}}))};
  fc.features.forEach(f => { if (f.properties.v == null) delete f.properties.v; });
  const color = ["case", ["has", "v"], ["step", ["get", "v"], RAMP[0], ...layer.stops.flatMap((st, i) => [st, RAMP[i + 1]])], "#c8c8c8"];
  if (!map) {
    map = new maplibregl.Map({container: "map", style: "https://tiles.openfreemap.org/styles/positron", center: [s.lon, s.lat], zoom: 14.3, attributionControl: {compact: true}, cooperativeGestures: matchMedia("(pointer:coarse)").matches});
    map.addControl(new maplibregl.NavigationControl({showCompass: false}), "top-right");
    map.on("load", () => { addLayers(fc, color); });
    map.on("click", "cells", e => {
      const c = current.cells[e.features[0].properties.i]; if (!c) return;
      new maplibregl.Popup({closeButton: false}).setLngLat(e.lngLat).setHTML(
        `<b>Rasterzelle 100 × 100 m</b><br>Einwohner: ${nf(c.pop)}<br>Miete: ${c.rent != null ? eur(c.rent) + "/m²" : "keine Angabe"}<br>Leerstand: ${c.vac != null ? pct(c.vac, 1) : "–"}<br>Gas und Öl: ${pct(LAYERS[2].f(c))}<br>Altbau vor 1949: ${pct(LAYERS[3].f(c))}`).addTo(map);
    });
    map.on("mouseenter", "cells", () => map.getCanvas().style.cursor = "pointer");
    map.on("mouseleave", "cells", () => map.getCanvas().style.cursor = "");
  } else if (map.loaded() && map.getSource("cells")) {
    map.getSource("cells").setData(fc);
    map.getSource("ring").setData(circle(X, Y, NEAR));
    map.setPaintProperty("cells", "fill-color", color);
    map.flyTo({center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 14), essential: false, duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 900});
  } else map.once("load", () => drawMap());
  marker?.remove();
  marker = new maplibregl.Marker({color: "#121212"}).setLngLat([s.lon, s.lat]).addTo(map);
}
function addLayers(fc, color) {
  const before = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  map.addSource("cells", {type: "geojson", data: fc});
  map.addLayer({id: "cells", type: "fill", source: "cells", paint: {"fill-color": color, "fill-opacity": 0.72, "fill-outline-color": "rgba(255,255,255,0.6)"}}, before);
  map.addSource("ring", {type: "geojson", data: circle(current.X, current.Y, NEAR)});
  map.addLayer({id: "ring", type: "line", source: "ring", paint: {"line-color": "#121212", "line-width": 2, "line-dasharray": [2, 1.5]}});
}

// ---------------- Start ----------------
const start = new URL(location.href).searchParams.get("adresse");
if (start) { $("q").value = start; $("search").requestSubmit(); }
gemData().catch(() => status("Die Daten konnten nicht geladen werden. Bitte die Seite über einen Webserver öffnen.", true));
}
