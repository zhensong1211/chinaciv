// Geometry for the China map: Albers equal-area (China parameters), map-km projection (origin top-left,
// y down), pointy-top odd-r hex grid, polygon shapes + bucket index. Mirrors the original pipeline's
// core/geo.py and core/hexgrid.py so the browser's hex.js agrees exactly.
export const R_EARTH_KM = 6371.0088;
const SQRT3 = Math.sqrt(3);

export class Albers {
  constructor(lat1 = 25, lat2 = 47, lat0 = 35, lon0 = 105) {
    const r = Math.PI / 180;
    const p1 = lat1 * r, p2 = lat2 * r, p0 = lat0 * r;
    this.lon0 = lon0 * r;
    this.n = (Math.sin(p1) + Math.sin(p2)) / 2;
    this.c = Math.cos(p1) ** 2 + 2 * this.n * Math.sin(p1);
    this.rho0 = R_EARTH_KM * Math.sqrt(this.c - 2 * this.n * Math.sin(p0)) / this.n;
  }
  fwd(lon, lat) {
    const r = Math.PI / 180;
    const rho = R_EARTH_KM * Math.sqrt(this.c - 2 * this.n * Math.sin(lat * r)) / this.n;
    const theta = this.n * (lon * r - this.lon0);
    return [rho * Math.sin(theta), this.rho0 - rho * Math.cos(theta)];
  }
  inverse(x, y) {
    const dy = this.rho0 - y;
    const rho = Math.hypot(x, dy);
    const theta = Math.atan2(x, dy);
    const s = (this.c - (rho * this.n / R_EARTH_KM) ** 2) / (2 * this.n);
    return [ (this.lon0 + theta / this.n) * 180 / Math.PI, Math.asin(Math.max(-1, Math.min(1, s))) * 180 / Math.PI ];
  }
}

export class MapProjection {
  constructor(minX, maxY, margin = 200) { this.minX = minX; this.maxY = maxY; this.margin = margin; this.a = new Albers(); }
  fwd(lon, lat) { const [x, y] = this.a.fwd(lon, lat); return [x - this.minX + this.margin, this.maxY - y + this.margin]; }
  inverse(x, y) { return this.a.inverse(x + this.minX - this.margin, this.maxY + this.margin - y); }
}

export class HexGrid {
  constructor(radius, cols, rows) { this.radius = radius; this.cols = cols; this.rows = rows; this.size = cols * rows; }
  static covering(width, height, radius) {
    return new HexGrid(radius, Math.ceil(width / (SQRT3 * radius)) + 1, Math.ceil(height / (1.5 * radius)) + 1);
  }
  index(col, row) { return row * this.cols + col; }
  colRow(i) { return [i % this.cols, Math.floor(i / this.cols)]; }
  center(col, row) { return [SQRT3 * this.radius * (col + 0.5 * (row & 1)), 1.5 * this.radius * row]; }
  cellAt(x, y) {
    const q = (SQRT3 / 3 * x - y / 3) / this.radius, r = (2 / 3 * y) / this.radius;
    let cx = q, cz = r, cy = -cx - cz;
    let rx = Math.floor(cx + 0.5), ry = Math.floor(cy + 0.5), rz = Math.floor(cz + 0.5);
    const dx = Math.abs(rx - cx), dy = Math.abs(ry - cy), dz = Math.abs(rz - cz);
    if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
    const row = rz, col = rx + ((row - (row & 1)) >> 1);
    return col >= 0 && col < this.cols && row >= 0 && row < this.rows ? this.index(col, row) : -1;
  }
  neighbours(i) {
    const [col, row] = this.colRow(i);
    const off = row & 1 ? [[1, 0], [1, 1], [0, 1], [-1, 0], [0, -1], [1, -1]] : [[1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]];
    const out = [];
    for (const [dc, dr] of off) {
      const c = col + dc, r = row + dr;
      if (c >= 0 && c < this.cols && r >= 0 && r < this.rows) out.push(this.index(c, r));
    }
    return out;
  }
  toDict() { return { radius: this.radius, cols: this.cols, rows: this.rows }; }
}

function ringContains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export class Shape {
  constructor(rings) {
    this.rings = rings.filter(r => r.length >= 3);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of this.rings) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    this.bbox = this.rings.length ? [x0, y0, x1, y1] : [0, 0, 0, 0];
  }
  contains(x, y) {
    const [x0, y0, x1, y1] = this.bbox;
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    let inside = false;
    for (const r of this.rings) if (ringContains(r, x, y)) inside = !inside;
    return inside;
  }
}

export class ShapeIndex {
  constructor(shapes, cellKm = 100) {
    this.shapes = shapes; this.cell = cellKm; this.buckets = new Map();
    shapes.forEach((s, k) => {
      const [x0, y0, x1, y1] = s.bbox;
      for (let gx = Math.floor(x0 / cellKm); gx <= Math.floor(x1 / cellKm); gx++)
        for (let gy = Math.floor(y0 / cellKm); gy <= Math.floor(y1 / cellKm); gy++) {
          const key = gx + "," + gy;
          if (!this.buckets.has(key)) this.buckets.set(key, []);
          this.buckets.get(key).push(k);
        }
    });
  }
  locate(x, y) {
    for (const k of this.buckets.get(Math.floor(x / this.cell) + "," + Math.floor(y / this.cell)) || [])
      if (this.shapes[k].contains(x, y)) return k;
    return -1;
  }
}

export function geojsonRings(geom) {
  const t = geom.type, c = geom.coordinates;
  const polys = t === "Polygon" ? [c] : t === "MultiPolygon" ? c : [];
  return polys.flatMap(poly => poly.map(ring => ring.map(p => [p[0], p[1]])));
}
export function geojsonLines(geom) {
  const t = geom.type, c = geom.coordinates;
  const lines = t === "LineString" ? [c] : t === "MultiLineString" ? c : [];
  return lines.map(line => line.map(p => [p[0], p[1]]));
}
// Project a lon/lat ring list into map km.
export function projectRings(rings, proj) { return rings.map(r => r.map(([lon, lat]) => proj.fwd(lon, lat))); }

// Clip a polyline (map km) to the map rectangle; returns runs of inside points.
export function clipPolyline(pts, w, h) {
  const runs = []; let cur = [];
  const inside = ([x, y]) => x >= 0 && x <= w && y >= 0 && y <= h;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (inside(p)) { cur.push(p); continue; }
    if (cur.length) { runs.push(cur); cur = []; }
  }
  if (cur.length) runs.push(cur);
  return runs;
}

// Douglas-Peucker-ish simplification by minimum spacing (km).
export function simplify(pts, minKm) {
  const out = [];
  for (const p of pts) {
    if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) >= minKm) out.push(p);
  }
  if (out.length && pts.length && out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
  return out;
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);