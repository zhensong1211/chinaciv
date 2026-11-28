// 中国版数据管线：读取 raw/ 边界与高程，合成地表覆盖，派生城市/省级/透镜/图层数据，
// 输出 web/data/*.json（契约见 _reference 原项目 docs/DATA_CONTRACTS.md，坐标为 map km，y 向下）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Albers, MapProjection, HexGrid, Shape, ShapeIndex, geojsonRings, geojsonLines, projectRings, clipPolyline, simplify, dist } from "./geo.mjs";
import { PROVINCES, PROVINCE_MIX } from "./data/provinces.mjs";
import { CITIES } from "./data/cities.mjs";
import { RESOURCE_TYPES, RESOURCES, WONDERS_NATURAL, WONDERS_UNIVERSITIES, WONDERS_LANDMARKS, PORTS, AIRPORTS, MILITARY, DISASTER_EVENTS, HERITAGE_COUNT, CULTURE_REGIONS } from "./data/sites.mjs";
import { EXPRESSWAYS, RAIL_LINES, COVER_REGIONS, RIVER_NAMES, CULTURE_DEFAULT, CULTURE_OVERRIDE, PROVINCE_STATS } from "./data/linears.mjs";

const __dir = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.join(__dir, "raw");
const OUT = path.join(__dir, "..", "web", "data");
fs.mkdirSync(OUT, { recursive: true });
const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(RAW, f), "utf8"));
const write = (name, obj) => { fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj)); console.log("  ✓", name, (fs.statSync(path.join(OUT, name)).size / 1024).toFixed(0) + "kB"); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = (a) => a.reduce((s, x) => s + (x || 0), 0);

