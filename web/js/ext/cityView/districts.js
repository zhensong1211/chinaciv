// City View "Districts": the metro's real industry specialisation (districts.json, BLS QCEW) as strategy-game
// districts, plus the Encampment tier from military.json (installations + armed-forces residents).
//
//   cityDistricts(ddata, mil, id) → [district]   the metro's districts, strongest first, each with what the dock and
//                                                the map plaques need ({id, name, short, color, icon, lq, emp, …})
//   badgeOf(ddata, id) → {label, text, color, icon, district} | null | undefined   the city-type badge
//   districtsHtml(m, ddata, mil) → HTML          the section body
//   badgeHtml(m, ddata) → HTML                   the header badge
import { esc, int, pct } from "../../format.js";
import { compact, money } from "./fmt.js";
import { icon } from "../../ui/icon.js";
import { hasIcon } from "../../icons.js";

// Icons the district catalog names (d-*) are not drawn yet; until they are, a near icon from the set stands in,
// and canvas plaques without any icon get the letter in `mark`.
const FALLBACK = {
  campus: ["y-science", "🎓"], commercial_hub: ["i-finance", "💰"], industrial_zone: ["i-manufacturing", "🏭"],
  harbor: ["i-transportation", "⚓"], theater_square: ["i-arts", "🎭"], entertainment_complex: ["i-accommodation", "🎡"],
  aerodrome: ["i-transportation", "✈️"], government_plaza: ["i-public_admin", "🏛"], encampment: [null, "⛺"],
  aqueduct: ["i-utilities", "💧"],
};
const SHORT = {
  campus: "学院区", commercial_hub: "商业区", industrial_zone: "工业区", harbor: "港口区", theater_square: "剧院区",
  entertainment_complex: "娱乐区", aerodrome: "机场区", government_plaza: "行政广场", encampment: "军营",
  aqueduct: "水利区",
};
const TIER = { garrison: "驻防", fortress: "要塞" };

const catCache = new WeakMap();
function catalog(ddata) {
  let m = catCache.get(ddata);
  if (!m) catCache.set(ddata, (m = new Map((ddata?.catalog || []).map((c) => [c.id, c]))));
  return m;
}

export function iconFor(id, cat) {
  if (cat?.icon && hasIcon(cat.icon)) return cat.icon;
  const f = FALLBACK[id]?.[0];
  return f && hasIcon(f) ? f : null;
}

const instCache = new WeakMap();
function installationsById(mil) {
  let m = instCache.get(mil);
  if (!m) instCache.set(mil, (m = new Map((mil?.installations || []).map((i) => [i.id, i]))));
  return m;
}

/**
 * The metro's districts: districts.json entries (strongest first), with military.json's Encampment merged in (its
 * tier label; added at the end when only military.json has one).
 */
export function cityDistricts(ddata, mil, id) {
  const cat = catalog(ddata);
  const row = ddata?.cities?.[id] || null;
  const mc = mil?.cities?.[id] || null;
  const out = [];
  for (const d of row?.districts || []) {
    const c = cat.get(d.id) || {};
    const spec = d.via === "specialty" && d.sub;
    out.push({
      ...d, name: c.name || d.id, color: c.color || "#5a6a7a", icon: iconFor(d.id, c), emoji: FALLBACK[d.id]?.[1] || "◆",
      cat: c, subName: d.sub ? c.sub?.[d.sub] || ddata.industries?.[d.sub]?.title || d.sub : null,
      // The map plaque: a speciality-qualified district is labelled by that speciality (its own LQ is the reason).
      short: spec ? c.sub?.[d.sub] || SHORT[d.id] : SHORT[d.id] || c.name || d.id,
      mapLq: spec ? d.sub_lq : d.lq,
      military: d.id === "encampment" ? mc : null,
    });
  }
  if (mc && !out.some((d) => d.id === "encampment")) {
    const c = cat.get("encampment") || {};
    out.push({
      id: "encampment", name: c.name || "军营", color: c.color || "#8a4a3a", icon: iconFor("encampment", c), emoji: "⛺",
      cat: c, lq: null, emp: null, short: TIER[mc.tier] || "军营", mapLq: null, military: mc, militaryOnly: true,
    });
  }
  for (const d of out) {
    if (d.military) d.tierLabel = TIER[d.military.tier] || d.military.tier;
  }
  return out;
}

/** The city-type badge; undefined while districts.json is loading, null when there is none. */
export function badgeOf(ddata, id) {
  if (!ddata) return ddata; // undefined (loading) or null (missing)
  const row = ddata.cities?.[id];
  if (!row) return null;
  if (!row.badge) return { label: "多元均衡", text: "没有区域达到特色标准：各产业分布均衡", color: "#6a7484", icon: null, district: null };
  const c = catalog(ddata).get(row.badge.district) || {};
  return { ...row.badge, color: c.color || "#6a7484", icon: iconFor(row.badge.district, c), emoji: FALLBACK[row.badge.district]?.[1] };
}

