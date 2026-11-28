// The advisors' data model: three "levels" (states, metros, counties) of rows with typed fields, plus the links
// between rows and the hex map (row → highlight, cell → row). Built once from app.data (counties.json optional).
//
//   level = {id, label, noun, rows: [row], fields: [field], field(key), value(row, key),
//            highlight(rows, opts) → app.state.highlight, rowAtCell(cell) → row | null, focus(row), byKey: Map}
//   row   = {key, name, sub, level, ref, v: {fieldKey: value}}
//   field = {key, label, format, unit, higher_is, source, description, lens?, group, derived?}
import { fin, ratio } from "./util.js";
import { frameBox } from "./frame.js";

const COUNTY_LENS = {
  density: "density", income: "income", home_value: "home", poverty: "poverty", median_age: "age", foreign_born: "foreign_born",
  bachelors: "bachelors", broadband: "broadband", commute: "commute", homeownership: "homeownership", uninsured: "uninsured",
  forest: "forest", developed: "developed",
  // 中国版县级透镜：名城古迹、文化区、宜居指数、灾害、城镇化率
  heritage: "heritage", culture_region: "culture_region", amenities: "amenities", disasters: "disasters", urban: "urban",
};
// County measures we can roll up to states and metros as population-weighted means.
const ROLLUP = ["density", "poverty", "median_age", "foreign_born", "bachelors", "broadband", "commute", "homeownership", "uninsured", "heritage", "amenities", "urban"];
// Rolled-up means that only approximate the area's true value (a median, a mean of rates or of an index).
const APPROX = new Set(["median_age", "commute", "heritage", "amenities", "urban"]);
// County counts summed to states and metros (中国版无分县驻军计数，置空)。
const SUMS = [];
const LAND_KEYS = ["forest", "crop", "pasture", "grass", "shrub", "wetland", "developed"];
export const LAND_LABEL = {
  forest: "森林", crop: "耕地", pasture: "牧区", grass: "草原", shrub: "荒漠灌丛", wetland: "湿地", developed: "建设用地",
};
export const LAND_COLOR = {
  forest: "#3f7a3a", crop: "#d2c457", pasture: "#93b852", grass: "#b9b06a", shrub: "#c9a874", wetland: "#4f9a86", developed: "#9a8f9e",
};
export { LAND_KEYS };