// ---- 投影与网格 ---------------------------------------------------------------
const albers = new Albers(25, 47, 35, 105);
// 地图范围：lon 73–135, lat 18–54（大陆＋海南＋台湾），采样边界求 min/max。
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
for (let lon = 73; lon <= 135; lon += 1) for (const lat of [18, 54]) { const [x, y] = albers.fwd(lon, lat); minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
for (let lat = 18; lat <= 54; lat += 1) for (const lon of [73, 135]) { const [x, y] = albers.fwd(lon, lat); minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
const MARGIN = 200;
const proj = new MapProjection(minX, maxY, MARGIN);
const WIDTH = maxX - minX + 2 * MARGIN, HEIGHT = maxY - minY + 2 * MARGIN;
const RADIUS = 25;
const grid = HexGrid.covering(WIDTH, HEIGHT, RADIUS);
const N = grid.size;
console.log(`grid ${grid.cols}×${grid.rows} = ${N} cells, map ${WIDTH.toFixed(0)}×${HEIGHT.toFixed(0)} km`);

// ---- 边界形状 -----------------------------------------------------------------
const provFeatures = readJSON("100000_full.json").features.filter(f => f.properties.adcode && f.properties.adcode !== 100000 && f.properties.adcode !== "100000_JD");
const provShapes = [], provCodeToIdx = new Map();
PROVINCES.forEach((p, idx) => {
  const f = provFeatures.find(f => String(f.properties.adcode) === p[0]);
  const rings = f ? projectRings(geojsonRings(f.geometry), proj) : [];
  provShapes.push(new Shape(rings)); provCodeToIdx.set(p[0], idx);
});
const provIndex = new ShapeIndex(provShapes, 100);

// 地级单元（直辖市辖区作为县级单元；台港澳用省级轮廓作单一单元）。
const prefUnits = []; // {code, name, provCode, shape}
const MUNICIPAL = new Set(["110000", "120000", "310000", "500000"]);
const SINGLE = new Set(["710000", "810000", "820000"]);
for (const p of PROVINCES) {
  const code = p[0];
  if (SINGLE.has(code)) {
    const f = provFeatures.find(f => String(f.properties.adcode) === code);
    prefUnits.push({ code, name: p[2], provCode: code, shape: new Shape(f ? projectRings(geojsonRings(f.geometry), proj) : []) });
    continue;
  }
  let feats = [];
  try { feats = readJSON(`${code}_full.json`).features || []; } catch { feats = []; }
  feats = feats.filter(f => f.properties && f.properties.adcode && String(f.properties.adcode) !== "460300"); // 排除三沙
  if (!feats.length) { const f = provFeatures.find(f => String(f.properties.adcode) === code); if (f) feats = [f]; }
  for (const f of feats) {
    prefUnits.push({ code: String(f.properties.adcode), name: f.properties.name, provCode: code, shape: new Shape(projectRings(geojsonRings(f.geometry), proj)) });
  }
}
const prefShapes = prefUnits.map(u => u.shape);
const prefIndex = new ShapeIndex(prefShapes, 80);
const prefCodeToIdx = new Map(prefUnits.map((u, i) => [u.code, i]));
console.log(`prefecture units: ${prefUnits.length}`);

// 外国陆地（战争迷雾）：Natural Earth 国家，排除中国。
const countries = readJSON("ne_50m_admin_0_countries.geojson").features;
const foreignShapes = [];
for (const f of countries) {
  const name = f.properties.NAME || f.properties.ADMIN || "";
  if (name === "China") continue;
  const rings = geojsonRings(f.geometry);
  // 仅保留与中国范围相交的国家，减少开销。
  const lonlat = rings.flat();
  if (!lonlat.some(([lon, lat]) => lon >= 60 && lon <= 150 && lat >= 5 && lat <= 60)) continue;
  foreignShapes.push(new Shape(projectRings(rings, proj)));
}
const foreignIndex = new ShapeIndex(foreignShapes, 150);

// ---- ETOPO 高程 ---------------------------------------------------------------
const ETOPO_LAT0 = 15, ETOPO_LON0 = 70, ETOPO_STEP = 5 / 60;
const etopoLines = fs.readFileSync(path.join(RAW, "etopo_china.csv"), "utf8").split("\n");
const ETOPO_COLS = Math.round((138 - 70) / ETOPO_STEP) + 1;
const ETOPO_ROWS = Math.round((55 - 15) / ETOPO_STEP) + 1;
const etopo = new Float32Array(ETOPO_ROWS * ETOPO_COLS).fill(NaN);
for (let i = 2; i < etopoLines.length; i++) {
  const line = etopoLines[i]; if (!line) continue;
  const c1 = line.indexOf(","), c2 = line.indexOf(",", c1 + 1);
  const lat = +line.slice(0, c1), lon = +line.slice(c1 + 1, c2), alt = +line.slice(c2 + 1);
  const r = Math.round((lat - ETOPO_LAT0) / ETOPO_STEP), c = Math.round((lon - ETOPO_LON0) / ETOPO_STEP);
  if (r >= 0 && r < ETOPO_ROWS && c >= 0 && c < ETOPO_COLS) etopo[r * ETOPO_COLS + c] = alt;
}
const elevAt = (lon, lat) => {
  const r = Math.round((lat - ETOPO_LAT0) / ETOPO_STEP), c = Math.round((lon - ETOPO_LON0) / ETOPO_STEP);
  if (r < 0 || r >= ETOPO_ROWS || c < 0 || c >= ETOPO_COLS) return NaN;
  return etopo[r * ETOPO_COLS + c];
};

// ---- 湖泊 ---------------------------------------------------------------------
const lakeShapes = readJSON("ne_10m_lakes.geojson").features
  .filter(f => { const ll = geojsonRings(f.geometry).flat(); return ll.some(([lon, lat]) => lon >= 73 && lon <= 135 && lat >= 18 && lat <= 54); })
  .map(f => new Shape(projectRings(geojsonRings(f.geometry), proj)));
const lakeIndex = new ShapeIndex(lakeShapes, 80);

// ---- 逐格采样 -----------------------------------------------------------------
const cornerAng = Array.from({ length: 6 }, (_, k) => (30 + 60 * k) * Math.PI / 180);
const owner = new Int16Array(N).fill(-1);
const county = new Int32Array(N).fill(-1);
const elev = new Int32Array(N);
const elevMax = new Int32Array(N);
const water = new Uint8Array(N);
const relief = new Uint8Array(N);
const cellLon = new Float32Array(N), cellLat = new Float32Array(N);
const countySamples = Array.from({ length: N }, () => []);
const sampleElev = Array.from({ length: N }, () => []); // land sample elevations for relief

for (let i = 0; i < N; i++) {
  const [col, row] = grid.colRow(i);
  const [cx, cy] = grid.center(col, row);
  const pts = [[cx, cy]];
  for (const a of cornerAng) pts.push([cx + Math.cos(a) * RADIUS * 0.6, cy + Math.sin(a) * RADIUS * 0.6]);
  const provVotes = new Map(), prefVotes = new Map();
  let landCount = 0, foreignCount = 0;
  const landElevs = [], allElevs = [];
  for (const [x, y] of pts) {
    const [lon, lat] = proj.inverse(x, y);
    const e = elevAt(lon, lat);
    if (Number.isFinite(e)) allElevs.push(e);
    const pv = provIndex.locate(x, y);
    const pf = prefIndex.locate(x, y);
    if (pv >= 0) {
      landCount++;
      provVotes.set(pv, (provVotes.get(pv) || 0) + 1);
      if (pf >= 0) { prefVotes.set(pf, (prefVotes.get(pf) || 0) + 1); countySamples[i].push(pf); }
      if (Number.isFinite(e)) landElevs.push(e);
    } else {
      countySamples[i].push(-1);
      if (foreignIndex.locate(x, y) >= 0) foreignCount++;
    }
  }
  const [clon, clat] = proj.inverse(cx, cy);
  cellLon[i] = clon; cellLat[i] = clat;
  const majority = (m) => { let best = -1, bn = 0; for (const [k, n] of m) if (n > bn) { bn = n; best = k; } return best; };
  if (landCount >= 4) {
    owner[i] = majority(provVotes);
    county[i] = prefVotes.size ? majority(prefVotes) : -1;
    const mean = landElevs.length ? sum(landElevs) / landElevs.length : 0;
    elev[i] = Math.round(mean);
    elevMax[i] = Math.round(landElevs.length ? Math.max(...landElevs) : mean);
    water[i] = 0;
    sampleElev[i] = landElevs;
  } else if (foreignCount >= 4) {
    owner[i] = -2;
    const le = allElevs.filter(e => e > 0);
    elev[i] = Math.round(le.length ? sum(le) / le.length : 0);
    elevMax[i] = elev[i];
  } else {
    owner[i] = -1;
    const depths = allElevs.filter(e => e <= 0);
    let d = depths.length ? sum(depths) / depths.length : -4000;
    if (lakeIndex.locate(cx, cy) >= 0) { water[i] = 3; elev[i] = Math.round(Math.min(d, 0)); }
    else { water[i] = 1; elev[i] = Math.round(d); }
    elevMax[i] = 0;
  }
}
// 海岸：邻接陆地或水深浅于 200 m。
for (let i = 0; i < N; i++) {
  if (water[i] !== 1) continue;
  if (elev[i] > -200) { water[i] = 2; continue; }
  for (const j of grid.neighbours(i)) if (owner[j] >= 0) { water[i] = 2; break; }
}
// 地貌
for (let i = 0; i < N; i++) {
  if (owner[i] < 0) { relief[i] = 0; continue; }
  const es = sampleElev[i];
  if (!es.length) { relief[i] = 0; continue; }
  const mean = sum(es) / es.length;
  const std = Math.sqrt(sum(es.map(e => (e - mean) ** 2)) / es.length);
  let cls = mean >= 2700 ? 3 : (std >= 260 || mean >= 2300) ? 2 : std >= 85 ? 1 : 0;
  // 谷底缓和：低 60% 样本平坦低地。
  const sorted = [...es].sort((a, b) => a - b);
  const low = sorted.slice(0, Math.max(1, Math.ceil(es.length * 0.6)));
  const lmean = sum(low) / low.length, lspread = Math.max(...low) - Math.min(...low);
  if (cls > 0 && lspread < 60 && lmean < 400) cls--;
  relief[i] = cls;
}

// ---- 地表覆盖合成 -------------------------------------------------------------
const coverRegionShapes = COVER_REGIONS.map(r => ({ cover: r.cover, shape: new Shape(r.poly.map(([lon, lat]) => proj.fwd(lon, lat))) }));
const coverRegionIndex = new ShapeIndex(coverRegionShapes.map(r => r.shape), 100);
// 城市中心（用于城镇化 developed）。
const cityPts = CITIES.filter(c => c[0] !== "460300").map(c => { const [x, y] = proj.fwd(c[3], c[4]); return { x, y, pop: c[5] * 1e4 }; });
const cover = new Uint8Array(N);
const pct = { forest: new Uint8Array(N), crop: new Uint8Array(N), pasture: new Uint8Array(N), grass: new Uint8Array(N), shrub: new Uint8Array(N), wetland: new Uint8Array(N), developed: new Uint8Array(N) };
const COVER_PCT = { // 模板：forest,crop,pasture,grass,shrub,wetland
  1: [70, 8, 4, 10, 4, 2], 2: [72, 5, 4, 10, 5, 2], 3: [68, 8, 5, 11, 4, 2],
  4: [4, 3, 8, 20, 60, 1], 5: [6, 8, 30, 50, 4, 1], 6: [6, 10, 55, 24, 3, 1],
  7: [8, 72, 6, 8, 2, 2], 8: [12, 10, 8, 15, 5, 48], 9: [6, 10, 4, 12, 3, 1],
  10: [1, 1, 6, 18, 30, 1], 11: [0, 0, 2, 8, 20, 0],
};
for (let i = 0; i < N; i++) {
  if (owner[i] < 0) continue;
  const [x, y] = grid.center(...grid.colRow(i));
  const e = elev[i], lat = cellLat[i], lon = cellLon[i];
  let cv = 0;
  const rk = coverRegionIndex.locate(x, y);
  if (rk >= 0) cv = coverRegionShapes[rk].cover;
  else {
    if (e >= 5200) cv = 11; else if (e >= 4200) cv = 10; else if (e >= 3000) cv = 5;
    else if (lon <= 100 && e < 3000) cv = 4;
    else if (lat >= 43) cv = 5;
    else if (lat < 32 && e > 500) cv = 2;
    else cv = 7;
  }
  // 城镇化：靠近大城市中心。
  let dev = 0;
  for (const c of cityPts) {
    const d = Math.hypot(x - c.x, y - c.y);
    const r = 8 + Math.sqrt(c.pop / 1e4) * 1.1; // km
    if (d < r * 2.2) dev += (c.pop / 1e6) * Math.exp(-((d / r) ** 2)) * 22;
  }
  dev = clamp(Math.round(dev), 0, 95);
  if (dev >= 30) cv = 9;
  cover[i] = cv;
  const t = COVER_PCT[cv] || COVER_PCT[7];
  const free = 100 - dev;
  const tot = sum(t);
  pct.forest[i] = Math.round(t[0] / tot * free);
  pct.crop[i] = Math.round(t[1] / tot * free);
  pct.pasture[i] = Math.round(t[2] / tot * free);
  pct.grass[i] = Math.round(t[3] / tot * free);
  pct.shrub[i] = Math.round(t[4] / tot * free);
  pct.wetland[i] = Math.round(t[5] / tot * free);
  pct.developed[i] = dev;
}

// ---- 河流 ---------------------------------------------------------------------
const riverFeats = readJSON("ne_10m_rivers_lake_centerlines_scale_rank.geojson").features;
const rivers = [];
const seenRiver = new Set();
for (const f of riverFeats) {
  const nm = f.properties.name || "";
  let match = null;
  for (const key of Object.keys(RIVER_NAMES)) if (nm.includes(key)) { match = RIVER_NAMES[key]; break; }
  if (!match) continue;
  const [cn, rank] = match;
  const lines = geojsonLines(f.geometry);
  for (const line of lines) {
    const projected = line.map(([lon, lat]) => proj.fwd(lon, lat));
    for (const run of clipPolyline(projected, WIDTH, HEIGHT)) {
      const pts = simplify(run, 6);
      if (pts.length < 3) continue;
      const key = cn + ":" + pts[0].map(v => v.toFixed(0)).join(",");
      if (seenRiver.has(key)) continue; seenRiver.add(key);
      rivers.push({ name: cn, rank, pts: pts.flat().map(v => +v.toFixed(1)) });
    }
  }
}
rivers.sort((a, b) => a.rank - b.rank);

// ---- world.json ---------------------------------------------------------------
const states = PROVINCES.map(p => ({ fips: p[0], abbr: p[1], name: p[2] }));
const counties = prefUnits.map(u => ({ geoid: u.code, name: u.name }));
const tables = {
  water: [
    { id: 0, name: "陆地" }, { id: 1, name: "海洋", color: "#1b4266", rule: "水深大于 200 m 的开阔海域" },
    { id: 2, name: "近海", color: "#2a5f8f", rule: "邻接陆地或水深浅于 200 m" }, { id: 3, name: "湖泊", color: "#3a7ca5", rule: "内陆湖泊" },
  ],
  relief: [
    { id: 0, name: "平原", rule: "起伏小于 85 m" }, { id: 1, name: "丘陵", rule: "起伏 85 m 以上" },
    { id: 2, name: "山地", rule: "起伏 260 m 以上或均高 2300 m 以上" }, { id: 3, name: "高峰", rule: "均高 2700 m 以上" },
  ],
  cover: [
    { id: 0, key: "none", name: "无数据" },
    { id: 1, key: "forest_deciduous", name: "落叶林", color: "#5f8a3a" },
    { id: 2, key: "forest_evergreen", name: "常绿林", color: "#3f7a35" },
    { id: 3, key: "forest_mixed", name: "混交林", color: "#4f7a45" },
    { id: 4, key: "scrub", name: "荒漠灌丛", color: "#c2a878" },
    { id: 5, key: "grassland", name: "草原", color: "#9bb06a" },
    { id: 6, key: "pasture", name: "牧区", color: "#a8b878" },
    { id: 7, key: "cropland", name: "耕地", color: "#c9b458" },
    { id: 8, key: "wetland", name: "湿地", color: "#6a9a8a" },
    { id: 9, key: "urban", name: "城镇", color: "#9a8a7a" },
    { id: 10, key: "barren", name: "裸岩", color: "#b0a898" },
    { id: 11, key: "ice", name: "冰雪", color: "#e8eef2" },
  ],
};
const world = {
  version: 2, grid: grid.toDict(), width: +WIDTH.toFixed(1), height: +HEIGHT.toFixed(1), margin: MARGIN,
  owner: Array.from(owner), county: Array.from(county), elev: Array.from(elev), elev_max: Array.from(elevMax),
  water: Array.from(water), relief: Array.from(relief), cover: Array.from(cover),
  pct: Object.fromEntries(Object.entries(pct).map(([k, a]) => [k, Array.from(a)])),
  tables, states, counties, rivers,
};
write("world.json", world);
const landCells = []; for (let i = 0; i < N; i++) if (owner[i] >= 0) landCells.push(i);
const cellArea = (3 * Math.sqrt(3) / 2) * RADIUS * RADIUS; // km²

// ---- 城市 ---------------------------------------------------------------------
const INDUSTRY_KEYS = ["agriculture","mining","construction","manufacturing","wholesale","retail","transportation","utilities","information","finance","real_estate","professional","management","admin","education","health","arts","accommodation","other","public_admin"];
const NAT_SHARE = { agriculture:.225,mining:.006,construction:.075,manufacturing:.185,wholesale:.035,retail:.085,transportation:.045,utilities:.012,information:.018,finance:.022,real_estate:.018,professional:.028,management:.002,admin:.022,education:.055,health:.045,arts:.012,accommodation:.055,other:.030,public_admin:.025 };
const TYPE_MOD = {
  capital:{public_admin:1.8,education:1.5,professional:1.3,health:1.3},
  muni:{public_admin:1.5,education:1.4,professional:1.3,finance:1.3},
  tech:{professional:2.6,information:2.4,manufacturing:1.2,education:1.4},
  finance:{finance:3.0,professional:1.6,real_estate:1.5,information:1.3},
  industrial:{manufacturing:1.6,construction:1.2,mining:1.1},
  port:{transportation:2.2,wholesale:1.8,manufacturing:1.2},
  tourism:{arts:2.6,accommodation:2.2,retail:1.3},
  energy:{mining:3.5,utilities:1.8,manufacturing:1.1},
  border:{public_admin:1.5,transportation:1.3,agriculture:1.2},
  agri:{agriculture:1.6,accommodation:0.8},
  comprehensive:{},
};
function cityJobs(pop, mix, type) {
  const employed = Math.round(pop * 0.60);
  const [p, s, t] = mix;
  const jobs = {};
  jobs.agriculture = Math.round(employed * p / 100);
  const secTot = employed * s / 100;
  const secBase = { manufacturing:.72, construction:.20, mining:.05, utilities:.03 };
  const mod = TYPE_MOD[type] || {};
  let secW = {}; let sw = 0;
  for (const k in secBase) { secW[k] = secBase[k] * (mod[k] || 1); sw += secW[k]; }
  for (const k in secBase) jobs[k] = Math.round(secTot * secW[k] / sw);
  const terKeys = INDUSTRY_KEYS.filter(k => !["agriculture","manufacturing","construction","mining","utilities"].includes(k));
  const terTot = employed * t / 100;
  let tw = 0; const terW = {};
  for (const k of terKeys) { terW[k] = NAT_SHARE[k] * (mod[k] || 1); tw += terW[k]; }
  for (const k of terKeys) jobs[k] = Math.round(terTot * terW[k] / tw);
  return { employed, jobs };
}
function gdpByIndustry(gdp, mix, type) {
  const [p, s, t] = mix; const out = {}; const mod = TYPE_MOD[type] || {};
  out.agriculture = gdp * p / 100;
  const secTot = gdp * s / 100; const secBase = { manufacturing:.78, construction:.16, mining:.04, utilities:.02 };
  let sw = 0; const secW = {}; for (const k in secBase) { secW[k] = secBase[k] * (mod[k] || 1); sw += secW[k]; }
  for (const k in secBase) out[k] = secTot * secW[k] / sw;
  const terKeys = INDUSTRY_KEYS.filter(k => !["agriculture","manufacturing","construction","mining","utilities"].includes(k));
  const terTot = gdp * t / 100; let tw = 0; const terW = {};
  for (const k of terKeys) { terW[k] = NAT_SHARE[k] * (mod[k] || 1); tw += terW[k]; }
  for (const k of terKeys) out[k] = terTot * terW[k] / tw;
  return out;
}
const nearestLand = (x, y, maxRing = 3) => {
  let c = grid.cellAt(x, y);
  if (c >= 0 && owner[c] >= 0) return c;
  let best = -1, bd = Infinity;
  for (const i of landCells) {
    const [cx, cy] = grid.center(...grid.colRow(i));
    const d = Math.hypot(cx - x, cy - y);
    if (d < bd && d < RADIUS * 2 * maxRing) { bd = d; best = i; }
  }
  return best;
};
const provByCode = new Map(PROVINCES.map(p => [p[0], p]));
const cityRows = [];
const usedCells = new Set();
for (const c of CITIES) {
  const [code, name, provCode, lon, lat, popW, gdpY, mix, type] = c;
  if (code === "460300") continue;
  const [x, y] = proj.fwd(lon, lat);
  let cell = nearestLand(x, y);
  if (cell < 0) continue;
  if (usedCells.has(cell)) { //  nudged to a free neighbour
    const alt = grid.neighbours(cell).find(j => owner[j] >= 0 && !usedCells.has(j));
    if (alt != null) cell = alt;
  }
  usedCells.add(cell);
  const prov = provByCode.get(provCode);
  const pstat = PROVINCE_STATS[provCode] || { age: 38, bach: 15000, urban: 0.6, migrant: 0.1, ratio: 2.3 };
  const population = Math.round(popW * 1e4);
  const gdp = gdpY * 1e8;
  const { employed, jobs } = cityJobs(population, mix, type);
  const yields = {
    food: jobs.agriculture, production: jobs.manufacturing + jobs.construction + jobs.mining,
    gold: gdp, science: jobs.professional + jobs.information, culture: jobs.arts,
  };
  const incomeFactor = ({ capital:1.25, muni:1.3, finance:1.5, tech:1.35, port:1.15, industrial:1.1, energy:1.15, tourism:1.0, border:0.95, agri:0.85, comprehensive:1.0 })[type] || 1;
  const median_income = Math.round(prov[4] * incomeFactor);
  const homeBase = ({ finance:2.6, tech:2.2, capital:2.0, muni:2.1, port:1.5, industrial:1.2, tourism:1.3, energy:1.1, border:0.9, agri:0.8, comprehensive:1.0 })[type] || 1;
  const home_value = Math.round(median_income * 5.5 * homeBase);
  const growth = prov[6] > 0 ? prov[3] / prov[6] - 1 : 0;
  cityRows.push({
    id: code, name, full: name, states: [prov[1]], metro: true, capital: code === "110000",
    x: +x.toFixed(1), y: +y.toFixed(1), cell, population, employed, yields, jobs,
    median_income, median_rent: Math.round(median_income / 12 * 0.25), home_value,
    unemployment: 0.05, rent_burden: 0.22, gdp, gdp_year: 2024, gdp_by_industry: gdpByIndustry(gdp, mix, type),
    gdp_undisclosed: null, gdp_estimated: null, growth: +growth.toFixed(4), growth_years: [2021, 2023],
    counties: MUNICIPAL.has(provCode) ? prefUnits.filter(u => u.provCode === provCode).map(u => u.code) : [code],
    footprint: [], pop_series: null, ranks: {}, peers: [],
    _type: type, _prov: provCode, _mix: mix, _popW: popW,
  });
}
cityRows.sort((a, b) => b.population - a.population);
// footprint：按地级单元归属；多城市共享单元（台港澳）按最近城市中心分配。
const cellsByPref = new Map();
for (const i of landCells) { const pf = county[i]; if (pf >= 0) { if (!cellsByPref.has(pf)) cellsByPref.set(pf, []); cellsByPref.get(pf).push(i); } }
const cityByCode = new Map(cityRows.map(c => [c.id, c]));
for (const c of cityRows) {
  if (MUNICIPAL.has(c._prov)) {
    c.footprint = prefUnits.filter(u => u.provCode === c._prov).flatMap(u => cellsByPref.get(prefCodeToIdx.get(u.code)) || []);
  } else if (SINGLE.has(c._prov)) {
    const unitCells = cellsByPref.get(prefCodeToIdx.get(c._prov)) || [];
    const siblings = cityRows.filter(o => o._prov === c._prov);
    c.footprint = unitCells.filter(i => {
      const [x, y] = grid.center(...grid.colRow(i));
      let best = c, bd = Math.hypot(x - c.x, y - c.y);
      for (const o of siblings) { const d = Math.hypot(x - o.x, y - o.y); if (d < bd) { bd = d; best = o; } }
      return best === c;
    });
  } else {
    c.footprint = cellsByPref.get(prefCodeToIdx.get(c.id)) || [];
  }
  if (!c.footprint.includes(c.cell)) c.footprint.push(c.cell);
  c.footprint = [...new Set(c.footprint)].sort((a, b) => a - b);
}
// ranks
const rankKeys = ["population", "gdp", "gdp_per_capita", "growth", "food", "production", "gold", "science", "culture"];
const valOf = (c, k) => k === "gdp_per_capita" ? c.gdp / c.population : k === "population" ? c.population : k === "gdp" ? c.gdp : k === "growth" ? c.growth : c.yields[k];
for (const k of rankKeys) {
  const sorted = [...cityRows].sort((a, b) => (valOf(b, k) ?? -Infinity) - (valOf(a, k) ?? -Infinity) || b.population - a.population);
  sorted.forEach((c, i) => { c.ranks[k] = valOf(c, k) == null ? null : i + 1; });
}
// peers
for (const c of cityRows) {
  c.peers = cityRows.filter(o => o !== c).sort((a, b) => Math.abs(Math.log(c.population / a.population)) - Math.abs(Math.log(c.population / b.population))).slice(0, 5).map(o => o.id);
}
const citiesOut = cityRows.map(c => { const { _type, _prov, _mix, _popW, ...rest } = c; return rest; });
write("cities.json", citiesOut);

// ---- 省级 ---------------------------------------------------------------------
const provCells = Array.from({ length: PROVINCES.length }, () => []);
for (const i of landCells) if (owner[i] >= 0) provCells[owner[i]].push(i);
const statesOut = PROVINCES.map((p, idx) => {
  const cs = cityRows.filter(c => c._prov === p[0]);
  const population = Math.round(p[3] * 1e4);
  const gdp = p[4] * 1e8;
  const jobs = {}; for (const k of INDUSTRY_KEYS) jobs[k] = sum(cs.map(c => c.jobs[k] || 0));
  const employed = sum(cs.map(c => c.employed));
  const yields = { food: jobs.agriculture, production: jobs.manufacturing + jobs.construction + jobs.mining, gold: gdp, science: jobs.professional + jobs.information, culture: jobs.arts };
  const cells = provCells[idx];
  const land = cells.length ? Object.fromEntries(Object.keys(pct).map(k => [k, +(sum(cells.map(i => pct[k][i])) / cells.length / 100).toFixed(3)])) : null;
  const growth = p[6] > 0 ? p[3] / p[6] - 1 : 0;
  return {
    fips: p[0], abbr: p[1], name: p[2], population, employed, yields, jobs,
    median_income: p[5], median_rent: Math.round(p[5] / 12 * 0.25), home_value: Math.round(p[5] * 6),
    unemployment: 0.05, rent_burden: 0.22, gdp, gdp_year: 2024,
    gdp_by_industry: gdpByIndustry(gdp, PROVINCE_MIX[p[0]].slice(0, 3), "comprehensive"),
    growth: +growth.toFixed(4), growth_years: [2021, 2023], ranks: {}, label: null, land, energy: null,
  };
});
for (const k of ["food", "production", "gold", "science", "culture"]) {
  const sorted = [...statesOut].sort((a, b) => b.yields[k] - a.yields[k]);
  sorted.forEach((s, i) => { s.ranks[k] = i + 1; });
}
write("states.json", statesOut);

// ---- 国家 ---------------------------------------------------------------------
const nationJobs = {}; for (const k of INDUSTRY_KEYS) nationJobs[k] = sum(statesOut.map(s => s.jobs[k] || 0));
const nationPop = sum(PROVINCES.map(p => p[3])) * 1e4;
const nationGdp = sum(PROVINCES.map(p => p[4])) * 1e8;
const nation = {
  population: Math.round(nationPop), employed: sum(statesOut.map(s => s.employed)),
  yields: { food: nationJobs.agriculture, production: nationJobs.manufacturing + nationJobs.construction + nationJobs.mining, gold: nationGdp, science: nationJobs.professional + nationJobs.information, culture: nationJobs.arts },
  jobs: nationJobs, median_income: 41314, median_rent: 900, home_value: 250000, unemployment: 0.05, rent_burden: 0.22,
  gdp: nationGdp, gdp_year: 2024, gdp_by_industry: gdpByIndustry(nationGdp, [7.1, 38.0, 54.9], "comprehensive"),
  growth: 0.001, growth_years: [2021, 2023],
};
const INDUSTRY_CN = { agriculture:"农林牧渔业",mining:"采矿业",construction:"建筑业",manufacturing:"制造业",wholesale:"批发业",retail:"零售业",transportation:"交通运输仓储业",utilities:"电力热力燃气水",information:"信息传输软件业",finance:"金融业",real_estate:"房地产业",professional:"专业技术服务业",management:"企业管理",admin:"行政与商务服务",education:"教育",health:"卫生与社会工作",arts:"文化体育娱乐业",accommodation:"住宿餐饮业",other:"其他服务业",public_admin:"公共管理" };
const nationOut = {
  vintage: "国家统计局及各省统计公报 2023", year: 2023, gdp_vintage: "国家统计局及各省公报 2024", nation,
  yields: [
    { key:"food", icon:"y-food", emoji:"🌾", label:"粮食", color:"#7fbf3f", unit:"workers", industries:["agriculture"], description:"农林牧渔业从业人数（按居住地估算）。" },
    { key:"production", icon:"y-production", emoji:"⚙️", label:"产能", color:"#d9823b", unit:"workers", industries:["manufacturing","construction","mining"], description:"制造业、建筑业与采矿业从业人数。" },
    { key:"gold", icon:"y-gold", emoji:"💰", label:"金币", color:"#f2c94c", unit:"usd", industries:[], description:"地区生产总值（当年价，人民币元）。" },
    { key:"science", icon:"y-science", emoji:"🔬", label:"科技", color:"#4fa3e0", unit:"workers", industries:["professional","information"], description:"专业技术服务业与信息传输软件业从业人数。" },
    { key:"culture", icon:"y-culture", emoji:"🎭", label:"文化", color:"#b07ce0", unit:"workers", industries:["arts"], description:"文化体育娱乐业从业人数。" },
  ],
  industries: INDUSTRY_CN, gdp_industries: INDUSTRY_CN,
};
write("nation.json", nationOut);

// ---- 透镜 ---------------------------------------------------------------------
// 每格城市归属（用于按城市铺值）。
const cellCity = new Int32Array(N).fill(-1);
cityRows.forEach((c, ci) => { for (const i of c.footprint) if (cellCity[i] < 0) cellCity[i] = ci; });
const prefCulture = prefUnits.map(u => CULTURE_OVERRIDE[u.code] || CULTURE_DEFAULT[u.provCode] || "zhongyuan");
const cultureIdx = new Map(CULTURE_REGIONS.map((r, i) => [r.id, i]));
const disasterByPref = new Map();
for (const ev of DISASTER_EVENTS) for (const code of ev[6]) disasterByPref.set(code, (disasterByPref.get(code) || 0) + 1);

function lensValues(fn) { const a = new Array(N).fill(null); for (const i of landCells) { const v = fn(i); a[i] = v == null ? null : v; } return a; }
const provOfCell = (i) => owner[i];
const cityOfCell = (i) => cellCity[i] >= 0 ? cityRows[cellCity[i]] : null;
const densityVals = lensValues(i => { const c = cityOfCell(i); if (c && c.footprint.length) return Math.round(c.population / c.footprint.length / cellArea); const p = PROVINCES[provOfCell(i)]; return Math.round(p[3] * 1e4 / (provCells[provOfCell(i)].length * cellArea || 1)); });
const incomeVals = lensValues(i => { const c = cityOfCell(i); return c ? c.median_income : PROVINCES[provOfCell(i)][5]; });
const homeVals = lensValues(i => { const c = cityOfCell(i); return c ? c.home_value : Math.round(PROVINCES[provOfCell(i)][5] * 6); });
const gdpPcVals = lensValues(i => { const c = cityOfCell(i); return c ? Math.round(c.gdp / c.population) : Math.round(PROVINCES[provOfCell(i)][4] * 1e8 / (PROVINCES[provOfCell(i)][3] * 1e4)); });
const pctLens = (key) => lensValues(i => pct[key][i] / 100);
const provStatLens = (key, scale = 1) => lensValues(i => { const s = PROVINCE_STATS[PROVINCES[provOfCell(i)][0]]; return s ? +(s[key] * scale).toFixed(4) : null; });
const heritageVals = lensValues(i => { const pf = county[i]; return pf >= 0 ? (HERITAGE_COUNT[prefUnits[pf].code] || 0) : 0; });
const cultureVals = lensValues(i => { const pf = county[i]; return pf >= 0 ? cultureIdx.get(prefCulture[pf]) : null; });
const disasterVals = lensValues(i => { const pf = county[i]; return pf >= 0 ? (disasterByPref.get(prefUnits[pf].code) || 0) : 0; });
const elevVals = lensValues(i => elev[i]);
const amenityVals = lensValues(i => {
  const lat = cellLat[i], e = elev[i], c = cityOfCell(i);
  const climate = 1 - Math.abs(lat - 28) / 30 - clamp(e / 5000, 0, 0.6);
  const inc = c ? clamp(c.median_income / 80000, 0, 1) : 0.4;
  return +(50 + climate * 25 + inc * 25).toFixed(1);
});
const broadbandVals = lensValues(i => { const c = cityOfCell(i); const u = c ? clamp(c.population / 1e7, 0, 1) : 0.2; return +(0.55 + u * 0.35 + pct.developed[i] / 100 * 0.1).toFixed(3); });
const commuteVals = lensValues(i => { const c = cityOfCell(i); const pop = c ? c.population : 1e5; return Math.round(20 + clamp(Math.log10(pop / 1e4) / 3, 0, 1) * 25); });

function pctDomain(vals) { const v = vals.filter(x => x != null && x > 0).sort((a, b) => a - b); if (!v.length) return [0, 1]; const q = (p) => v[Math.floor(p * (v.length - 1))]; return [q(0.02), q(0.98)]; }
const mkLens = (id, group, name, emoji, unit, format, scale, domain, ramp, higher, values, description, note) =>
  ({ id, group, name, icon: "l-" + id, emoji, unit, format, scale, domain, ramp, higher_is: higher, source: "compiled", description, values, ...(note ? { note } : {}) });
const RAMP_GREEN = ["#f7fcf5","#c7e9c0","#74c476","#238b45","#00441b"];
const RAMP_BLUE = ["#f7fbff","#c6dbef","#6baed6","#2171b5","#08306b"];
const RAMP_RED = ["#fff5f0","#fcbba1","#fb6a4a","#cb181d","#67000d"];
const RAMP_GOLD = ["#ffffe5","#fee391","#fe9929","#cc4c02","#662506"];
const lenses = [
  mkLens("density","people","人口密度","👥","人 / km²","int","log",pctDomain(densityVals),RAMP_GREEN,"neutral",densityVals,"按城市常住人口铺到其辖区格网，反映人口集聚。","模型铺值，非逐格实测。"),
  mkLens("age","people","年龄中位数","🎂","岁","float","linear",[30,46],RAMP_BLUE,"neutral",provStatLens("age"),"第七次全国人口普查各省年龄中位数。"),
  mkLens("foreign_born","people","外来人口占比","🧳","%","pct","linear",[0,0.45],RAMP_BLUE,"neutral",provStatLens("migrant"),"七普流动人口口径近似，各省外来常住人口占比。","省级口径估算。"),
  mkLens("growth","people","人口增长","📈","%","pct","linear",[-0.03,0.03],RAMP_GREEN,"good",provStatLens("urban",0).map((v,i)=>{const p=PROVINCES[owner[i]];return p&&p[6]>0?+(p[3]/p[6]-1).toFixed(4):null;}),"2021→2023 常住人口变化（各省公报）。"),
  mkLens("urban","people","城镇化率","🏙️","%","pct","linear",[0.35,0.9],RAMP_BLUE,"good",provStatLens("urban"),"2023 年各省常住人口城镇化率。"),
  mkLens("income","prosperity","人均可支配收入","💴","元","int","linear",pctDomain(incomeVals),RAMP_GOLD,"good",incomeVals,"2024 年居民人均可支配收入（城市按类型调整）。","城市值为估算。"),
  mkLens("gdp_pc","prosperity","人均GDP","🏦","元","int","log",pctDomain(gdpPcVals),RAMP_GOLD,"good",gdpPcVals,"地区生产总值 ÷ 常住人口。"),
  mkLens("home","prosperity","住宅均价","🏠","元","int","linear",pctDomain(homeVals),RAMP_RED,"bad",homeVals,"住宅均价估算（收入×倍数，按城市类型）。","模型估算，非成交均价。"),
  mkLens("poverty","prosperity","城乡收入比","⚖️","倍","float","linear",[1.4,3.4],RAMP_RED,"bad",provStatLens("ratio"),"城镇居民与农村居民人均可支配收入之比（2024）。"),
  mkLens("bachelors","knowledge","大专及以上占比","🎓","%","pct","linear",[0.08,0.42],RAMP_BLUE,"good",provStatLens("bach",1/100000),"七普每 10 万人中大专及以上人数换算。"),
  mkLens("heritage","heritage","名城古迹","🏯","处","int","linear",[0,3],RAMP_GOLD,"good",heritageVals,"各地级单元内的国家历史文化名城数量（国务院公布名录）。"),
  { ...mkLens("culture_region","heritage","文化区","🗺️","","category","linear",[0,CULTURE_REGIONS.length-1],CULTURE_REGIONS.map(r=>r.color),"neutral",cultureVals,"按地域划分的文化区（模型归类）。"), categories: CULTURE_REGIONS },
  mkLens("broadband","life","宽带普及率","🌐","%","pct","linear",[0.5,0.95],RAMP_BLUE,"good",broadbandVals,"互联网宽带接入普及率（模型估算）。","模型估算。"),
  mkLens("commute","life","通勤时间","🚇","分钟","minutes","linear",[20,45],RAMP_RED,"bad",commuteVals,"平均通勤时间（按城市规模估算）。","模型估算。"),
  mkLens("homeownership","life","住房自有率","🔑","%","pct","linear",[0.7,0.95],RAMP_GREEN,"good",lensValues(()=>0.90),"家庭户住房自有率（七普口径近似，全国约九成）。","全国近似值。"),
  mkLens("uninsured","life","医保未参保率","🏥","%","pct","linear",[0,0.1],RAMP_RED,"bad",lensValues(()=>0.05),"基本医保未参保比例（估算，全国约 95% 参保）。","估算。"),
  mkLens("amenities","life","宜居指数","🎭","指数","float","linear",[30,90],RAMP_GREEN,"good",amenityVals,"由纬度、海拔与收入合成的宜居指数（100 为理想）。","模型合成，非幸福调查。"),
  mkLens("disasters","hazards","灾害次数","🌪️","次","int","linear",[0,6],RAMP_RED,"bad",disasterVals,"2000 年以来公开报道的重大自然灾害波及该地级单元的次数。","按公开事件整理，非灾损度量。"),
  mkLens("forest","land","森林覆盖","🌲","%","pct","linear",[0,0.8],RAMP_GREEN,"good",pctLens("forest"),"地表覆盖模型中的森林占比。","合成模型。"),
  mkLens("farmland","land","耕地占比","🌾","%","pct","linear",[0,0.8],RAMP_GOLD,"neutral",pctLens("crop"),"地表覆盖模型中的耕地占比。","合成模型。"),
  mkLens("developed","land","城镇建设","🏗️","%","pct","linear",[0,0.9],RAMP_RED,"neutral",pctLens("developed"),"地表覆盖模型中的建设用地占比。","合成模型。"),
  mkLens("elevation","land","海拔","⛰️","m","int","linear",[0,5000],["#2c7fb8","#7fcdbb","#edf8b1","#d95f0e","#ffffff"],"neutral",elevVals,"ETOPO1 地形高程。"),
];
const lensesOut = {
  vintage: "公开数据整理＋合成模型",
  groups: [{id:"people",name:"人口"},{id:"prosperity",name:"繁荣"},{id:"knowledge",name:"知识"},{id:"heritage",name:"文脉"},{id:"life",name:"生活"},{id:"hazards",name:"灾害"},{id:"land",name:"土地"}],
  lenses,
};
write("lenses.json", lensesOut);

// ---- 县级（地级单元）-----------------------------------------------------------
const prefCity = new Map(); // prefCode → city
for (const c of cityRows) if (!MUNICIPAL.has(c._prov) && !SINGLE.has(c._prov)) prefCity.set(c.id, c);
const countyRows = prefUnits.map((u, pi) => {
  const cells = cellsByPref.get(pi) || [];
  const c = prefCity.get(u.code);
  const prov = provByCode.get(u.provCode);
  const pstat = PROVINCE_STATS[u.provCode] || {};
  const pop = c ? c.population : (MUNICIPAL.has(u.provCode) || SINGLE.has(u.provCode) ? Math.round(prov[3] * 1e4 / prefUnits.filter(x => x.provCode === u.provCode).length) : null);
  const land_km2 = +(cells.length * cellArea).toFixed(1);
  const density = pop && land_km2 ? +(pop / land_km2).toFixed(1) : null;
  const landShare = (k) => cells.length ? +(sum(cells.map(i => pct[k][i])) / cells.length / 100).toFixed(3) : null;
  const cell = cells.length ? cells[Math.floor(cells.length / 2)] : null;
  return [
    u.code, u.name, prov[1], pop, land_km2, density,
    c ? c.median_income : prov[5], c ? c.home_value : Math.round(prov[5] * 6),
    pstat.ratio ?? null, pstat.age ?? null, pstat.migrant ?? null, pstat.bach ? +(pstat.bach / 100000).toFixed(4) : null,
    c ? +(0.55 + clamp(c.population / 1e7, 0, 1) * 0.35).toFixed(3) : 0.6,
    c ? Math.round(20 + clamp(Math.log10(c.population / 1e4) / 3, 0, 1) * 25) : 25,
    0.90, 0.05, landShare("forest"), landShare("crop"), landShare("pasture"), landShare("developed"),
    c ? c.id : null, cell,
    HERITAGE_COUNT[u.code] || 0, prefCulture[pi],
    cells.length ? +(sum(cells.map(i => amenityVals[i] || 60)) / cells.length).toFixed(1) : null,
    disasterByPref.get(u.code) || 0, pstat.urban ?? null,
  ];
});
const countyFields = [
  ["geoid","代码","text",""],["name","名称","text",""],["state","省","text",""],
  ["population","人口","int","人"],["land_km2","面积","km2","km²"],["density","人口密度","float","人/km²"],
  ["income","人均可支配收入","int","元"],["home_value","住宅均价","int","元"],["poverty","城乡收入比","float","倍"],
  ["median_age","年龄中位数","float","岁"],["foreign_born","外来人口占比","pct",""],["bachelors","大专及以上占比","pct",""],
  ["broadband","宽带普及率","pct",""],["commute","通勤时间","minutes","分钟"],["homeownership","住房自有率","pct",""],["uninsured","医保未参保率","pct",""],
  ["forest","森林覆盖","pct",""],["crop","耕地占比","pct",""],["pasture","牧区占比","pct",""],["developed","城镇建设","pct",""],
  ["cbsa","所属城市","text",""],["cell","代表格","int",""],
  ["heritage","名城古迹","int","处"],["culture_region","文化区","text",""],["amenities","宜居指数","float",""],["disasters","灾害次数","int","次"],["urban","城镇化率","pct",""],
].map(([key, label, format, unit]) => ({ key, label, format, unit, higher_is: "neutral", source: "compiled", description: label }));
write("counties.json", { vintage: "公开数据整理＋合成模型", fields: countyFields, columns: countyFields.map(f => f.key), rows: countyRows });

// ---- 资源 ---------------------------------------------------------------------
const resItems = RESOURCES.map(([type, name, lon, lat, value, detail]) => {
  const [x, y] = proj.fwd(lon, lat);
  const cell = nearestLand(x, y);
  const provIdx = cell >= 0 ? owner[cell] : -1;
  const pf = cell >= 0 ? county[cell] : -1;
  const cbsa = pf >= 0 ? (prefCity.get(prefUnits[pf].code)?.id || null) : null;
  return { type, name, x: +x.toFixed(1), y: +y.toFixed(1), cell, value, detail, state: provIdx >= 0 ? PROVINCES[provIdx][1] : null, cbsa };
}).filter(it => it.cell >= 0);
const resSummaryNational = {};
for (const t of RESOURCE_TYPES) {
  const items = resItems.filter(i => i.type === t.id);
  const additive = !["oil", "gas"].includes(t.id);
  resSummaryNational[t.id] = { count: items.length, value: additive ? sum(items.map(i => i.value)) : null, unit: t.unit };
}
const resSummaryStates = {};
for (const it of resItems) {
  if (!it.state) continue;
  resSummaryStates[it.state] ||= {};
  const e = resSummaryStates[it.state][it.type] ||= { count: 0, value: 0, unit: RESOURCE_TYPES.find(t => t.id === it.type).unit };
  e.count++; e.value += it.value;
}
write("resources.json", { types: RESOURCE_TYPES.map(t => ({ ...t, source: "public" })), items: resItems, summary: { note: "仅统计图上标注站点（各类型阈值见描述），非全国总量。", national: resSummaryNational, states: resSummaryStates } });
// 省级能源（MW 类型）
const MW_TYPES = RESOURCE_TYPES.filter(t => t.unit === "MW").map(t => t.id);
for (const s of statesOut) {
  const items = resItems.filter(i => i.state === s.abbr && MW_TYPES.includes(i.type));
  if (!items.length && !provCells[PROVINCES.findIndex(p => p[1] === s.abbr)].length) { s.energy = null; continue; }
  const by_type = {}, sites = {};
  for (const t of MW_TYPES) { const ti = items.filter(i => i.type === t); by_type[t] = sum(ti.map(i => i.value)); sites[t] = ti.length; }
  s.energy = { unit: "MW", total: sum(Object.values(by_type)), by_type, sites, note: "仅图上标注站点，非全省装机总量。" };
}
write("states.json", statesOut);

// ---- 基础设施 -----------------------------------------------------------------
function rasterize(corridors) {
  const links = new Map();
  for (const [name, wps] of corridors) {
    const pts = wps.map(([lon, lat]) => proj.fwd(lon, lat));
    const sampled = [];
    for (let s = 0; s < pts.length - 1; s++) {
      const [ax, ay] = pts[s], [bx, by] = pts[s + 1];
      const len = Math.hypot(bx - ax, by - ay), steps = Math.max(1, Math.ceil(len / 4));
      for (let k = 0; k <= steps; k++) sampled.push([ax + (bx - ax) * k / steps, ay + (by - ay) * k / steps]);
    }
    let prev = -1;
    for (const [x, y] of sampled) {
      const c = grid.cellAt(x, y);
      if (c < 0 || owner[c] === -2) { prev = -1; continue; }
      if (prev >= 0 && prev !== c) {
        // 仅连接相邻格；不相邻则跳过（避免锯齿）。
        if (grid.neighbours(prev).includes(c)) {
          const a = Math.min(prev, c), b = Math.max(prev, c), key = a + "," + b;
          if (!links.has(key)) links.set(key, [a, b, name]);
        }
      }
      prev = c;
    }
  }
  return [...links.values()];
}
const roadLinks = rasterize(EXPRESSWAYS).map(([a, b, name]) => [a, b, 0, name]);
const railLinks = rasterize(RAIL_LINES).map(([a, b]) => [a, b, 0]);
const siteMeta = (lon, lat) => {
  const [x, y] = proj.fwd(lon, lat); const cell = nearestLand(x, y);
  const pi = cell >= 0 ? owner[cell] : -1; const pf = cell >= 0 ? county[cell] : -1;
  return { x: +x.toFixed(1), y: +y.toFixed(1), cell, county: pf >= 0 ? prefUnits[pf].code : null, cbsa: pf >= 0 ? (prefCity.get(prefUnits[pf].code)?.id || null) : null, state: pi >= 0 ? PROVINCES[pi][1] : null };
};
const portsOut = PORTS.map(([id, name, type, lon, lat, tonsY], i) => ({ id, name, type, rank: i + 1, tons: Math.round(tonsY * 1e8), year: 2024, ...siteMeta(lon, lat) })).sort((a, b) => b.tons - a.tons).map((p, i) => ({ ...p, rank: i + 1 }));
const airportsOut = AIRPORTS.map(([iata, name, city, lon, lat, paxW]) => {
  const pax = paxW * 1e4; const hub = pax >= 4e7 ? "L" : pax >= 2e7 ? "M" : pax >= 1e7 ? "S" : "N";
  return { id: iata, name, city, hub, enplanements: pax, enplanements_prev: null, cargo_lbs: null, year: 2024, ...siteMeta(lon, lat) };
}).sort((a, b) => b.enplanements - a.enplanements);
write("infrastructure.json", {
  version: 1, vintage: { roads: "国家高速网（走向示意）", rail: "八纵八横高铁（走向示意）", ports: "交通运输部 2024 港口货物吞吐量", airports: "民航局 2024 旅客吞吐量" },
  sources: ["compiled"], rules: { roads: "国家高速主线，栅格化为相邻格链接（示意走向）。", rail: "高铁主干通道（示意走向）。", ports: "2024 货物吞吐量前列港口。", airports: "2024 旅客吞吐量前列机场。" },
  road_classes: [{ id: "expressway", name: "国家高速" }], rail_tiers: [{ id: "hsr", name: "高速铁路" }],
  hubs: { L: "大型枢纽", M: "中型枢纽", S: "小型枢纽", N: "干线机场" },
  roads: roadLinks, rail: railLinks, ports: portsOut, airports: airportsOut,
});

// ---- 军事（仅公开信息）---------------------------------------------------------
const milComponents = [
  { id: "army", name: "陆军" }, { id: "navy", name: "海军" }, { id: "air_force", name: "空军" },
  { id: "rocket_force", name: "火箭军" }, { id: "other", name: "其他" },
];
const milInstallations = MILITARY.hqs.map(([id, name, lon, lat, city, note]) => ({
  id, name: `${name}（${city}）`, component: "other", joint: true, status: "act", tier: "site", curated: true,
  area_km2: null, cells: null, ...siteMeta(lon, lat), note,
}));
const milStates = {}; for (const p of PROVINCES) milStates[p[1]] = { personnel: null, spending: null };
write("military.json", {
  version: 1, vintage: { installations: "官方公开报道", personnel: "官方公开口径", spending: "2025 年国防预算（公开）" },
  sources: ["military_public"], rule: "仅收录官方公开报道的战区机关驻地城市；不收录基地精确位置、部队番号或涉密设施。",
  rules: { tier: "战区机关驻地为公开信息，统一按“驻地”级标注（未公开边界面积）。", ranges: "无。", encampment: "本版本不设城市驻军图层。", installations: "五大战区机关驻地（公开报道）。", names: "无。" },
  flagships: [], caveats: MILITARY.caveats, components: milComponents, installations: milInstallations, ranges: [],
  states: milStates,
  national: {
    personnel: { active: { total: MILITARY.national.active_total }, guard_reserve: { total: null }, civilian: { total: null }, total: MILITARY.national.active_total },
    personnel_scope: "全国现役员额约 200 万（官方公开口径）",
    spending: { total: MILITARY.national.spending_total_cny, pct_gdp: +(MILITARY.national.spending_total_cny / nationGdp).toFixed(4), scope: "2025 年全国国防预算（公开）" },
    veterans: null, armed_forces_resident: null, acs_scope: "无分省数据。",
  },
  cities: {},
});

// ---- 奇观 ---------------------------------------------------------------------
const wonderRules = [
  { id: "natural_heritage", kind: "natural", kinds: ["natural"], year: 2024, text: "世界自然遗产与国家公园（公开名录），按游客量排序。" },
  { id: "research_university", kind: "university", year: 2024, text: "经费预算前列的研究型大学（公开预算近似值）。" },
  { id: "landmark", kind: "landmark", curated: true, text: "世界文化遗产（本项目精选）。" },
];
const wonders = [];
WONDERS_NATURAL.forEach(([name, lon, lat, visitsW, area, unit_type, designated], i) => {
  wonders.push({ id: "nat-" + i, name, short: name, kind: "natural", rule: "natural_heritage", rank: i + 1,
    metrics: { visits: visitsW * 1e4, year: 2024, area_km2: area, unit_type, designated }, ...siteMeta(lon, lat), cells: null, curated: false });
});
WONDERS_UNIVERSITIES.forEach(([name, lon, lat, rdY, enrollW], i) => {
  wonders.push({ id: "uni-" + i, name, short: name, kind: "university", rule: "research_university", rank: i + 1,
    metrics: { rd_usd: rdY * 1e8, federal_usd: null, year: 2024, enrollment: Math.round(enrollW * 1e4), enrollment_year: 2024, r1: true, med_school: null }, ...siteMeta(lon, lat), cells: null, curated: false });
});
WONDERS_LANDMARKS.forEach(([name, lon, lat, designated, note], i) => {
  wonders.push({ id: "lm-" + i, name, short: name, kind: "landmark", rule: "landmark", rank: i + 1,
    metrics: { designated, note }, ...siteMeta(lon, lat), cells: null, curated: true, listed_as: name });
});
write("wonders.json", { version: 1, vintage: { parks: "公开名录", universities: "公开预算 2024", landmarks: "世界遗产名录" }, sources: ["public"], rules: wonderRules, national: { park_visits: sum(WONDERS_NATURAL.map(w => w[3])) * 1e4, park_visits_year: 2024, r1_universities: WONDERS_UNIVERSITIES.length }, wonders });

// ---- 贸易（示意估算）-----------------------------------------------------------
// 以主要城市为节点，估算货运联系，路径沿高速链接。
const roadAdj = new Map();
for (const [a, b] of roadLinks) { (roadAdj.get(a) || roadAdj.set(a, []).get(a)).push(b); (roadAdj.get(b) || roadAdj.set(b, []).get(b)).push(a); }
function roadPath(a, b) {
  if (a === b) return [a];
  const prev = new Map([[a, null]]); const q = [a];
  while (q.length) {
    const cur = q.shift();
    for (const nb of roadAdj.get(cur) || []) if (!prev.has(nb)) { prev.set(nb, cur); if (nb === b) { const path = [b]; let p = b; while (prev.get(p) != null) { p = prev.get(p); path.push(p); } return path.reverse(); } q.push(nb); }
  }
  return [a, b];
}
const tradeCities = cityRows.slice(0, 40);
const zones = tradeCities.map(c => ({ id: c.id, faf: [c.id], name: c.name, short: c.name, kind: "metro", states: c.states, cities: [c.id], counties: c.counties.length, anchor: { cell: c.cell, x: c.x, y: c.y, city: c.id }, partners: [], totals_musd: { within: null, other_zones: null, import: null, export: null } }));
const pairs = [];
for (let i = 0; i < tradeCities.length; i++) for (let j = i + 1; j < tradeCities.length; j++) {
  const a = tradeCities[i], b = tradeCities[j];
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  if (d < 250) continue;
  const value = (a.gdp / 1e8) * (b.gdp / 1e8) / (d / 100) / 1e4; // 引力模型示意（百万元）
  pairs.push({ a: a.id, b: b.id, value, d, ca: a, cb: b });
}
pairs.sort((x, y) => y.value - x.value);
const routes = pairs.slice(0, 40).map((p, i) => {
  const mode = p.d > 1200 ? "rail" : p.ca._type === "port" && p.cb._type === "port" ? "water" : "truck";
  const modes = { truck: 0, rail: 0, water: 0, air: 0, multiple: 0, pipeline: 0, other: 0 }; modes[mode] = 0.8; modes.multiple = 0.2;
  return { a: p.a, b: p.b, rank: i + 1, value_musd: +p.value.toFixed(1), tons_k: +(p.value / 8).toFixed(1), tmiles_m: +(p.value * p.d / 1000).toFixed(1), modes, top_mode: mode, top_commodity: "43", dist_km: Math.round(p.d), path: roadPath(p.ca.cell, p.cb.cell) };
});
write("trade.json", {
  version: 1, vintage: "引力模型示意估算", year: 2024, sources: ["compiled"],
  rule: "按城市 GDP 与距离的引力模型估算前 40 条货运联系（示意，非实测流量）。",
  path_note: "路径沿国家高速链接绘制，仅为示意，非真实货运路线。",
  units: { value_musd: "百万元（人民币，估算）", tons_k: "千吨（估算）", tmiles_m: "百万吨公里（估算）" },
  modes: [{ id: "truck", name: "公路" }, { id: "rail", name: "铁路" }, { id: "water", name: "水运" }, { id: "air", name: "航空" }, { id: "multiple", name: "多式联运" }, { id: "pipeline", name: "管道" }, { id: "other", name: "其他" }],
  commodities: { "43": "综合货物" }, national_musd: { domestic: null, import: null, export: null }, zones, routes,
});

// ---- 市民 ---------------------------------------------------------------------
function largestRemainder(shares, total) {
  const keys = Object.keys(shares); const raw = keys.map(k => shares[k] * total);
  const floor = raw.map(Math.floor); let rem = total - sum(floor);
  const order = keys.map((k, i) => [i, raw[i] - floor[i]]).sort((a, b) => b[1] - a[1]);
  for (let i = 0; i < rem; i++) floor[order[i % order.length][0]]++;
  return Object.fromEntries(keys.map((k, i) => [k, floor[i]]));
}
const WORKFORCE_KEYS = ["executive","engineer","scholar","healer","service","clerk","farmer","builder","maker"];
const citizenGroups = {
  workforce: [{key:"executive",label:"管理与经营者"},{key:"engineer",label:"工程技术人员"},{key:"scholar",label:"教学科研人员"},{key:"healer",label:"医疗卫生人员"},{key:"service",label:"服务人员"},{key:"clerk",label:"办事人员"},{key:"farmer",label:"农林牧渔人员"},{key:"builder",label:"建筑工人"},{key:"maker",label:"生产制造工人"}],
  age: [{key:"child",label:"少年儿童"},{key:"young",label:"青年"},{key:"midlife",label:"中年"},{key:"elder",label:"老年"}],
  commute: [{key:"drove_alone",label:"自驾"},{key:"carpool",label:"拼车"},{key:"transit",label:"公共交通"},{key:"walk",label:"步行"},{key:"other",label:"其他"},{key:"home",label:"居家"}],
  education: [{key:"less_than_hs",label:"初中及以下"},{key:"high_school",label:"高中"},{key:"some_college",label:"大专"},{key:"bachelors",label:"本科"},{key:"graduate",label:"研究生"}],
  nativity: [{key:"born_in_state",label:"本省"},{key:"other_state",label:"外省"},{key:"native_abroad",label:"境外出生本国"},{key:"foreign_born",label:"外籍"}],
};
function citizenRow(c) {
  const j = c.jobs; const tot = c.employed || 1;
  const wf = {
    executive: (j.management + j.public_admin * 0.3) / tot, engineer: (j.professional * 0.5 + j.information * 0.6 + j.manufacturing * 0.15) / tot,
    scholar: (j.education * 0.7) / tot, healer: (j.health * 0.6) / tot, service: (j.accommodation + j.retail + j.other + j.admin) / tot,
    clerk: (j.finance + j.real_estate + j.public_admin * 0.5 + j.wholesale * 0.4) / tot, farmer: j.agriculture / tot,
    builder: j.construction / tot, maker: (j.manufacturing * 0.7 + j.mining + j.utilities + j.transportation * 0.5) / tot,
  };
  const ws = sum(Object.values(wf)); for (const k in wf) wf[k] /= ws;
  const pstat = PROVINCE_STATS[c._prov] || { age: 38, migrant: 0.1 };
  const elder = clamp(0.10 + (pstat.age - 35) * 0.012, 0.08, 0.25);
  const age = { child: 0.17, young: 0.28, midlife: 0.55 - elder, elder };
  const urban = clamp(c.population / 1e7, 0, 1);
  const commute = { drove_alone: 0.25 + urban * 0.1, carpool: 0.1, transit: 0.15 + urban * 0.25, walk: 0.15, other: 0.1, home: 0.05 };
  const cs = sum(Object.values(commute)); for (const k in commute) commute[k] /= cs;
  const bach = (pstat.bach || 15000) / 100000;
  const education = { less_than_hs: clamp(0.55 - bach, 0.2, 0.7), high_school: 0.2, some_college: bach * 0.5, bachelors: bach * 0.42, graduate: bach * 0.08 };
  const es = sum(Object.values(education)); for (const k in education) education[k] /= es;
  const mig = pstat.migrant || 0.1;
  const nativity = { born_in_state: clamp(0.85 - mig, 0.4, 0.9), other_state: mig * 0.9, native_abroad: 0.01, foreign_born: mig * 0.1 };
  const ns = sum(Object.values(nativity)); for (const k in nativity) nativity[k] /= ns;
  const mk = (shares, total, figN) => { const counts = largestRemainder(shares, total); const s = Object.fromEntries(Object.keys(shares).map(k => [k, +(counts[k] / total).toFixed(3)])); const figures = figN ? largestRemainder(shares, figN) : undefined; return { total, counts, shares: s, ...(figures ? { figures } : {}) }; };
  return {
    workforce: { ...mk(wf, tot, 20) }, age: { ...mk(age, c.population, 10), median: pstat.age },
    commute: mk(commute, tot, 10), education: { ...mk(education, c.population, undefined), bachelors_plus: +(education.bachelors + education.graduate).toFixed(3) },
    nativity: { ...mk(nativity, c.population, undefined), foreign_born: +nativity.foreign_born.toFixed(3), born_in_state: +nativity.born_in_state.toFixed(3) },
    specialists: [], reliable: c.population > 1e6,
  };
}
const nationalCitizen = citizenRow({ jobs: nationJobs, employed: nation.employed, population: nation.population, _prov: "110000" });
nationalCitizen.specialists = []; delete nationalCitizen.reliable;
const citizensCities = {}; for (const c of cityRows) citizensCities[c.id] = citizenRow(c);
write("citizens.json", { version: 1, vintage: "七普口径＋行业估算", year: 2023, sources: ["compiled"], figures: { workforce: 20, age: 10, commute: 10 }, rows: { workforce: "按职业分的从业人口", age: "年龄结构", commute: "通勤方式", education: "受教育程度", nativity: "籍贯构成" }, groups: citizenGroups, rule: { specialist_high: 1.5, specialist_low: 0.67, min_share: 0.01, max_high: 4, max_low: 2, text: "占比高于全国 1.5 倍或低于 0.67 倍的职业列为特色。" }, national: nationalCitizen, cities: citizensCities });

// ---- 区域（districts）----------------------------------------------------------
const DISTRICT_CATALOG = [
  { id:"campus", name:"科创园区", icon:"d-campus", color:"#4a7bd0", industries:["professional","information","education"], badge:{id:"scientific",label:"知识之城"}, description:"专业技术、信息与教育集聚。" },
  { id:"commercial_hub", name:"商业中心", icon:"d-commercial", color:"#e0a030", industries:["finance","real_estate"], badge:{id:"commercial",label:"金融之城"}, description:"金融与房地产业集聚。" },
  { id:"industrial_zone", name:"工业园区", icon:"d-industrial", color:"#d9823b", industries:["manufacturing","mining","construction"], badge:{id:"industrial",label:"制造之城"}, description:"制造、采矿与建筑业集聚。" },
  { id:"harbor", name:"港口码头", icon:"d-harbor", color:"#3fa7d6", industries:["transportation","wholesale"], badge:{id:"maritime",label:"港口之城"}, description:"交通运输与批发集聚，需临水。" },
  { id:"theater_square", name:"文化广场", icon:"d-theater", color:"#b07ce0", industries:["arts"], badge:{id:"cultural",label:"文化之城"}, description:"文化体育娱乐业集聚。" },
  { id:"entertainment_complex", name:"娱乐综合体", icon:"d-entertainment", color:"#e07b9a", industries:["accommodation","retail"], badge:{id:"entertainment",label:"休闲之城"}, description:"住宿餐饮与零售业集聚。" },
  { id:"aerodrome", name:"航空港", icon:"d-aerodrome", color:"#7fd1c0", industries:["transportation"], badge:{id:"aviation",label:"航空之城"}, description:"航空运输集聚。" },
  { id:"government_plaza", name:"行政广场", icon:"d-government", color:"#8a8f98", industries:["public_admin"], badge:{id:"governmental",label:"行政之城"}, description:"公共管理集聚。" },
  { id:"encampment", name:"卫戍营地", icon:"d-encampment", color:"#6b8e4e", industries:[], badge:{id:"militaristic",label:"军事之城"}, description:"本版本不设。", caveat:"仅公开信息，无城市驻军数据。" },
  { id:"aqueduct", name:"水利设施", icon:"d-aqueduct", color:"#5f9ea0", industries:["utilities"], badge:{id:"utility",label:"能源之城"}, description:"电力热力燃气水集聚。" },
];
const natTotal = nation.employed || 1;
const natShare = {}; for (const k of INDUSTRY_KEYS) natShare[k] = nationJobs[k] / natTotal;
function cityDistricts(c) {
  const tot = c.employed || 1; const out = [];
  for (const d of DISTRICT_CATALOG) {
    if (!d.industries.length) continue;
    const emp = sum(d.industries.map(k => c.jobs[k] || 0));
    const share = emp / tot;
    const natS = sum(d.industries.map(k => natShare[k])) || 1e-6;
    const lq = share / natS;
    if (lq >= 1.25 && (emp >= 1000 || share >= 0.01)) {
      if (d.id === "harbor") { const nearWater = c.footprint.some(i => water[i] > 0 || grid.neighbours(i).some(j => water[j] > 0)); if (!nearWater) continue; }
      out.push({ id: d.id, lq: +lq.toFixed(2), emp, share: +share.toFixed(3), avg_pay: c.median_income, sub: null, sub_lq: null, sub_emp: null, sub_lower_bound: false, via: "broad", strength: Math.round(emp - emp / lq), suppressed: 0, lower_bound: false });
    }
  }
  out.sort((a, b) => b.strength - a.strength);
  return out.slice(0, 5);
}
const districtsCities = {};
for (const c of cityRows) {
  const ds = cityDistricts(c);
  let badge = null;
  if (c.capital) badge = { id: "governmental", label: "首都", district: "government_plaza", basis: "compiled", text: "中华人民共和国首都。" };
  else if (ds.length) { const top = ds[0]; const cat = DISTRICT_CATALOG.find(d => d.id === top.id); badge = { id: cat.badge.id, label: cat.badge.label, district: top.id, basis: "compiled", text: `${cat.name}就业为全国均值的 ${top.lq} 倍。` }; }
  districtsCities[c.id] = { emp: c.employed, avg_pay: c.median_income, counties: [c.counties.length, c.counties.length], top: [], districts: ds, badge };
}
write("districts.json", {
  version: 1, vintage: "行业就业估算", year: 2023, sources: ["compiled"],
  rule: { min_lq: 1.25, min_jobs: 1000, min_share: 0.01, specialty_lq: 3.0, specialty_jobs: 5000, specialty_share: 0.005, max_per_city: 5, harbor_needs_water: true, badge_lq: 6.0, badge_share: 0.03, college_share: 0.15, text: "某行业就业区位熵≥1.25 且人数≥1000 或占比≥1% 时设对应区域；港口需临水。", county_note: "估算值。" },
  catalog: DISTRICT_CATALOG, industries: {}, national: { emp: nation.employed, avg_pay: nation.median_income },
  cities: districtsCities, counties: {},
});

// ---- 灾害 ---------------------------------------------------------------------
const DIS_TYPES = [
  { id: "hurricane", name: "台风", incident_types: ["台风"] }, { id: "flood", name: "洪涝", incident_types: ["洪涝"] },
  { id: "earthquake", name: "地震", incident_types: ["地震"] }, { id: "drought", name: "干旱", incident_types: ["干旱"] },
  { id: "fire", name: "森林火灾", incident_types: ["火灾"] }, { id: "severe_storm", name: "强对流", incident_types: ["强对流"] },
  { id: "winter", name: "低温冰雪", incident_types: ["冰雪"] }, { id: "other", name: "其他", incident_types: [] },
];
const prefDisasterRows = prefUnits.map(u => {
  const evs = DISASTER_EVENTS.filter(e => e[6].includes(u.code));
  const by = {}; for (const t of DIS_TYPES) by[t.id] = evs.filter(e => e[1] === t.id).length;
  return [u.code, evs.length, by.hurricane, by.flood, by.earthquake, by.drought, by.fire, by.severe_storm, by.winter, by.other, evs.length ? evs.map(e => e[0]).sort().pop() : null];
});
const disStates = {};
for (const p of PROVINCES) {
  const evs = DISASTER_EVENTS.filter(e => e[5].includes(p[1]));
  const by = {}; for (const t of DIS_TYPES) by[t.id] = evs.filter(e => e[1] === t.id).length;
  disStates[p[1]] = { total: evs.length, statewide: 0, by_type: by };
}
const recent = DISASTER_EVENTS.filter(e => e[0] >= "2024-01-01").sort((a, b) => b[0].localeCompare(a[0])).map(e => ({ disaster: e[0], type: e[1], incident_type: DIS_TYPES.find(t => t.id === e[1])?.name || "其他", title: e[2], date: e[0], state: e[5][0], counties: e[6], statewide: false, areas: e[6].length }));
const costliest = [...DISASTER_EVENTS].sort((a, b) => b[7] - a[7]).slice(0, 10).map(e => ({ name: e[2], type: DIS_TYPES.find(t => t.id === e[1])?.name || "其他", begin: e[0], cost_usd: e[7] * 1e8, deaths: e[8] }));
write("disasters.json", {
  version: 1, sources: ["public"], vintage: { fema: "公开报道整理 1998–2025", noaa: "公开灾损估算" },
  fema: { window: ["1998-01-01", "2025-12-31"], as_of: "2025-12-31", rule: "统计公开报道的重大自然灾害波及各地级单元的次数（1998 年以来）。", types: DIS_TYPES, counties: { columns: ["geoid","total","hurricane","flood","earthquake","drought","fire","severe_storm","winter","other","last_date"], rows: prefDisasterRows }, states: disStates, recent_days: 730, recent },
  noaa: { years: [1998, 2025], final: false, unit: "人民币元（公开估算）", rule: "公开报道的直接经济损失估算。", types: DIS_TYPES, states: {}, national: { events: DISASTER_EVENTS.length, cost_usd: sum(DISASTER_EVENTS.map(e => e[7])) * 1e8, deaths: sum(DISASTER_EVENTS.map(e => e[8])), by_year: [], costliest } },
});

// ---- 来源 ---------------------------------------------------------------------
write("sources.json", [
  { id: "datav", title: "DataV GeoAtlas 行政区划边界", publisher: "阿里云 DataV", homepage: "https://datav.aliyun.com/portal/school/atlas/area_selector", license: "公开", description: "省、地级行政区边界（含直辖市辖区）。", used_for: "world.json 边界与县级单元", vintage: "2023", files: [] },
  { id: "etopo", title: "ETOPO1 全球地形", publisher: "NOAA NCEI", homepage: "https://www.ncei.noaa.gov/products/etopo-global-relief-model", license: "公开", description: "1 弧分全球高程/水深，用于地形与地貌。", used_for: "world.json elev/relief", vintage: "2009", files: [] },
  { id: "natural_earth", title: "Natural Earth 河流湖泊与国家", publisher: "Natural Earth", homepage: "https://www.naturalearthdata.com/", license: "公有领域", description: "1:10m 河流、湖泊与 1:50m 国家边界。", used_for: "河流、湖泊、外国陆地", vintage: "v5", files: [] },
  { id: "stats", title: "国家统计局及各省统计公报", publisher: "国家统计局", homepage: "https://www.stats.gov.cn/", license: "公开", description: "人口、GDP、收入、产业结构（2023–2024，部分近似）。", used_for: "城市/省级/国家经济数据", vintage: "2023–2024", files: [] },
  { id: "census7", title: "第七次全国人口普查", publisher: "国家统计局", homepage: "https://www.stats.gov.cn/sj/pcsj/rkpc/7rp/", license: "公开", description: "年龄、受教育程度、流动人口、城镇化。", used_for: "透镜与市民结构", vintage: "2020", files: [] },
  { id: "transport", title: "交通运输部 / 民航局公报", publisher: "交通运输部、中国民航局", homepage: "https://www.mot.gov.cn/", license: "公开", description: "港口货物吞吐量、机场旅客吞吐量（2024）。", used_for: "infrastructure.json", vintage: "2024", files: [] },
  { id: "heritage", title: "世界遗产名录 / 国家历史文化名城", publisher: "UNESCO / 国务院", homepage: "https://whc.unesco.org/", license: "公开", description: "世界遗产与历史文化名城名录。", used_for: "wonders.json、heritage 透镜", vintage: "2024", files: [] },
  { id: "military_public", title: "国防公开信息", publisher: "官方公开报道", homepage: "", license: "公开", description: "五大战区机关驻地、现役员额与国防预算（仅公开口径）。已过滤基地精确位置、部队番号与涉密设施。", used_for: "military.json", vintage: "2025", files: [] },
  { id: "model", title: "合成模型", publisher: "本项目", homepage: "", license: "MIT", description: "地表覆盖、宜居指数、通勤、宽带、贸易流量、行业就业等为模型估算，均在对应文件注明。", used_for: "cover/pct、部分透镜、trade、districts、citizens", vintage: "2025", files: [] },
  { id: "compiled", title: "公开数据整理＋合成模型", publisher: "本项目", homepage: "", license: "MIT", description: "公开统计与报道整理后按格网/辖区铺展，部分指标为模型估算，见各文件 vintage 与 rule。", used_for: "lenses、counties、citizens、districts、trade、infrastructure", vintage: "2023–2025", files: [] },
  { id: "public", title: "公开报道与行业公报", publisher: "本项目整理", homepage: "", license: "公开", description: "资源站点位置与规模据公开报道、行业公报整理，入选阈值为示意。", used_for: "resources.json", vintage: "2024", files: [] },
]);

console.log("完成。城市", cityRows.length, "陆地格", landCells.length, "河流", rivers.length, "资源", resItems.length, "奇观", wonders.length);