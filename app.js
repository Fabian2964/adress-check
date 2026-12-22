"use strict";
{
// ---------------- Grundlagen ----------------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const nf = (v, d = 0) => v == null || isNaN(v) ? "–" : v.toLocaleString("de-DE", {minimumFractionDigits: d, maximumFractionDigits: d});
const pct = (v, d = 0) => v == null || isNaN(v) ? "–" : nf(v, d) + " %";
const eur = v => v == null || isNaN(v) ? "–" : nf(v, 2) + " €";

const toLAEA = LAEA; // laea.js: EPSG:3035 ohne Bibliothek

// Aktuelle Daten (Angebotsmieten, Einwohner) stehen vorn, der Zensus 2022 ergänzt mit sichtbarem Stand.
// Auf false setzen, um wieder mit dem Zensus-Rang zu beginnen.
const NEW_FIRST = true;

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
const gemData = () => gemP ??= fetch("data/gemeinden.json").then(r => { if (!r.ok) throw new Error("Gemeindedaten fehlen"); return r.json(); })
  .then(G => {
    // Kleine Gemeinden: Angebotsmieten und Kaufpreise des Kreises (einmal je Kreis gespeichert)
    G.gem.forEach((g, i) => ["mr", "kw", "kh"].forEach(k => { if (g[k + "k"]) g[k] = G.kp?.[G.codes[i].slice(0, 5)]?.[k]; }));
    G.lastYear = String(Math.max(...G.gem.flatMap(g => g.mr ? Object.keys(g.mr).map(Number) : []))); return G; });
let qP = null;
const qData = () => qP ??= fetch("data/quellen.json").then(r => r.ok ? r.json() : null).catch(() => null);
let Q = null;
const monthsSince = d => { const a = new Date(d), b = new Date(); return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth(); };
const monthYear = d => new Date(d).toLocaleDateString("de-DE", {month: "long", year: "numeric"});
const srcLine = ids => !Q ? "" : (ids.length > 1 ? "Quellen: " : "Quelle: ") + ids.map(id => { const q = Q.quellen[id]; return q ? `${q.name}, Stand ${monthYear(q.stand)}` : id; }).join("; ");
const W = k => Q?.werte[k]?.wert;
let plzP = null;
const plzData = () => plzP ??= fetch("data/plz.json").then(r => { if (!r.ok) throw new Error("PLZ-Daten fehlen"); return r.json(); });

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
// Schriftfarbe mit dem besseren Kontrast zur Segmentfarbe (WCAG)
const ink = hex => {
  const L = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const l = .2126 * L[0] + .7152 * L[1] + .0722 * L[2];
  return (l + .05) / .05 > 1.05 / (l + .05) ? "#000" : "#fff";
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
  if (q.length < 3 || /^\d+$/.test(q)) { sugg = []; showSugg(); return; }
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
  if (/^\d{5}$/.test(q)) { sugg = []; showSugg(); return run(plzSearch(q)).catch(e => { console.error(e); status("Das hat nicht geklappt: " + e.message, true); }); }
  status("Suche Adresse …");
  try { const r = await geocode(q); r.length ? pick(r[0]) : status("Diese Adresse haben wir nicht gefunden. Bitte mit Ort versuchen.", true); }
  catch (e) { if (e.name !== "AbortError") status(e.message, true); }
});
document.querySelectorAll("[data-ex]").forEach(b => b.addEventListener("click", () => { $("q").value = b.dataset.ex; $("search").requestSubmit(); }));
document.addEventListener("click", e => { if (!e.target.closest(".search")) { sugg = []; showSugg(); } });

// Ladezustand am Prüfen-Knopf, Tastatur schließen, Ergebnis in den Blick holen
const run = p => { $("go").setAttribute("aria-busy", "true"); return p.finally(() => $("go").removeAttribute("aria-busy")); };
const reduce = matchMedia("(prefers-reduced-motion:reduce)");
function reveal() {
  $("q").blur();
  $("tabbar").hidden = false;
  requestAnimationFrame(() => $("result").scrollIntoView({behavior: reduce.matches ? "auto" : "smooth", block: "start"}));
}
new IntersectionObserver(([e]) => document.querySelector(".searchbar").classList.toggle("stuck", !e.isIntersecting)).observe(document.querySelector(".top"));
function status(t, err) { const s = $("status"); s.textContent = t || ""; s.className = "status" + (err ? " err" : ""); }