export function buildData(app) {
  const { cities = [], states = [], nation = {}, counties, resources, sources = [] } = app.data;
  const w = app.w;
  const grid = w.grid;
  const owner = w.raw.owner;
  const countyOf = w.raw.county || [];
  const n = grid.size;

  // --- cell indexes ---------------------------------------------------------------------------------------------
  const stateCells = new Map();
  const countyCells = new Map();
  for (let i = 0; i < n; i++) {
    const o = owner[i];
    if (!(o >= 0)) continue;
    if (!stateCells.has(o)) stateCells.set(o, []);
    stateCells.get(o).push(i);
    const c = countyOf[i];
    if (c >= 0) {
      if (!countyCells.has(c)) countyCells.set(c, []);
      countyCells.get(c).push(i);
    }
  }
  // cell → metro: footprints, smaller metros first so a bigger metro's majority wins; then every city's own cell.
  const cellMetro = new Map();
  for (let k = cities.length - 1; k >= 0; k--) for (const cell of cities[k].footprint || []) cellMetro.set(cell, cities[k]);
  for (const c of cities) if (c.cell != null) cellMetro.set(c.cell, c);

  const srcTitle = new Map(sources.map((s) => [s.id, s]));
  const nat = nation.nation || {};
  const vintage = nation.vintage || "国家统计局";
  const countyVintage = counties?.vintage || "公开数据整理";

  // --- fields ---------------------------------------------------------------------------------------------------
  const F = (key, label, format, o = {}) => ({ key, label, format, unit: o.unit || null, higher_is: o.higher_is || "neutral", source: o.source || "", description: o.description || "", lens: o.lens || null, group: o.group || "经济", derived: !!o.derived });
  const econFields = (src) => [
    F("population", "人口", "int", { unit: "人", source: src, group: "人口", description: `常住人口（${vintage}）。`, lens: "density" }),
    F("growth", "增长", "signed", { unit: "人口变化", higher_is: "neutral", source: "pep_population", group: "人口", description: `${(nat.growth_years || []).join("–")} 人口变化（各省统计公报，两年同口径）。` }),
    F("gdp", "地区生产总值", "money", { unit: "元/年", source: "bea_gdp", description: `${nation.gdp_vintage || "国家统计局"}：当年价地区生产总值，按生产地统计。` }),
    F("gdp_pc", "人均GDP", "usd", { unit: "元/人", higher_is: "good", source: "bea_gdp", description: "地区生产总值 ÷ 常住人口。" }),
    F("median_income", "人均可支配收入", "usd", { unit: "人均可支配收入", higher_is: "good", source: src, group: "繁荣", description: `居民人均可支配收入（${vintage}）。`, lens: "income" }),
    F("median_rent", "租金", "usd", { unit: "月租金中位数", source: src, group: "繁荣", description: `月租金中位数（${vintage}）。` }),
    F("home_value", "住宅均价", "usd", { unit: "住宅均价中位数", source: src, group: "繁荣", description: `自有住宅价值中位数（${vintage}）。`, lens: "home" }),
    F("affordability", "住宅均价 ÷ 收入", "ratio", { unit: "收入年数", higher_is: "bad", group: "繁荣", description: "住宅均价中位数 ÷ 人均可支配收入中位数：一套普通住宅相当于多少年收入。", derived: true }),
    F("rent_burden", "租金 ÷ 收入", "pct", { unit: "月租×12÷年收入", higher_is: "bad", source: src, group: "繁荣", description: "月租金中位数 × 12 ÷ 人均可支配收入中位数（中位数之比，非负担人群占比）。" }),
    F("unemployment", "失业率", "pct", { unit: "失业人口÷劳动力", higher_is: "bad", source: src, group: "繁荣", description: `失业人口 ÷ 劳动力人口（${vintage}）。` }),
    F("employed", "就业人口", "int", { unit: "就业居民", source: src, description: `就业人口，按居住地统计（${vintage}）。` }),
    ...(nation.yields || []).filter((y) => y.unit !== "usd").map((y) => F(`y_${y.key}`, `${y.label}从业人数`, "int", { unit: "从业人数", source: src, group: "产出", description: y.description })),
  ];
  const rollupFields = () => counties ? [...ROLLUP.map((k) => {
    const f = counties.fields.find((x) => x.key === k);
    if (!f) return null;
    const approx = APPROX.has(k);
    return F(k, f.label + (approx ? " ≈" : ""), f.format, {
      unit: f.unit, higher_is: f.higher_is, source: f.source || "census7", group: groupOf(k), lens: COUNTY_LENS[k],
      description: k === "density" ? `常住人口 ÷ 土地面积，按所辖地级单元汇总（${countyVintage}）。`
        : `${f.description} 由地级单元按人口加权平均汇总${approx ? "（近似值，非本地实际数值）" : ""}${f.source === "census7" || !f.source ? `（${countyVintage}）` : ""}。`,
      derived: true,
    });
  }), ...SUMS.flatMap(([n, p]) => {
    const fn = counties.fields.find((x) => x.key === n), fp = counties.fields.find((x) => x.key === p);
    if (!fn || !fp) return [];
    return [
      F(n, fn.label, fn.format, { unit: fn.unit, source: fn.source, group: groupOf(n), description: `${fn.description} 按所辖地级单元求和（${countyVintage}）。`, derived: true }),
      F(p, fp.label, fp.format, { unit: fp.unit, source: fp.source, group: groupOf(p), lens: COUNTY_LENS[p], description: `${fp.description} 所辖地级单元计数之和 ÷ 其基数人口之和（${countyVintage}）。`, derived: true }),
    ];
  })].filter(Boolean) : [];

  // --- roll-ups from counties -------------------------------------------------------------------------------------
  const roll = { states: new Map(), metros: new Map() };
  const cRows = [];
  if (counties) {
    const col = Object.fromEntries(counties.columns.map((k, j) => [k, j]));
    counties.rows.forEach((r, i) => cRows.push({ r, i }));
    const add = (map, key, r) => {
      if (key == null) return;
      let a = map.get(key);
      if (!a) map.set(key, (a = { pop: 0, land: 0, s: {}, wt: {}, n: {}, d: {}, dn: {}, dp: {}, zp: {} }));
      const pop = r[col.population];
      if (fin(pop)) a.pop += pop;
      if (fin(r[col.land_km2])) a.land += r[col.land_km2];
      for (const k of ROLLUP) {
        if (k === "density") continue;
        const v = r[col[k]];
        if (fin(v) && fin(pop) && pop > 0) {
          a.s[k] = (a.s[k] || 0) + v * pop;
          a.wt[k] = (a.wt[k] || 0) + pop;
        }
      }
      for (const [n, p] of SUMS) {
        if (col[n] == null) continue;
        const c = r[col[n]], s = col[p] != null ? r[col[p]] : null;
        if (!fin(c)) continue;
        a.n[n] = (a.n[n] || 0) + c;
        // A county with a zero count (share 0) has no implied base: it is estimated from its population at the
        // base-to-population ratio of the other counties (if every county is zero the share stays null, not 0).
        if (fin(s) && s > 0) {
          a.d[n] = (a.d[n] || 0) + c / s;
          a.dn[n] = (a.dn[n] || 0) + c;
          if (fin(pop)) a.dp[n] = (a.dp[n] || 0) + pop;
        } else if (c === 0 && fin(pop)) a.zp[n] = (a.zp[n] || 0) + pop;
      }
    };
    for (const { r } of cRows) {
      add(roll.states, r[col.state], r);
      add(roll.metros, r[col.cbsa], r);
    }
  }
  const rolled = (map, key) => {
    const a = map.get(key);
    const out = {};
    if (!a) return out;
    out.density = a.land > 0 ? a.pop / a.land : null;
    out.land_km2 = a.land || null;
    for (const k of ROLLUP) if (k !== "density") out[k] = a.wt[k] ? a.s[k] / a.wt[k] : null;
    for (const [n, p] of SUMS) {
      out[n] = a.n[n] ?? null;
      const zeroBase = a.zp[n] && a.dp[n] ? (a.zp[n] * a.d[n]) / a.dp[n] : 0;
      out[p] = a.d[n] > 0 ? a.dn[n] / (a.d[n] + zeroBase) : null;
    }
    return out;
  };

  const econValues = (o) => ({
    population: o.population ?? null,
    growth: o.growth ?? null,
    gdp: o.gdp ?? o.yields?.gold ?? null,
    gdp_pc: ratio(o.gdp ?? o.yields?.gold, o.population),
    median_income: o.median_income ?? null,
    median_rent: o.median_rent ?? null,
    home_value: o.home_value ?? null,
    affordability: ratio(o.home_value, o.median_income),
    rent_burden: o.rent_burden ?? null,
    unemployment: o.unemployment ?? null,
    employed: o.employed ?? null,
    ...Object.fromEntries((nation.yields || []).filter((y) => y.unit !== "usd").map((y) => [`y_${y.key}`, o.yields?.[y.key] ?? null])),
  });

  // --- resources by place ---------------------------------------------------------------------------------------
  const items = resources?.items || [];
  const typeById = new Map((resources?.types || []).map((t) => [t.id, t]));
  const mwByMetro = new Map();
  items.forEach((it) => {
    if (typeById.get(it.type)?.unit !== "MW" || !fin(it.value) || !it.cbsa) return;
    mwByMetro.set(it.cbsa, (mwByMetro.get(it.cbsa) || 0) + it.value);
  });

  // --- states ---------------------------------------------------------------------------------------------------
  const stateRows = (Array.isArray(states) ? states : []).map((s, idx) => ({
    key: s.abbr, name: s.name, sub: s.abbr, level: "states", ref: idx,
    v: {
      name: s.name, abbr: s.abbr, ...econValues(s), ...rolled(roll.states, s.abbr),
      ...Object.fromEntries(LAND_KEYS.map((k) => [`land_${k}`, s.land?.[k] ?? null])),
      energy_mw: s.energy ? s.energy.total : null,
    },
  }));
  const landFields = LAND_KEYS.map((k) => F(`land_${k}`, LAND_LABEL[k], "pct", { unit: "占土地面积比例", source: "nlcd", group: "土地", description: `土地中${LAND_LABEL[k]}的占比（遥感地表覆盖数据，区域内六边形格均值）。`, lens: k === "forest" ? "forest" : k === "developed" ? "developed" : null }));
  const energyField = F("energy_mw", "已映射电力装机", "mw", { unit: "兆瓦（已映射站点）", source: "eia_860m", group: "能源", description: "地图上作为资源标注的电站装机容量（各类型超过规模门槛者），并非全部装机。" });
  const states_ = makeLevel({
    id: "states", label: "省份", noun: "省",
    rows: stateRows,
    fields: [F("name", "省份", "text", { group: "名称" }), ...econFields("stats"), ...rollupFields(), F("land_km2", "土地面积", "km2", { unit: "km²", source: "datav", group: "土地", derived: true }), ...landFields, energyField],
    highlight: (rows) => ({ states: new Set(rows.map((r) => r.ref)) }),
    rowAtCell: (cell, byKey) => (owner[cell] >= 0 ? stateRows[owner[cell]] || null : null),
    focus: (row) => app.selectState(row.ref, { fly: true }),
    cellsOf: (row) => stateCells.get(row.ref) || [],
  });

  // --- metros ---------------------------------------------------------------------------------------------------
  const metroRows = cities.map((c) => ({
    key: c.id, name: c.name, sub: (c.states || []).join("–"), level: "metros", ref: c,
    v: {
      name: c.name, states: (c.states || []).join("–"), kind: c.metro === false ? "中小城市" : "都市",
      ...econValues(c), ...rolled(roll.metros, c.id), energy_mw: mwByMetro.get(c.id) ?? 0,
    },
  }));
  const metroByCity = new Map(metroRows.map((r) => [r.ref, r]));
  const metros = makeLevel({
    id: "metros", label: "城市", noun: "城市",
    rows: metroRows,
    fields: [F("name", "城市", "text", { group: "名称" }), F("states", "所属省份", "text", { group: "名称" }), F("kind", "类型", "text", { group: "名称", description: "都市区（城区人口 5 万以上）或中小城市。" }), ...econFields("stats"), ...rollupFields(), F("land_km2", "土地面积", "km2", { unit: "km²", source: "datav", group: "土地", derived: true }), energyField],
    highlight: (rows, o = {}) => {
      const cells = new Set();
      for (const r of rows) for (const c of r.ref.footprint || [r.ref.cell]) cells.add(c);
      return { cells, cities: rows.length <= (o.ringMax ?? 30) ? new Set(rows.map((r) => r.key)) : undefined };
    },
    rowAtCell: (cell) => { const c = cellMetro.get(cell); return c ? metroByCity.get(c) : null; },
    focus: (row) => app.selectCity(row.ref, { fly: true }),
    cellsOf: (row) => row.ref.footprint || [row.ref.cell],
  });

  // --- counties ---------------------------------------------------------------------------------------------------
  let counties_ = null;
  if (counties) {
    const cols = counties.columns;
    const cityName = new Map(cities.map((c) => [c.id, c.name]));
    // counties.json carries the culture_region category id; tables and filters read better with its name.
    const tradName = new Map((app.lensById?.get("culture_region")?.categories || []).map((c) => [c.id, c.name]));
    const countyRows = cRows.map(({ r, i }) => {
      const v = {};
      cols.forEach((k, j) => (v[k] = r[j]));
      v.metro = v.cbsa ? cityName.get(v.cbsa) || null : null;
      if (v.culture_region != null) v.culture_region = tradName.get(v.culture_region) || v.culture_region;
      return { key: v.geoid, name: shortCounty(v.name), full: v.name, sub: v.state, level: "counties", ref: i, v };
    });
    // counties.json rows follow world.json counties; map by geoid anyway in case they ever diverge.
    const worldIdx = new Map((w.raw.counties || []).map((c, k) => [c.geoid, k]));
    for (const row of countyRows) row.ref = worldIdx.get(row.key) ?? row.ref;
    const rowByWorld = new Map(countyRows.map((r) => [r.ref, r]));
    // Counties smaller than a hex own no cell: counties.json `cell` (the hex nearest the county's centre) stands in.
    const cellsOfRow = (r) => countyCells.get(r.ref) || (Number.isInteger(r.v.cell) ? [r.v.cell] : []);
    const fields = counties.fields.filter((f) => f.key !== "cbsa" && f.key !== "geoid" && f.key !== "cell").map((f) => ({
      ...F(f.key, f.key === "name" ? "地级单元" : f.label, f.format, { unit: f.unit, higher_is: f.higher_is, source: f.source, description: f.description, lens: COUNTY_LENS[f.key], group: groupOf(f.key) }),
    }));
    fields.splice(2, 0, F("metro", "城市", "text", { group: "名称", description: "该地级单元所属的城市（若在地图上）。" }));
    counties_ = makeLevel({
      id: "counties", label: "地级单元", noun: "地级单元",
      rows: countyRows, fields,
      highlight: (rows) => {
        const cells = new Set();
        for (const r of rows) for (const c of cellsOfRow(r)) cells.add(c);
        return { cells };
      },
      rowAtCell: (cell) => (countyOf[cell] >= 0 ? rowByWorld.get(countyOf[cell]) || null : null),
      focus: (row) => {
        let cells = cellsOfRow(row);
        // A county smaller than a hex owns no cell: frame its metro instead, or open its state.
        if (!cells.length && row.v.cbsa) cells = cities.find((c) => c.id === row.v.cbsa)?.footprint || [];
        if (!cells.length) return app.selectState(row.v.state, { fly: true });
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const c of cells) {
          const x = grid.cx(c), y = grid.cy(c);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        const R = grid.R * 6;
        frameBox(app, { x0: x0 - R, y0: y0 - R, x1: x1 + R, y1: y1 + R }, { pad: 24, maxScale: 2.4 });
      },
      cellsOf: (row) => cellsOfRow(row),
    });
  }

  const countiesOffMap = counties_ ? counties_.rows.filter((r) => !counties_.cellsOf(r).length).length : 0; // no hex, not even a stand-in
  return {
    app, nation, nat, vintage, countyVintage, countiesOffMap,
    levels: { states: states_, metros, counties: counties_ },
    stateCells, countyCells, cellMetro, metroByCity,
    items, typeById,
    source: (id) => srcTitle.get(id) || null,
  };
}

