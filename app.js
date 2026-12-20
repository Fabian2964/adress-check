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
const AGES = ["a1", "a2", "a3", "a4", "a5"];
const AG = [
  {k: "unter 18", c: "#7fb8a4", f: a => a.a1}, {k: "18–29", c: "#4f9a86", f: a => a.a2}, {k: "30–49", c: "#2f7a6a", f: a => a.a3},
  {k: "50–64", c: "#1d5a4e", f: a => a.a4}, {k: "65 und älter", c: "#123c34", f: a => a.a5},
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
  const ages = {};
  AGES.forEach(k => ages[k] = sum(cells, c => c[k]));
  const both = cells.filter(c => c.pop != null && c.pop11 != null);
  return {
    pop: sum(cells, c => c.pop),
    rent: wavg(cells, c => c.rent, c => c.rentn),
    rentn: sum(cells, c => c.rent != null ? c.rentn : 0),
    vac: wavg(cells, c => c.vac ?? 0, dw),
    own: wavg(cells, c => c.own, dw),
    age: wavg(cells, c => c.age, c => c.pop),
    spc: wavg(cells, c => c.spc, c => c.pop),
    hh: sum(cells, c => c.hh),
    hhs: wavg(cells, c => c.hhs, c => c.hh),
    pop11: sum(both, c => c.pop11), pop22b: sum(both, c => c.pop),
    heat, years, ages,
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
  // Auf dem Land wächst der Umkreis, bis genug Wohnungen für belastbare Werte drin sind
  let r = NEAR, cells, near;
  const G = await gemData();
  for (r of [300, 500, 1000]) {
    cells = await cellsAround(X, Y, Math.max(MAPR, r + 500));
    near = cells.filter(c => c.d <= r);
    if (near.length && sum(near, c => c.pop) >= 300 && sum(near, c => c.rent != null ? c.rentn : 0) >= 10) break;
  }
  if (!near.length) { status("Für diese Stelle gibt es keine bewohnten Rasterzellen im Zensus. Liegt die Adresse in Deutschland und in einem Wohngebiet?", true); return; }
  const home = near.reduce((a, b) => (a.d < b.d ? a : b));
  const ags = G.codes[home.g];
  const gem = G.gem[home.g];
  const land = G.laender[ags.slice(0, 2)];
  const me = summarize(near);
  current = {s, X, Y, r, cells, near, me, gem, land, de: G.de, ags};
  status("");
  $("empty").hidden = true;
  $("result").hidden = false;
  render();
  drawMap();
}

const delta = (a, b) => a != null && b ? (a / b - 1) * 100 : null;
const growth = o => o && o.pop11 ? (o.pop22b / o.pop11 - 1) * 100 : null;
// Anteil der Nachbarschaften der Gemeinde, die günstiger sind (aus 5-%-Quantilen)
function rank(v, q) {
  if (v == null || !q) return null;
  if (v <= q[0]) return 0;
  if (v >= q[20]) return 100;
  for (let i = 0; i < 20; i++) if (v <= q[i + 1]) return (i + (v - q[i]) / ((q[i + 1] - q[i]) || 1)) * 5;
  return null;
}
const vs = (a, b, name, f = pct) => a == null || b == null ? "" : `${f(a)} statt ${f(b)} in ${name}`;

function render() {
  const {s, me, gem, land, de, r} = current;
  const gName = gem.name;
  const rad = r === 1000 ? "einem Kilometer" : `${r} Metern`;
  $("place").textContent = [s.head, s.sub].filter(Boolean).join(" · ") + " · Datenstand Zensus, Mai 2022";

  const rk = me.rentn >= 10 ? rank(me.rent, gem.rq) : null;
  const dR = delta(me.rent, gem.rent);
  const fos = fossil(me.heat), alt = altbau(me.years), gr = growth(me);
  let head;
  if (rk != null && rk >= 60) head = `Teurer als ${nf(rk)} % der Nachbarschaften in ${gName}`;
  else if (rk != null && rk <= 40) head = `Günstiger als ${nf(100 - rk)} % der Nachbarschaften in ${gName}`;
  else if (me.rent != null && me.rentn >= 10) head = Math.abs(dR) < 3 ? `Hier zahlt man die übliche Miete von ${gName}` :
    `Mieten hier liegen ${nf(Math.abs(dR))} % ${dR > 0 ? "über" : "unter"} dem Schnitt von ${gName}`;
  else head = me.own != null && me.own > 60 ? "Eine Nachbarschaft der Eigentümer" : `So wohnt man hier in ${gName}`;
  $("headline").textContent = head;

  const bits = [];
  if (me.rent != null) bits.push(`Mieter im Umkreis von ${rad} zahlten im Mai 2022 im Schnitt ${eur(me.rent)} kalt je Quadratmeter, ${gName} lag bei ${eur(gem.rent)}.`);
  if (fos != null) bits.push(`${pct(fos)} der Wohnungen heizen mit Gas oder Öl.`);
  if (alt != null) bits.push(alt >= 50 ? `Mehr als die Hälfte der Häuser stammt aus der Zeit vor 1949.` : `${pct(alt)} der Häuser wurden vor 1949 gebaut.`);
  if (gr != null && Math.abs(gr) >= 2) bits.push(`Seit 2011 ist die Nachbarschaft um ${nf(Math.abs(gr))} % ${gr > 0 ? "gewachsen" : "geschrumpft"}.`);
  $("sumtext").textContent = bits.join(" ");

  const fig = (v, l, sub) => `<div class="fig"><b>${v}</b><span>${esc(l)}</span>${sub ? `<span class="d">${esc(sub)}</span>` : ""}</div>`;
  $("figs").innerHTML = [
    fig(me.rent != null ? eur(me.rent) : "–", "Nettokaltmiete je m², Mai 2022",
      rk != null ? `teurer als ${nf(rk)} % der Nachbarschaften in ${gName}` : vs(me.rent, gem.rent, gName, eur)),
    fig(pct(me.vac, 1), "Wohnungen standen leer, Mai 2022", vs(me.vac, gem.vac, gName, v => pct(v, 1))),
    fig(pct(fos), "heizen mit Gas oder Öl, Mai 2022", vs(fos, fossil(gem.heat), gName)),
    fig(gr == null ? "–" : (gr > 0 ? "+" : "−") + pct(Math.abs(gr)), "Einwohner seit 2011", gr == null ? "" : `${gName}: ${growth(gem) >= 0 ? "+" : "−"}${pct(Math.abs(growth(gem)))}`),
  ].join("");

  const lName = LAND[current.ags.slice(0, 2)] || "Bundesland";
  const rows = (f, fmt, set = "all") => {
    const r0 = [["Nachbarschaft", f(me), true], [gName, f(gem)]];
    const rr = set === "all" ? [...r0, [lName, f(land)], ["Deutschland", f(de)]] : r0;
    const m = Math.max(...rr.map(x => x[1] || 0)) * 1.1;
    return `<div class="bars">${rr.map(([l, v, mine]) => `<span class="${mine ? "me" : ""}">${esc(l)}</span><span class="t ${mine ? "me" : ""}"><i style="width:${v == null || !m ? 0 : Math.min(100, v / m * 100)}%"></i></span><span class="v ${mine ? "me" : ""}">${fmt(v)}</span>`).join("")}</div>`;
  };
  const stack = (groups, get) => {
    const rr = [["Nachbarschaft", get(me)], [gName, get(gem)], ["Deutschland", get(de)]];
    return `<div class="stack">${rr.map(([l, o]) => {
      const sh = shares(o, groups);
      return `<div class="row"><span>${esc(l)}</span><div class="bar">${sh ? sh.map((v, i) => `<i style="width:${v}%;background:${groups[i].c}" title="${esc(groups[i].k)}: ${nf(v)} %">${v >= 14 ? `<em>${nf(v)}</em>` : ""}</i>`).join("") : ""}</div></div>`;
    }).join("")}</div><div class="keys">${groups.map(g => `<span style="--c:${g.c}">${esc(g.k)}</span>`).join("")}</div>`;
  };
  const top = (o, groups) => { const sh = shares(o, groups); return sh ? groups.map((g, i) => [g.k, sh[i]]).sort((a, b) => b[1] - a[1])[0] : null; };
  const hTop = top(me.heat, HG), yTop = top(me.years, YG);
  const pre79 = (() => { const sh = shares(me.years, YG); return sh ? sh[0] + sh[1] + sh[2] : null; })();
  const old = (() => { const sh = shares(me.ages, AG); return sh ? sh[4] : null; })();
  const kids = (() => { const sh = shares(me.ages, AG); return sh ? sh[0] : null; })();

  const cards = [
    {h: "Miete", say: me.rent != null ? `Durchschnittliche Nettokaltmiete je Quadratmeter aus ${nf(me.rentn)} Mietwohnungen im Umkreis von ${rad}. ${rk != null ? `Damit ist die Nachbarschaft teurer als ${nf(rk)} % aller Nachbarschaften in ${gName}.` : ""}` : "Für diese Nachbarschaft weist der Zensus keine Mieten aus, meist weil es zu wenige Mietwohnungen gibt.",
      use: "Das sind Bestandsmieten von 2022, keine Angebotspreise. Für die eigene Miete ist der Mietspiegel der Stadt maßgeblich.",
      body: rows(o => o.rent, eur)},
    {h: "Leerstand", say: "Anteil der Wohnungen, die am Stichtag leer standen. Kleine Werte halten die Statistikämter geheim, die Zahl ist deshalb eine Untergrenze.",
      use: "Fachleute halten 2 bis 3 % Leerstand für nötig, damit Umzüge möglich sind. Darunter ist der Markt angespannt.",
      body: rows(o => o.vac, v => pct(v, 1))},
    {h: "Heizung", say: hTop ? `Die meisten Wohnungen heizen hier mit ${hTop[0]} (${pct(hTop[1])}).` : "Keine Angaben zur Heizung.",
      use: "Steigende CO₂-Preise machen Gas und Öl in den kommenden Jahren teurer. Fernwärme und Wärmepumpen sind davon weniger betroffen.",
      body: stack(HG, o => o.heat)},
    {h: "Baujahr", say: yTop ? `Die meisten Wohngebäude wurden ${yTop[0] === "vor 1919" ? "vor 1919" : yTop[0] === "ab 2020" ? "ab 2020" : "zwischen " + yTop[0].replace("–", " und ")} gebaut (${pct(yTop[1])}).` : "Keine Angaben zum Baujahr.",
      use: pre79 != null ? `${pct(pre79)} der Häuser wurden bis 1978 gebaut, als es kaum Vorgaben zur Wärmedämmung gab. Dort ist der Sanierungsbedarf oft hoch.` : "",
      body: stack(YG, o => o.years)},
    {h: "Wer hier wohnt", say: `Rund ${nf(Math.round(me.pop / 10) * 10)} Menschen in ${nf(me.hh)} Haushalten leben im Umkreis von ${rad}.${kids != null ? ` ${pct(kids)} sind Kinder und Jugendliche, ${pct(old)} sind 65 oder älter.` : ""}`,
      use: "",
      body: stack(AG, o => o.ages) + `<div class="facts">${[
        ["Personen je Haushalt", nf(me.hhs, 1), nf(gem.hhs, 1)],
        ["Durchschnittsalter", nf(me.age, 1) + " Jahre", nf(gem.age, 1) + " Jahre"],
        ["Wohnfläche je Kopf", nf(me.spc) + " m²", nf(gem.spc) + " m²"],
      ].map(([l, a, b]) => `<div><span>${esc(l)}</span><b>${esc(a)}</b><small>${esc(gName)}: ${esc(b)}</small></div>`).join("")}</div>`},
    {h: "Eigentum", say: `In ${pct(me.own)} der bewohnten Wohnungen leben die Eigentümer selbst. In ${gName} sind es ${pct(gem.own)}.`,
      use: "Viele Eigentümer bedeuten meist eine ruhige, sesshafte Nachbarschaft. Viele Mieter heißen mehr Wechsel, aber auch mehr Wohnungsangebot.",
      body: rows(o => o.own, v => pct(v), "gem")},
  ];
  $("cards").innerHTML = cards.map(c => `<article class="card"><h3>${esc(c.h)}</h3><p class="say">${esc(c.say)}</p>${c.body}${c.use ? `<p class="use">${esc(c.use)}</p>` : ""}<p class="src">Quelle: Zensus 2022, Stichtag 15. Mai 2022</p></article>`).join("");
}

// ---------------- Teilen ----------------
$("share").addEventListener("click", async () => {
  const data = {title: "Adress-Check: " + $("headline").textContent, text: $("headline").textContent, url: location.href};
  try {
    if (navigator.share) await navigator.share(data);
    else { await navigator.clipboard.writeText(location.href); $("share").textContent = "Link kopiert"; setTimeout(() => $("share").textContent = "Ergebnis teilen", 2000); }
  } catch (e) { /* abgebrochen */ }
});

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
  const {cells, s, X, Y, r} = current;
  const fc = {type: "FeatureCollection", features: cells.map(c => ({type: "Feature", properties: {v: layer.f(c), i: cells.indexOf(c)}, geometry: {type: "Polygon", coordinates: cellPoly(c)}}))};
  fc.features.forEach(f => { if (f.properties.v == null) delete f.properties.v; });
  const color = ["case", ["has", "v"], ["step", ["get", "v"], RAMP[0], ...layer.stops.flatMap((st, i) => [st, RAMP[i + 1]])], "#c8c8c8"];
  if (!map) {
    map = new maplibregl.Map({container: "map", style: "https://tiles.openfreemap.org/styles/positron", center: [s.lon, s.lat], zoom: current.r > 500 ? 13 : 14.3, attributionControl: {compact: true}, cooperativeGestures: matchMedia("(pointer:coarse)").matches});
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
    map.getSource("ring").setData(circle(X, Y, r));
    map.setPaintProperty("cells", "fill-color", color);
    map.flyTo({center: [s.lon, s.lat], zoom: current.r > 500 ? 13 : 14.3, essential: false, duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 900});
  } else map.once("load", () => drawMap());
  marker?.remove();
  marker = new maplibregl.Marker({color: "#121212"}).setLngLat([s.lon, s.lat]).addTo(map);
}
function addLayers(fc, color) {
  const before = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  map.addSource("cells", {type: "geojson", data: fc});
  map.addLayer({id: "cells", type: "fill", source: "cells", paint: {"fill-color": color, "fill-opacity": 0.72, "fill-outline-color": "rgba(255,255,255,0.6)"}}, before);
  map.addSource("ring", {type: "geojson", data: circle(current.X, current.Y, current.r)});
  map.addLayer({id: "ring", type: "line", source: "ring", paint: {"line-color": "#121212", "line-width": 2, "line-dasharray": [2, 1.5]}});
}

// ---------------- Start ----------------
const start = new URL(location.href).searchParams.get("adresse");
if (start) { $("q").value = start; $("search").requestSubmit(); }
gemData().catch(() => status("Die Daten konnten nicht geladen werden. Bitte die Seite über einen Webserver öffnen.", true));
}