function setURL(k, v) {
  const url = new URL(location.href);
  ["adresse", "plz", "gemeinde"].forEach(x => url.searchParams.delete(x));
  Object.entries(k).forEach(([a, b]) => url.searchParams.set(a, b));
  history.replaceState(null, "", url);
}
function pick(s) {
  sugg = []; showSugg(); $("choose").hidden = true;
  $("q").value = [s.head, s.sub].filter(Boolean).join(", ");
  setURL({adresse: $("q").value});
  run(analyse(s)).catch(e => { console.error(e); status("Das hat nicht geklappt: " + e.message, true); });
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
  const pc = s.p?.postcode && /^\d{5}$/.test(s.p.postcode) ? s.p.postcode : null;
  const plzRec = pc ? (await plzData().catch(() => ({})))[pc] : null;
  current = {lastYear: G.lastYear, mode: "adr", s, X, Y, r, cells, near, me, gem, land, de: G.de, deEw: G.de_ew25, deEw24: G.de_ew24, ags, plz: pc, plzRec};
  status("");
  $("empty").hidden = true;
  $("result").hidden = false;
  render();
  drawMap();
  reveal();
}

// ---------------- PLZ: direkt die Werte der Gemeinde ----------------
async function plzSearch(plz, gi) {
  status("Lade Daten …");
  const [P, G] = await Promise.all([plzData(), gemData()]);
  const p = P[plz];
  if (!p) { status(`Die Postleitzahl ${plz} kennen wir nicht. Bitte prüfen oder eine Adresse eingeben.`, true); return; }
  const opts = p.g.filter(([i]) => G.gem[i]);
  if (gi == null && opts.length > 1) {
    status("");
    setURL({plz});
    const SHOW = 6;
    $("choose").innerHTML = `<p>Zur Postleitzahl ${esc(plz)} gehören ${opts.length} Gemeinden. Welche meinen Sie?</p><div>${opts.map(([i, sh], k) =>
      `<button type="button" data-g="${i}"${k >= SHOW ? " hidden" : ""}>${esc(G.gem[i].name)}<small>${sh >= 0.05 ? pct(sh * 100) + " der Einwohner" : "kleiner Teil"}</small></button>`).join("")}${opts.length > SHOW ? `<button type="button" class="more" data-more>Alle ${opts.length} Gemeinden zeigen</button>` : ""}</div>`;
    $("choose").hidden = false;
    $("choose").querySelector("button")?.focus();
    return;
  }
  $("choose").hidden = true;
  gi = gi ?? opts[0]?.[0];
  if (gi == null) { status("Für diese Postleitzahl haben wir keine Gemeindedaten.", true); return; }
  setURL({plz, gemeinde: G.codes[gi]});
  const gem = G.gem[gi], ags = G.codes[gi];
  const [X, Y] = p.c;
  const [lon, lat] = toLAEA.inverse([X, Y]);
  const R = 2500;
  const cells = await cellsAround(X, Y, R);
  current = {lastYear: G.lastYear, mode: "gem", s: {lon, lat, head: `${plz} ${gem.name}`}, X, Y, r: R, cells, near: [], me: gem, gem,
    land: G.laender[ags.slice(0, 2)], de: G.de, deEw: G.de_ew25, deEw24: G.de_ew24, ags, plz, plzRec: p, plzOnly: opts.length === 1};
  status("");
  $("empty").hidden = true;
  $("result").hidden = false;
  render();
  drawMap();
  reveal();
}
$("choose").addEventListener("click", e => {
  if (e.target.closest("[data-more]")) { $("choose").querySelectorAll("button[hidden]").forEach(b => b.hidden = false); e.target.closest("[data-more]").remove(); return; }
  const b = e.target.closest("button[data-g]"); if (!b) return;
  run(plzSearch($("q").value.trim(), +b.dataset.g)).catch(e => { console.error(e); status("Das hat nicht geklappt: " + e.message, true); });
});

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
  const {s, me, gem, land, de, r, mode} = current;
  const G1 = mode === "gem";
  const gName = gem.name;
  const lName = LAND[current.ags.slice(0, 2)] || "Bundesland";
  const meName = G1 ? gName : "Nachbarschaft";
  const where = G1 ? `in ${gName}` : `im Umkreis von ${r === 1000 ? "einem Kilometer" : `${r} Metern`}`;
  // Vergleichsgröße: für eine Adresse die Gemeinde, für eine Gemeinde das Land
  const ref = G1 ? land : gem, refName = G1 ? lName : gName;
  $("place").textContent = G1
    ? `Postleitzahl ${current.plz} · ${gem.bez || "Gemeinde"} ${gName} · ${lName}`
    : [s.head, s.sub].filter(Boolean).join(" · ");

  const rk = !G1 && me.rentn >= 10 ? rank(me.rent, gem.rq) : null;
  const dR = delta(me.rent, ref.rent);
  const fos = fossil(me.heat), alt = altbau(me.years), gr = growth(me);
  // Jahre aus den Daten, damit eine neue Fassung ohne Codeänderung richtig beschriftet wird
  const YR = current.lastYear, EY = Q?.quellen.gv?.stand.slice(0, 4) ?? "2025";
  const mr = gem.mr || {}, mr22 = mr["2022"], mr25 = mr[YR], dM = delta(mr25, mr22);
  // Einwohner: Fortschreibung auf Zensus-2022-Basis, Vorjahresvergleich (ältere Ausgaben beruhen auf dem Zensus 2011)
  const ew = gem.ew25, dEw = delta(ew, gem.ew24), dEwDe = delta(current.deEw, current.deEw24);
  const pmA = G1 ? {} : current.plzRec?.mr || {}; // Gemeindeansicht: Wert der Gemeinde, PLZ-Wert steht in der Karte „Aktuell“
  const ask = pmA[YR] ?? mr25, askD = pmA[YR] != null ? delta(pmA[YR], pmA["2022"]) : dM;
  const askWhere = pmA[YR] != null ? `im Postleitzahlgebiet ${current.plz}` : gem.mrk ? "im Landkreis" : `in ${gName}`;
  let head;
  if (NEW_FIRST && ask != null) head = G1 ? `Neue Mietwohnungen kosten in ${gName} ${eur(ask)} je Quadratmeter` : `Neue Mietwohnungen kosten hier ${eur(ask)} je Quadratmeter`;
  else if (rk != null && rk >= 60) head = `Teurer als ${nf(rk)} % der Nachbarschaften in ${gName}`;
  else if (rk != null && rk <= 40) head = `Günstiger als ${nf(100 - rk)} % der Nachbarschaften in ${gName}`;
  else if (me.rent != null && (G1 || me.rentn >= 10)) head = Math.abs(dR) < 3
    ? (G1 ? `In ${gName} zahlt man Mieten wie im Schnitt von ${lName}` : `Hier zahlt man die übliche Miete von ${gName}`)
    : `Mieten ${G1 ? "in " + gName : "hier"} liegen ${nf(Math.abs(dR))} % ${dR > 0 ? "über" : "unter"} dem Schnitt von ${refName}`;
  else head = me.own != null && me.own > 60 ? (G1 ? `${gName}: eine Gemeinde der Eigentümer` : "Eine Nachbarschaft der Eigentümer") : `So wohnt man in ${gName}`;
  $("headline").textContent = head;

  const bits = [];
  if (NEW_FIRST && ask != null) {
    bits.push(`So viel verlangten Vermieter ${YR} in Inseraten ${askWhere}${askD != null ? `, ${nf(Math.abs(askD))} % ${askD >= 0 ? "mehr" : "weniger"} als 2022` : ""}.`);
    if (rk != null) bits.push(`Laut Zensus vom Mai 2022 war die Nachbarschaft schon damals teurer als ${nf(rk)} % der Nachbarschaften in ${gName}.`);
  }
  if (me.rent != null && !(NEW_FIRST && ask != null && rk != null)) bits.push(G1
    ? `Mieter in ${gName} zahlten im Mai 2022 im Schnitt ${eur(me.rent)} kalt je Quadratmeter, in ${lName} waren es ${eur(land.rent)}.`
    : `Mieter ${where} zahlten im Mai 2022 im Schnitt ${eur(me.rent)} kalt je Quadratmeter, ${gName} lag bei ${eur(gem.rent)}.`);
  if (!NEW_FIRST && dM != null) bits.push(`Wer ${YR} in ${current.gem.mrk ? "der Gegend" : gName} eine Wohnung suchte, fand Angebote für ${eur(mr25)} je Quadratmeter, ${nf(Math.abs(dM))} % ${dM >= 0 ? "mehr" : "weniger"} als 2022.`);
  if (fos != null) bits.push(`${pct(fos)} der Wohnungen heizen mit Gas oder Öl.`);
  if (alt != null) bits.push(alt >= 50 ? `Mehr als die Hälfte der Häuser stammt aus der Zeit vor 1949.` : `${pct(alt)} der Häuser wurden vor 1949 gebaut.`);
  if (!G1 && gr != null && Math.abs(gr) >= 2) bits.push(`Seit 2011 ist die Nachbarschaft um ${nf(Math.abs(gr))} % ${gr > 0 ? "gewachsen" : "geschrumpft"}.`);
  $("sumtext").textContent = bits.join(" ");

  const sign = (v, d = 0) => (v > 0 ? "+" : v < 0 ? "−" : "±") + pct(Math.abs(v), d);
  const fig = (v, l, sub) => `<div class="fig"><b>${v}</b><span>${esc(l)}</span>${sub ? `<span class="d">${esc(sub)}</span>` : ""}</div>`;
  const fRent = fig(me.rent != null ? eur(me.rent) : "–", "Nettokaltmiete je m², Mai 2022",
    rk != null ? `teurer als ${nf(rk)} % der Nachbarschaften in ${gName}` : vs(me.rent, ref.rent, refName, eur));
  const fVac = fig(pct(me.vac, 1), "Wohnungen standen leer, Mai 2022", vs(me.vac, ref.vac, refName, v => pct(v, 1)));
  const fFos = fig(pct(fos), "heizen mit Gas oder Öl, Mai 2022", vs(fos, fossil(ref.heat), refName));
  const fAsk = fig(mr25 != null ? eur(mr25) : "–", `Angebotsmiete je m², ${YR}${gem.mrk ? ", Kreis" : ""}`, dM != null ? `${sign(dM)} seit 2022` : "");
  const fAskP = fig(ask != null ? eur(ask) : "–", `Angebotsmiete je m², ${YR}, ${pmA[YR] != null ? "PLZ " + current.plz : gem.mrk ? "Kreis" : gName}`, askD != null ? `${sign(askD)} seit 2022` : "");
  const fEw = fig(ew != null ? nf(ew) : "–", `Einwohner Ende ${EY}`, dEw != null ? `${sign(dEw, 1)} im Jahr ${EY}` : "");
  $("figs").innerHTML = NEW_FIRST ? (G1 ? [fAsk, fEw, fRent, fVac] : [fAskP, fRent, fVac, fFos]).join("") : (G1
    ? [fRent, fAsk, fVac, fig(ew != null ? nf(ew) : "–", `Einwohner Ende ${EY}`, dEw != null ? `${sign(dEw, 1)} im Jahr ${EY}` : "")]
    : [fRent, fVac, fFos, fig(gr == null ? "–" : sign(gr), "Einwohner seit 2011", gr == null ? "" : `${gName}: ${sign(growth(gem))}`)]
  ).join("");

  const rows = (f, fmt, set = "all") => {
    const r0 = G1 ? [[gName, f(gem), true], [lName, f(land)]] : [["Nachbarschaft", f(me), true], [gName, f(gem)]];
    const rr = set === "all" ? [...r0, ...(G1 ? [] : [[lName, f(land)]]), ["Deutschland", f(de)]] : r0;
    const m = Math.max(...rr.map(x => x[1] || 0)) * 1.1;
    return `<div class="bars">${rr.map(([l, v, mine]) => `<span class="${mine ? "me" : ""}">${esc(l)}</span><span class="t ${mine ? "me" : ""}"><i style="width:${v == null || !m ? 0 : Math.min(100, v / m * 100)}%"></i></span><span class="v ${mine ? "me" : ""}">${fmt(v)}</span>`).join("")}</div>`;
  };
  const stack = (groups, get) => {
    const rr = G1 ? [[gName, get(gem)], [lName, get(land)], ["Deutschland", get(de)]] : [["Nachbarschaft", get(me)], [gName, get(gem)], ["Deutschland", get(de)]];
    return `<div class="stack">${rr.map(([l, o]) => {
      const sh = shares(o, groups);
      return `<div class="row"><span>${esc(l)}</span><div class="bar">${sh ? sh.map((v, i) => `<i style="width:${v}%;background:${groups[i].c}" title="${esc(groups[i].k)}: ${nf(v)} %">${v >= 14 ? `<em style="color:${ink(groups[i].c)}">${nf(v)}</em>` : ""}</i>`).join("") : ""}</div></div>`;
    }).join("")}</div><div class="keys">${groups.map(g => `<span style="--c:${g.c}">${esc(g.k)}</span>`).join("")}</div>`;
  };
  const top = (o, groups) => { const sh = shares(o, groups); return sh ? groups.map((g, i) => [g.k, sh[i]]).sort((a, b) => b[1] - a[1])[0] : null; };
  const hTop = top(me.heat, HG), yTop = top(me.years, YG);
  const pre79 = (() => { const sh = shares(me.years, YG); return sh ? sh[0] + sh[1] + sh[2] : null; })();
  const old = (() => { const sh = shares(me.ages, AG); return sh ? sh[4] : null; })();
  const kids = (() => { const sh = shares(me.ages, AG); return sh ? sh[0] : null; })();

  // Seit 2022: Einwohner (Gemeindeverzeichnis) und Angebotsmieten (RWI-GEO-REDX)
  const yrs = Object.keys(mr).sort();
  const pm = current.plzRec?.mr || {}, pm22 = pm["2022"], pm25 = pm[YR];
  const since = {h: NEW_FIRST ? `Aktuell in ${gName}` : G1 ? `Seit 2022 in ${gName}` : `Seit 2022 in Ihrer Gemeinde`, fresh: true,
    say: NEW_FIRST ? `Die neuesten verfügbaren Zahlen für ${gName}: Einwohner bis Ende ${EY} und Angebotsmieten aus Inseraten bis ${YR}.` : `Der Zensus zeigt den Stand vom Mai 2022. Für ${gName} gibt es neuere Zahlen: Einwohner bis Ende ${EY} und Angebotsmieten aus Inseraten bis ${YR}.`,
    body: `<div class="facts wide">${[
      [`Einwohner Ende ${EY}`, ew != null ? nf(ew) : "–", dEw != null ? `${sign(dEw, 1)} zum Vorjahr, Deutschland ${sign(dEwDe, 1)}` : ""],
      [`Angebotsmiete ${YR}${gem.mrk ? " im Kreis" : ""}`, mr25 != null ? eur(mr25) : "–", dM != null ? `${sign(dM)} seit 2022` : ""],
      ...(pm25 != null ? [[`Angebotsmiete ${YR} in PLZ ${current.plz}`, eur(pm25), pm22 != null ? `${sign(delta(pm25, pm22))} seit 2022` : ""]] : []),
    ].map(([l, a, b]) => `<div><span>${esc(l)}</span><b>${esc(a)}</b><small>${esc(b)}</small></div>`).join("")}</div>` +
    (yrs.length > 1 ? (() => {
      const m = Math.max(...yrs.map(y => mr[y])) * 1.1;
      return `<p class="sub">Angebotsmiete je m² ${gem.mrk ? "im Landkreis" : "in " + esc(gName)}, Jahr für Jahr</p><div class="bars">${yrs.map(y =>
        `<span class="${y === YR ? "me" : ""}">${y}</span><span class="t ${y === YR ? "me" : ""}"><i style="width:${mr[y] / m * 100}%"></i></span><span class="v ${y === YR ? "me" : ""}">${eur(mr[y])}</span>`).join("")}</div>`;
    })() : ""),
    use: `Angebotsmieten sind die Preise in Inseraten für Wohnungen, die neu vermietet werden. Sie liegen meist deutlich über dem, was Mieter im Bestand zahlen.${gem.mrk ? ` Für ${gName} gibt es zu wenige Inserate für einen eigenen Wert, deshalb gilt der Wert des Landkreises.` : ""}${dM == null ? " Für diese Gegend reichen die Inserate nicht für einen Vergleich." : ""}`,
    src: ["gv", "redx"]};

  // Kaufpreise je m² aus Inseraten (RWI-GEO-REDX): Eigentumswohnungen (kw) und Häuser (kh)
  const kw = gem.kw || {}, kh = gem.kh || {}, pk = current.plzRec?.kw || {};
  const kYrs = Object.keys(kw).sort();
  const eur0 = v => v == null ? "–" : nf(Math.round(v / 10) * 10) + " €";
  const chg = (o, y) => { const d = delta(o[y], o["2022"]); return d == null ? "" : `${sign(d)} seit 2022`; };
  const kauf = (kw[YR] != null || kh[YR] != null) && {h: `Kaufen in ${gName}`, fresh: true,
    say: `Was Eigentumswohnungen und Häuser ${YR} in Inseraten je Quadratmeter Wohnfläche kosten sollten.`,
    body: `<div class="facts wide">${[
      [`Eigentumswohnung je m²${gem.kwk ? ", Kreis" : ""}`, eur0(kw[YR]), chg(kw, YR)],
      [`Haus je m²${gem.khk ? ", Kreis" : ""}`, eur0(kh[YR]), chg(kh, YR)],
      ...(pk[YR] != null ? [[`Eigentumswohnung je m², PLZ ${current.plz}`, eur0(pk[YR]), chg(pk, YR)]] : []),
    ].map(([l, a, b]) => `<div><span>${esc(l)}</span><b>${esc(a)}</b><small>${esc(b)}</small></div>`).join("")}</div>` +
    (kYrs.length > 1 ? (() => {
      const m = Math.max(...kYrs.map(y => kw[y])) * 1.1;
      return `<p class="sub">Eigentumswohnung je m² ${gem.kwk ? "im Landkreis" : "in " + esc(gName)}, Jahr für Jahr</p><div class="bars">${kYrs.map(y =>
        `<span class="${y === YR ? "me" : ""}">${y}</span><span class="t ${y === YR ? "me" : ""}"><i style="width:${kw[y] / m * 100}%"></i></span><span class="v ${y === YR ? "me" : ""}">${eur0(kw[y])}</span>`).join("")}</div>`;
    })() : ""),
    use: `Das sind Angebotspreise aus Inseraten, bereinigt um Größe, Alter und Ausstattung. Notariell beurkundete Kaufpreise liegen oft darunter.${gem.kwk || gem.khk ? ` Für ${gName} gibt es zu wenige Inserate, deshalb gilt teils der Wert des Landkreises.` : ""}`,
    src: ["redx"]};

  const cards = [
    {h: "Miete", say: me.rent != null ? (G1
      ? `Durchschnittliche Nettokaltmiete je Quadratmeter aller Mietwohnungen in ${gName}.`
      : `Durchschnittliche Nettokaltmiete je Quadratmeter aus ${nf(me.rentn)} Mietwohnungen ${where}. ${rk != null ? `Damit ist die Nachbarschaft teurer als ${nf(rk)} % aller Nachbarschaften in ${gName}.` : ""}`)
      : "Hierfür weist der Zensus keine Mieten aus, meist weil es zu wenige Mietwohnungen gibt.",
      use: "Das sind Bestandsmieten von 2022, keine Angebotspreise. Für die eigene Miete ist der Mietspiegel der Stadt maßgeblich.",
      body: rows(o => o.rent, eur)},
    {h: "Leerstand", say: "Anteil der Wohnungen, die am Stichtag leer standen. Kleine Werte halten die Statistikämter geheim, die Zahl ist deshalb eine Untergrenze.",
      use: `Mieterverbände halten etwa ${W("leerstandReserve") ?? 3} % Leerstand für nötig, damit Umzüge möglich sind. Darunter ist der Markt angespannt.`, src: ["zensus22", "bmv-leerstand"],
      body: rows(o => o.vac, v => pct(v, 1))},
    {h: "Heizung", say: hTop ? `Die meisten Wohnungen heizen ${G1 ? "in " + gName : "hier"} mit ${hTop[0]} (${pct(hTop[1])}).` : "Keine Angaben zur Heizung.",
      use: (() => { const k = W("co2Korridor"), e = W("ets2Start"); return k ? `Der CO₂-Preis auf Gas und Öl liegt derzeit bei ${k[0]} bis ${k[1]} Euro je Tonne. Ab ${e} gilt der EU-Emissionshandel, dann kann er steigen. Fernwärme und Wärmepumpen sind davon weniger betroffen.` : "Steigende CO₂-Preise machen Gas und Öl teurer."; })(), src: ["zensus22", "co2"],
      body: stack(HG, o => o.heat)},
    {h: "Baujahr", say: yTop ? `Die meisten Wohngebäude wurden ${yTop[0] === "vor 1919" ? "vor 1919" : yTop[0] === "ab 2020" ? "ab 2020" : "zwischen " + yTop[0].replace("–", " und ")} gebaut (${pct(yTop[1])}).` : "Keine Angaben zum Baujahr.",
      use: pre79 != null ? `${pct(pre79)} der Häuser wurden bis 1978 gebaut. Die erste Wärmeschutzverordnung kam ${W("waermeschutzAb") ?? 1977}, davor gab es kaum Vorgaben zur Dämmung. Dort ist der Sanierungsbedarf oft hoch.` : "", src: ["zensus22", "wschv"],
      body: stack(YG, o => o.years)},
    {h: "Wer hier wohnt", say: `Rund ${nf(Math.round(me.pop / 10) * 10)} Menschen in ${nf(me.hh)} Haushalten lebten im Mai 2022 ${where}.${kids != null ? ` ${pct(kids)} sind Kinder und Jugendliche, ${pct(old)} sind 65 oder älter.` : ""}`,
      use: "",
      body: stack(AG, o => o.ages) + `<div class="facts">${[
        ["Personen je Haushalt", nf(me.hhs, 1), nf(ref.hhs, 1)],
        ["Durchschnittsalter", nf(me.age, 1) + " Jahre", nf(ref.age, 1) + " Jahre"],
        ["Wohnfläche je Kopf", nf(me.spc) + " m²", nf(ref.spc) + " m²"],
      ].map(([l, a, b]) => `<div><span>${esc(l)}</span><b>${esc(a)}</b><small>${esc(refName)}: ${esc(b)}</small></div>`).join("")}</div>`},
    {h: "Eigentum", say: `In ${pct(me.own)} der bewohnten Wohnungen ${G1 ? "in " + gName + " " : ""}leben die Eigentümer selbst. In ${refName} sind es ${pct(ref.own)}.`,
      use: "Viele Eigentümer bedeuten meist eine ruhige, sesshafte Nachbarschaft. Viele Mieter heißen mehr Wechsel, aber auch mehr Wohnungsangebot.",
      body: rows(o => o.own, v => pct(v), "gem")},
  ];
  cards.splice(NEW_FIRST ? 0 : 1, 0, since, ...(kauf ? [kauf] : []));
  if (!G1) cards.find(c => c.h === "Wer hier wohnt").src = ["zensus22", "zensus11"];
  const badge = c => c.fresh ? `<span class="badge new">${NEW_FIRST ? "Neueste Daten" : "Seit 2022"}</span>` : `<span class="badge">Zensus · Mai 2022</span>`;
  $("cards").innerHTML = cards.map(c => `<article class="card">${badge(c)}<h3>${esc(c.h)}</h3><p class="say">${esc(c.say)}</p>${c.body}${c.use ? `<p class="use">${esc(c.use)}</p>` : ""}<p class="src">${esc(srcLine(c.src || ["zensus22"]))}</p></article>`).join("");
}