/** 中国地级单元名无 " County"/" Parish" 后缀，直接返回原名（表格与图表标签用）。 */
export function shortCounty(name) {
  return String(name || "");
}

function groupOf(k) {
  if (["population", "density", "median_age", "foreign_born", "growth"].includes(k)) return "人口";
  if (["income", "home_value", "poverty", "homeownership", "uninsured"].includes(k)) return "繁荣";
  if (["bachelors", "broadband"].includes(k)) return "知识";
  if (["commute"].includes(k)) return "日常生活";
  if (["forest", "crop", "pasture", "developed", "land_km2"].includes(k)) return "土地";
  if (["name", "state", "metro"].includes(k)) return "名称";
  if (["heritage", "culture_region"].includes(k)) return "文脉";
  if (["amenities", "mhlth", "loneliness"].includes(k)) return "宜居";
  if (["disasters"].includes(k)) return "灾害";
  if (["urban", "veterans", "veterans_pct", "armed_forces", "armed_forces_pct"].includes(k)) return "军事";
  return "其他";
}

function makeLevel(def) {
  const fieldByKey = new Map(def.fields.map((f) => [f.key, f]));
  const byKey = new Map(def.rows.map((r) => [r.key, r]));
  return {
    ...def,
    byKey,
    field: (k) => fieldByKey.get(k) || null,
    value: (row, k) => row.v[k] ?? null,
    numericFields: () => def.fields.filter((f) => f.format !== "text"),
    /** Add fields after the fact (optional files that load on demand); a key already present is skipped. */
    addFields(list) {
      for (const f of list) {
        if (fieldByKey.has(f.key)) continue;
        def.fields.push(f);
        fieldByKey.set(f.key, f);
      }
    },
  };
}