export function badgeHtml(m, ddata) {
  const b = badgeOf(ddata, m.city.id);
  if (!b) return "";
  return `<span class="cv-type${b.district ? "" : " plain"}" style="--tc:${esc(b.color)}" title="城市类型：${esc(b.text || b.label)}（国家统计局 ${esc(String(ddata.year || ""))}）">
    <span class="cv-type-ic">${icon(b.icon, b.emoji || "◆", { size: 13 })}</span>${esc(b.label)}</span>`;
}

const ge = (lb) => (lb ? "≥" : "");
const signed = (x) => (x == null ? "–" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`);

function lqTag(lq, lb, tip) {
  if (lq == null) return "";
  const cls = lq >= 1.25 ? "hi" : lq <= 0.75 ? "lo" : "mid";
  return `<span class="cv-lq ${cls}" title="${esc(tip || `区位熵：为全国就业占比的 ${lq.toFixed(2)} 倍`)}">×${ge(lb)}${lq.toFixed(1)}</span>`;
}

function districtCard(d, row, ddata, mil) {
  const nat = ddata?.national || {};
  const c = d.cat || {};
  const lb = !!d.lower_bound;
  const supTip = lb ? `（${d.suppressed} 个地级单元数据未公开，此为下限值）` : "";
  const facts = [];
  if (d.emp != null) {
    facts.push(`<div><span>就业</span><b>${ge(lb)}${compact(d.emp)}</b><small>${d.share != null ? `占全市 ${pct(d.share, 1)}` : ""}</small></div>`);
  }
  if (d.avg_pay != null) {
    facts.push(`<div><span>平均薪酬</span><b>${money(d.avg_pay)}</b><small>${row?.avg_pay != null ? `全市 ${money(row.avg_pay)}` : ""}</small></div>`);
  }
  if (d.strength != null) {
    facts.push(`<div title="超出全国均值的就业人数：就业 − 就业 ÷ 区位熵（区域排名依据）"><span>超出均值</span><b>${ge(lb)}${compact(Math.max(0, d.strength))}</b><small>个岗位</small></div>`);
  }
  let spec = "";
  if (d.sub && d.subName) {
    // the speciality's own withheld flag (districts.json sub_lower_bound; older files: the top-industries row)
    const slb = d.sub_lower_bound ?? !!(row?.top || []).find((t) => t.naics === d.sub)?.lower_bound;
    spec = `<p class="cv-dc-sub">${d.via === "specialty" ? "特色达标" : "最强特色"}：<b>${esc(d.subName)}</b> ${lqTag(d.sub_lq, slb, slb ? `区位熵：至少为全国占比的 ${d.sub_lq.toFixed(2)} 倍（部分数据未公开，此为下限值）` : undefined)}${
      d.sub_emp != null ? ` <small>${ge(slb)}${compact(d.sub_emp)} 个岗位</small>` : ""}${
      d.via === "specialty" && d.lq != null ? `<br><small>该区域产业整体为全国占比的 ${d.lq.toFixed(2)} 倍；仅这一特色行业即达到标准。</small>` : ""}</p>`;
  }
  let milHtml = "";
  if (d.military) {
    const mc = d.military;
    const inst = installationsById(mil);
    const names = (mc.installations || []).map((i) => inst.get(i)?.name).filter(Boolean);
    milHtml = `<div class="cv-dc-mil">
      <p><b>${esc(d.tierLabel)}</b>${mc.naval ? "（海军）" : ""}：现役军人居民 ${int(mc.armed_forces)} 人，占16岁以上人口的 ${pct(mc.share, mc.share < 0.01 ? 2 : 1)}（仅公开信息）。</p>
      ${names.length ? `<p class="cv-dc-inst">${names.slice(0, 5).map((n) => `<span>${esc(n)}</span>`).join("")}${
        mc.installation_count > Math.min(5, names.length) ? `<small>另有 ${mc.installation_count - Math.min(5, names.length)} 处</small>` : ""}</p>` : ""}
    </div>`;
  }
  const caveat = c.caveat ? `<p class="cv-dc-cav">${esc(c.caveat)}</p>` : "";
  const title = d.militaryOnly ? `${esc(d.name)} · ${esc(d.tierLabel)}` : d.military ? `${esc(d.name)} · ${esc(d.tierLabel)}` : esc(d.name);
  return `<div class="cv-dc" style="--dc:${esc(d.color)}" title="${esc(c.description || "")}${esc(supTip)}">
    <div class="cv-dc-h"><span class="cv-dc-hex">${icon(d.icon, d.emoji, { size: 18 })}</span>
      <div class="cv-dc-t"><b>${title}</b><small>${esc(c.description || "")}</small></div>
      ${d.lq != null ? lqTag(d.lq, lb, `区位熵：本市这些行业的就业占比为全国占比的 ${d.lq.toFixed(2)} 倍。${supTip}`) : ""}</div>
    ${facts.length ? `<div class="cv-dc-f">${facts.join("")}</div>` : ""}
    ${spec}${milHtml}${caveat}
  </div>`;
}

function topTable(row, ddata) {
  const top = row?.top || [];
  if (!top.length) return "";
  const max = Math.max(...top.map((t) => t.lq || 0), 1);
  return `<h4 class="cv-h4">最具特色的行业 <span class="muted">按区位熵排序</span></h4>
  <div class="cv-top" role="table" aria-label="最具特色的行业">
    <div class="cv-top-r cv-top-hd" role="row"><span role="columnheader">行业</span><span role="columnheader">就业</span><span role="columnheader">×全国</span><span role="columnheader">薪酬</span><span role="columnheader">年增幅</span></div>
    ${top.map((t) => {
      const title = ddata.industries?.[t.naics]?.title || `行业 ${t.naics}`;
      const lb = !!t.lower_bound;
      return `<div class="cv-top-r" role="row" title="${esc(title)}（行业代码 ${esc(t.naics)}）${lb ? `。下限值：${t.suppressed} 个地级单元数据未公开。` : ""}">
        <span role="cell" class="cv-top-n">${esc(title)}<i style="width:${((Math.log(1 + (t.lq || 0)) / Math.log(1 + max)) * 100).toFixed(1)}%"></i></span>
        <span role="cell">${ge(lb)}${compact(t.emp)}</span>
        <span role="cell"><b>${t.lq != null ? `${ge(lb)}${t.lq.toFixed(1)}` : "–"}</b></span>
        <span role="cell">${money(t.avg_pay)}</span>
        <span role="cell" class="${t.oty_pct == null ? "" : t.oty_pct >= 0 ? "good" : "bad"}">${signed(t.oty_pct)}</span></div>`;
    }).join("")}
  </div>`;
}

/** The Districts section body. ddata: districts.json (undefined while loading, null when missing). */
export function districtsHtml(m, ddata, mil) {
  if (ddata === undefined) return `<p class="muted cv-note">正在加载区域…</p>`;
  if (!ddata) return `<p class="muted cv-note">暂无区域数据。</p>`;
  const id = m.city.id;
  const row = ddata.cities?.[id] || null;
  const list = cityDistricts(ddata, mil, id);
  const b = badgeOf(ddata, id);
  let lead;
  if (!row) {
    lead = `<p class="cv-lead">公开统计未发布 ${esc(m.city.name)} 所属地级单元的分行业就业数据，因此没有产业区域。</p>`;
  } else {
    const cnt = row.counties ? `（来自 ${row.counties[1]} 个地级单元中的 ${row.counties[0]} 个）` : "";
    lead = `<p class="cv-lead">${b?.district ? `<b class="cv-type-l" style="--tc:${esc(b.color)}">${esc(b.label)}</b> · ${esc(b.text || "")}。` : ""}${
      `共统计就业 ${int(row.emp)} 人${esc(cnt)}，平均薪酬 ${money(row.avg_pay)}（全国 ${money(ddata.national?.avg_pay)}）。`}</p>`;
  }
  const cards = list.length
    ? `<div class="cv-dcs">${list.map((d) => districtCard(d, row, ddata, mil)).join("")}</div>`
    : row ? `<p class="muted cv-note">这里没有区域达到特色标准：本市就业结构与全国大体一致。</p>` : "";
  const milRule = mil?.rule && list.some((d) => d.military) ? `<p><b>军营等级</b>（仅公开信息）：${esc(mil.rule)}</p>` : "";
  return `${lead}
    ${cards}
    ${topTable(row, ddata)}
    <div class="cv-schematic">
      <p><b>◆ 地图示意</b> 每个区域以牌匾形式标在城市附近的六边形格上。位置为示意：展示城市的产业特色，而非就业的实际分布。</p>
    </div>
    <details class="cv-more cv-rule"><summary>区域如何选定</summary>
      <p>${esc(ddata.rule?.text || "")}</p>${milRule}
      <p>就业统计按单位所在地计数，而非从业者居住地；不含个体经营、多数农业从业者、铁路及现役军人。</p>
    </details>
    <p class="cv-note">${esc(ddata.vintage || "国家统计局")}，涵盖各类所有制（行政广场与军营仅计政府及国有单位）。×N = 区位熵；≥ = 下限值（部分地级单元数据未公开）。${
      mil && list.some((d) => d.military) ? ` 军营等级口径：${esc(typeof mil.vintage === "object" ? [mil.vintage.installations, mil.vintage.acs].filter(Boolean).join("；") : mil.vintage || "")}（仅公开信息）。` : ""}</p>`;
}