// ---------------- Teilen ----------------
$("share").addEventListener("click", async () => {
  const data = {title: "Adress-Check: " + $("headline").textContent, text: $("headline").textContent, url: location.href};
  try {
    if (navigator.share) await navigator.share(data);
    else { const t = $("share").querySelector("span"); await navigator.clipboard.writeText(location.href); t.textContent = "Link kopiert"; setTimeout(() => t.textContent = "Ergebnis teilen", 2000); }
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
const ringData = () => current.mode === "gem" ? {type: "FeatureCollection", features: []} : circle(current.X, current.Y, current.r);
const zoom = () => current.mode === "gem" ? 12.4 : current.r > 500 ? 13 : 14.3;
function drawMap() {
  if (!current) return;
  legend();
  const {cells, s} = current;
  const fc = {type: "FeatureCollection", features: cells.map(c => ({type: "Feature", properties: {v: layer.f(c), i: cells.indexOf(c)}, geometry: {type: "Polygon", coordinates: cellPoly(c)}}))};
  fc.features.forEach(f => { if (f.properties.v == null) delete f.properties.v; });
  const color = ["case", ["has", "v"], ["step", ["get", "v"], RAMP[0], ...layer.stops.flatMap((st, i) => [st, RAMP[i + 1]])], "#c8c8c8"];
  if (!map) {
    maplibregl.setWorkerUrl("vendor/maplibre-gl/maplibre-gl-csp-worker.js");
    map = new maplibregl.Map({container: "map", style: "https://tiles.openfreemap.org/styles/positron", center: [s.lon, s.lat], zoom: zoom(), attributionControl: {compact: true}, cooperativeGestures: matchMedia("(pointer:coarse)").matches});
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
    map.getSource("ring").setData(ringData());
    map.setPaintProperty("cells", "fill-color", color);
    map.flyTo({center: [s.lon, s.lat], zoom: zoom(), essential: false, duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 900});
  } else map.once("load", () => drawMap());
  marker?.remove(); marker = null;
  if (current.mode !== "gem") marker = new maplibregl.Marker({color: "#121212"}).setLngLat([s.lon, s.lat]).addTo(map);
}
function addLayers(fc, color) {
  const before = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  map.addSource("cells", {type: "geojson", data: fc});
  map.addLayer({id: "cells", type: "fill", source: "cells", paint: {"fill-color": color, "fill-opacity": 0.72, "fill-outline-color": "rgba(255,255,255,0.6)"}}, before);
  map.addSource("ring", {type: "geojson", data: ringData()});
  map.addLayer({id: "ring", type: "line", source: "ring", paint: {"line-color": "#121212", "line-width": 2, "line-dasharray": [2, 1.5]}});
}

// ---------------- Start ----------------
const sp = new URL(location.href).searchParams;
const start = sp.get("adresse"), sPlz = sp.get("plz"), sGem = sp.get("gemeinde");
if (sPlz && /^\d{5}$/.test(sPlz)) {
  $("q").value = sPlz;
  gemData().then(G => plzSearch(sPlz, sGem && G.codes.includes(sGem) ? G.codes.indexOf(sGem) : undefined))
    .catch(e => { console.error(e); status("Das hat nicht geklappt: " + e.message, true); });
} else if (start) { $("q").value = start; $("search").requestSubmit(); }
gemData().catch(() => status("Die Daten konnten nicht geladen werden. Bitte die Seite über einen Webserver öffnen.", true));
qData().then(q => {
  Q = q; if (!q) return;
  // Datenstand anzeigen und selbst warnen, wenn Hauptdaten ihr zulässiges Alter überschreiten
  $("stand").innerHTML = ["redx", "gv", "zensus22"].map(k => q.quellen[k]).filter(Boolean)
    .map(v => `<li><span>${esc(v.name)}</span><b>${esc(monthYear(v.stand))}</b></li>`).join("");
  const old = Object.values(q.quellen).filter(v => v.rolle === "haupt" && v.maxAlterMonate && monthsSince(v.stand) > v.maxAlterMonate);
  const due = Object.values(q.werte).filter(v => new Date(v.pruefenBis) < new Date());
  if (old.length || due.length) {
    $("stale").hidden = false;
    $("stale").textContent = old.length
      ? `Hinweis: ${old.map(v => v.name).join(", ")} ${old.length > 1 ? "sind" : "ist"} älter als vorgesehen. Neuere Daten werden geprüft.`
      : "Hinweis: Einige Erläuterungswerte werden gerade überprüft.";
  }
  if (current) render();
});

// Tab-Leiste unten auf dem Handy: springt zu den Abschnitten und zeigt, wo man ist
const TABS = [["ov", "result"], ["map", "mapsec"], ["det", "cards"], ["met", "method"]];
document.querySelectorAll("#tabbar a").forEach(a => a.addEventListener("click", e => {
  e.preventDefault();
  $(a.getAttribute("href").slice(1)).scrollIntoView({behavior: reduce.matches ? "auto" : "smooth", block: "start"});
}));
const seen = new Map();
const tabObs = new IntersectionObserver(es => {
  es.forEach(e => seen.set(e.target.id, e.isIntersecting ? e.intersectionRatio : 0));
  let best = null, bv = 0;
  for (const [, id] of TABS) if ((seen.get(id) || 0) > bv) { bv = seen.get(id); best = id; }
  if (best) document.querySelectorAll("#tabbar a").forEach(a => a.setAttribute("aria-current", a.getAttribute("href") === "#" + best ? "page" : "false"));
}, {threshold: [0, .15, .4, .7]});
TABS.forEach(([, id]) => $(id) && tabObs.observe($(id)));

// Einbettung als iframe: nur die Höhe an die Elternseite melden
if (window.parent !== window) new ResizeObserver(() => window.parent.postMessage({type: "adress-check:height", height: document.documentElement.scrollHeight}, "*")).observe(document.body);
}