// --- fields from files that load on demand ------------------------------------------------------------------------
// extendData(data, names) loads the named files (military, districts, citizens) through app.loadData and adds their
// columns to the levels once per data model. Missing files (null) add nothing. Returns the loaded files by name.
const F4 = (key, label, format, o = {}) => ({ key, label, format, unit: o.unit || null, higher_is: o.higher_is || "neutral", source: o.source || "", description: o.description || "", lens: o.lens || null, group: o.group || "其他", derived: !!o.derived });

export async function extendData(data, names) {
  const app = data.app;
  const files = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await app.loadData(n).catch(() => null)])));
  data.extended ??= new Set();
  for (const n of names) {
    if (data.extended.has(n) || !files[n]) continue;
    data.extended.add(n);
    try {
      if (n === "military") extendMilitary(data, files[n]);
      if (n === "districts") extendDistricts(data, files[n]);
      if (n === "citizens") extendCitizens(data, files[n]);
    } catch (err) {
      console.error(`advisors: could not add the ${n} columns`, err);
    }
  }
  return files;
}

function extendMilitary(data, mil) {
  const { states, metros } = data.levels;
  const v = mil.vintage || {};
  const instBy = (k) => {
    const m = new Map();
    for (const it of mil.installations || []) if (it[k]) m.set(it[k], (m.get(it[k]) || 0) + 1);
    return m;
  };
  const byState = instBy("state"), byMetro = instBy("cbsa");
  const src = { personnel: "military_public", spending: "military_public" };
  states.addFields([
    F4("mil_active", "现役军人", "int", { unit: "人", source: src.personnel, group: "军事", description: `全国现役军人约 200 万（${v.personnel || "公开报道"}）。仅公开口径，无分省数据。` }),
    F4("mil_guard_reserve", "武警与预备役", "int", { unit: "人", source: src.personnel, group: "军事", description: `武警与预备役人员（${v.personnel || "公开报道"}）。仅公开口径，无分省数据。` }),
    F4("mil_civilian", "文职", "int", { unit: "人", source: src.personnel, group: "军事", description: `军队文职人员（${v.personnel || "公开报道"}）。仅公开口径，无分省数据。` }),
    F4("def_spending", "国防支出", "money", { unit: "元/年", source: src.spending, group: "军事", description: `2025 年全国国防预算约 1.784 万亿元（${v.spending || "公开数据整理"}）。仅公开口径，无分省数据。` }),
    F4("def_per_resident", "人均国防支出", "usd", { unit: "元/人", source: src.spending, group: "军事", description: `全国国防支出 ÷ 全国人口（${v.spending || "公开数据整理"}）。仅公开口径，无分省数据。` }),
    F4("def_pct_gdp", "国防占GDP比重", "pct", { unit: "占全国GDP比重", source: src.spending, group: "军事", description: `全国国防支出 ÷ 全国GDP（${v.spending || "公开数据整理"}）。仅公开口径，无分省数据。` }),
    F4("installations", "军事设施", "int", { unit: "处（公开报道）", source: "military_public", group: "军事", description: `五大战区机关驻地等公开军事设施（${v.installations || "公开报道"}）。仅公开口径，无分省数据，不含精确位置与部队番号。` }),
  ]);
  for (const r of states.rows) {
    const s = mil.states?.[r.key];
    const p = s?.personnel, sp = s?.spending;
    Object.assign(r.v, {
      mil_active: p?.active?.total ?? null, mil_guard_reserve: p?.guard_reserve?.total ?? null, mil_civilian: p?.civilian?.total ?? null,
      def_spending: sp?.total ?? null, def_per_resident: sp?.per_resident ?? null, def_pct_gdp: sp?.pct_gdp ?? null,
      installations: s ? byState.get(r.key) || 0 : null,
    });
  }
  metros.addFields([
    F4("encampment", "驻防", "text", { source: "military_public", group: "军事", description: `城市达到驻防规则时显示要塞或驻军城，否则为空。${mil.rules?.encampment || mil.rule || ""}` }),
    F4("installations", "军事设施", "int", { unit: "处（公开报道）", source: "military_public", group: "军事", description: `位于城市范围内的公开军事设施（${v.installations || "公开报道"}）。规模不可直接比较。仅公开口径，无分省数据。` }),
  ]);
  for (const r of metros.rows) {
    const c = mil.cities?.[r.key];
    r.v.encampment = c ? (c.tier === "fortress" ? "要塞" : "驻军城") + (c.naval ? "（海军）" : "") : null;
    r.v.installations = byMetro.get(r.key) || 0;
  }
}

