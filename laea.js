// LAEA Europa (EPSG:3035) auf GRS80, nach Snyder (1987), ohne Bibliothek
const LAEA = (() => {
  const a = 6378137, f = 1 / 298.257222101, e2 = 2 * f - f * f, e = Math.sqrt(e2), d2r = Math.PI / 180;
  const lat0 = 52 * d2r, lon0 = 10 * d2r, x0 = 4321000, y0 = 3210000;
  const q = s => (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e));
  const qp = q(1), Rq = a * Math.sqrt(qp / 2), b1 = Math.asin(q(Math.sin(lat0)) / qp);
  const D = a * Math.cos(lat0) / Math.sqrt(1 - e2 * Math.sin(lat0) ** 2) / (Rq * Math.cos(b1));
  const e4 = e2 * e2, e6 = e4 * e2;
  return {
    forward([lon, lat]) {
      const b = Math.asin(q(Math.sin(lat * d2r)) / qp), dl = lon * d2r - lon0;
      const B = Rq * Math.sqrt(2 / (1 + Math.sin(b1) * Math.sin(b) + Math.cos(b1) * Math.cos(b) * Math.cos(dl)));
      return [x0 + B * D * Math.cos(b) * Math.sin(dl), y0 + B / D * (Math.cos(b1) * Math.sin(b) - Math.sin(b1) * Math.cos(b) * Math.cos(dl))];
    },
    inverse([x, y]) {
      const X = x - x0, Y = y - y0, r = Math.hypot(X / D, D * Y);
      if (!r) return [lon0 / d2r, lat0 / d2r];
      const C = 2 * Math.asin(r / (2 * Rq));
      const b = Math.asin(Math.cos(C) * Math.sin(b1) + D * Y * Math.sin(C) * Math.cos(b1) / r);
      const lon = lon0 + Math.atan2(X * Math.sin(C), D * Math.cos(b1) * Math.cos(C) * r - D * D * Y * Math.sin(b1) * Math.sin(C));
      const lat = b + (e2 / 3 + 31 * e4 / 180 + 517 * e6 / 5040) * Math.sin(2 * b) + (23 * e4 / 360 + 251 * e6 / 3780) * Math.sin(4 * b) + 761 * e6 / 45360 * Math.sin(6 * b);
      return [lon / d2r, lat / d2r];
    },
  };
})();
if (typeof module !== "undefined") module.exports = LAEA;