function extendDistricts(data, d) {
  const { metros, counties } = data.levels;
  const cat = new Map((d.catalog || []).map((c) => [c.id, c]));
  const vint = d.vintage || "国家统计局";
  const lb = (x) => (x?.lower_bound ? "（至少）" : "");
  metros.addFields([
    F4("city_type", "城市类型", "text", { source: "bls_qcew", group: "区域", description: `城市徽章：以最强区域命名，当某特色产业的就业占比达到全国 3 倍以上时获得（${vint}）。为空表示无区域达标（多元经济）。` }),
    F4("districts", "区域", "text", { source: "bls_qcew", group: "区域", description: `城市达标的产业区域，按强度排序。${d.rule?.text || ""}` }),
    F4("n_districts", "区域数量", "int", { source: "bls_qcew", group: "区域", description: "达标区域的数量（最多 5 个）。" }),
    F4("qcew_jobs", "就业岗位", "int", { unit: "个岗位（按单位所在地）", source: "bls_qcew", group: "区域", description: `年均就业岗位，全部登记类型，按所辖地级单元汇总（${vint}）。按单位所在地统计，与按居住地统计的人口数据口径不同。` }),
    F4("qcew_pay", "平均工资", "usd", { unit: "元/岗·年", source: "bls_qcew", group: "区域", description: `岗位年均工资（${vint}）。` }),
    F4("top_industry", "最具特色行业", "text", { source: "bls_qcew", group: "区域", description: "区位熵最高且岗位数不少于 1,000 的细分行业。" }),
    F4("top_lq", "区位熵", "lq", { unit: "×全国就业占比", source: "bls_qcew", group: "区域", description: "最具特色行业的区位熵：该行业占本市就业之比 ÷ 其占全国就业之比。部分数据缺失时为下限值。" }),
  ]);
  for (const r of metros.rows) {
    const c = d.cities?.[r.key];
    const top = c?.top?.[0];
    Object.assign(r.v, {
      city_type: c?.badge?.label ?? null,
      districts: c ? (c.districts || []).map((x) => cat.get(x.id)?.name || x.id).join(", ") || null : null,
      n_districts: c ? (c.districts || []).length : null,
      qcew_jobs: c?.emp ?? null, qcew_pay: c?.avg_pay ?? null,
      top_industry: top ? `${d.industries?.[top.naics]?.title || top.naics}${lb(top)}` : null,
      top_lq: top?.lq ?? null,
    });
  }
  if (counties && d.counties) {
    counties.addFields([
      F4("districts", "区域", "text", { source: "bls_qcew", group: "区域", description: `地级单元达标的产业区域，按强度排序（${vint}）。${d.rule?.county_note || ""}` }),
      F4("qcew_jobs", "就业岗位", "int", { unit: "个岗位（按单位所在地）", source: "bls_qcew", group: "区域", description: `年均就业岗位，全部登记类型（${vint}）。` }),
    ]);
    for (const r of counties.rows) {
      const c = d.counties[r.key];
      r.v.districts = c ? (c.districts || []).map((x) => cat.get(x[0])?.name || x[0]).join(", ") || null : null;
      r.v.qcew_jobs = c?.emp ?? null;
    }
  }
}

// Citizens: a few telling shares of each ACS row (the City View draws the whole mix as person icons).
const CZ = [
  ["workforce", "executive", "管理与高管"], ["workforce", "engineer", "工程与科研"], ["workforce", "healer", "医疗卫生"],
  ["workforce", "service", "服务业"], ["workforce", "farmer", "农林牧渔"], ["workforce", "builder", "建筑与维修"],
  ["workforce", "maker", "制造与运输"],
  ["age", "child", "少年儿童"], ["age", "young", "青年"], ["age", "elder", "65岁以上长者"],
  ["commute", "drove_alone", "独自驾车"], ["commute", "transit", "公共交通"], ["commute", "walk", "步行上班"], ["commute", "home", "居家办公"],
  ["education", "graduate", "研究生学历"],
  ["nativity", "born_in_state", "本省出生"], ["nativity", "foreign_born", "境外出生"],
];
function extendCitizens(data, cz) {
  const { metros } = data.levels;
  const vint = cz.vintage || "国家统计局";
  const label = new Map(Object.entries(cz.groups || {}).flatMap(([row, list]) => list.map((g) => [`${row}.${g.key}`, g.label])));
  const rowDesc = cz.rows || {};
  const grp = { workforce: "市民：职业", age: "市民：年龄", commute: "市民：通勤", education: "市民：受教育程度", nativity: "市民：籍贯" };
  metros.addFields([
    ...CZ.map(([row, key, lbl]) => F4(`cz_${key}`, lbl, "pct", {
      unit: `占${(rowDesc[row] || row).toLowerCase()}的比例`, source: "stats", group: grp[row],
      description: `${label.get(`${row}.${key}`) || lbl}：占${(rowDesc[row] || row).toLowerCase()}的比例（${vint}）。数据缺失处为空。${row === "commute" ? "按就业人口计算，而非全部居民。" : ""}`,
    })),
    F4("cz_median_age", "年龄中位数", "years", { unit: "岁", source: "stats", group: grp.age, description: `居民年龄中位数（${vint}）：本地实际中位数，与地级单元汇总的近似值不同。` }),
    F4("cz_degree", "本科及以上占比", "pct", { unit: "占25岁以上成人比例", source: "stats", group: grp.education, description: `25 岁以上成人中本科及以上学历占比（${vint}）。` }),
    F4("cz_specialist", "最突出的市民群体", "text", { source: "stats", group: "市民", description: `相对全国占比最突出的群体（至少 1.5 倍）。${cz.rule?.text || ""}` }),
  ]);
  for (const r of metros.rows) {
    const c = cz.cities?.[r.key];
    for (const [row, key] of CZ) r.v[`cz_${key}`] = c?.[row]?.shares?.[key] ?? null;
    r.v.cz_median_age = c?.age?.median ?? null;
    r.v.cz_degree = c?.education?.bachelors_plus ?? null;
    const sp = (c?.specialists || []).find((s) => s.ratio >= 1);
    r.v.cz_specialist = sp ? `${label.get(`${sp.row}.${sp.key}`) || sp.key} ×${sp.ratio.toFixed(1)}${c.reliable === false ? "（小样本，仅供参考）" : ""}` : null;
  }
}

/** The highlight for a set of rows of one level, with defaults (gold outline, other land dimmed when asked). */
export function rowsHighlight(level, rows, opts = {}) {
  if (!level || !rows || !rows.length) return null;
  const one = rows.length === 1 ? rows[0] : null;
  const label = opts.label ?? (one ? (one.level === "states" ? one.name : `${one.full || one.name}${one.sub ? `, ${one.sub}` : ""}`) : "");
  return { ...level.highlight(rows, opts), dimOthers: !!opts.dim, color: opts.color, label };
}
