// Hometown poster: a 1080×1440 vertical share image (WeChat-friendly) composed of a map frame centred on the
// selected city, its six yields, rank line, city-type badge and a scannable QR of the share link.
// With no city selected the poster frames the current view and carries the national totals instead.
// Pure Canvas 2D; the QR encoder is the vendored MIT qrcode-generator (js/vendor/qrcode.js, global `qrcode`).
import { drawIcon, hasIcon } from "../icons.js";
import { yieldValue, compact, money } from "../format.js";

export const CREDIT = "数据来源：国家统计局、七普、各省统计公报及公开资料";

export const POSTER_W = 1080;
export const POSTER_H = 1440;
const SERIF = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", STSong, SimSun, serif';
const SANS = '-apple-system, "Segoe UI", system-ui, sans-serif';

const MAP_X = 24, MAP_Y = 136, MAP_W = POSTER_W - 48, MAP_H = 768;
const HEAD_H = 132, FOOT_Y = 1288;

const RANK_LABEL = {
  population: "人口", gdp: "生产总值", gdp_per_capita: "人均生产总值", growth: "人口增长",
  food: "粮食", production: "产能", gold: "金币", science: "科技", culture: "文化",
};

function fit(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 3 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t + "…";
}

function star(ctx, x, y, R, r, color) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r : R;
    ctx[i ? "lineTo" : "moveTo"](x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function emblem(ctx, x, y, r) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = "#120d06"; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r - 2, 0, Math.PI * 2); ctx.fillStyle = "#c9a45c"; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r - 5.5, 0, Math.PI * 2); ctx.fillStyle = "#2a4d8f"; ctx.fill();
  star(ctx, x, y + 1, r * 0.47, r * 0.2, "#f8f0d8");
}

function rankLine(city) {
  const rs = Object.entries(city?.ranks || {})
    .filter(([k, v]) => RANK_LABEL[k] && Number.isFinite(v))
    .sort((a, b) => a[1] - b[1])
    .slice(0, 3)
    .map(([k, v]) => `${RANK_LABEL[k]}全国第${v}`);
  return rs.join(" · ");
}

// The six poster stats: population plus the five yields, in top-bar order.
function statRows(info) {
  const n = info.nation?.nation || {};
  const city = info.city;
  const rows = [{ key: "pop", label: "人口", color: "#e8dcc0", icon: "pop", value: city ? city.population : n.population, fmt: (v) => compact(v) }];
  for (const y of info.nation?.yields || []) {
    const v = city
      ? (y.key === "gold" ? city.gdp ?? city.yields?.gold : city.yields?.[y.key])
      : (y.key === "gold" ? n.gdp ?? n.yields?.gold : n.yields?.[y.key]);
    rows.push({ key: y.key, label: y.key === "gold" ? "金币 (GDP)" : y.label, color: y.color, icon: `y-${y.key}`, value: v, fmt: (vv) => yieldValue(y, vv) });
  }
  return rows;
}

function drawQR(ctx, url, x, y, size) {
  if (typeof qrcode !== "function") return false;
  let qr;
  try {
    qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
  } catch {
    return false;
  }
  const count = qr.getModuleCount();
  const quiet = 4;
  const cell = size / (count + quiet * 2);
  ctx.fillStyle = "#f2ead2";
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = "#14202e";
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        ctx.fillRect(x + (c + quiet) * cell, y + (r + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }
  ctx.strokeStyle = "rgba(201,164,92,.85)";
  ctx.lineWidth = 2;
  ctx.strokeRect(x - 1, y - 1, size + 2, size + 2);
  return true;
}

/**
 * info: {renderMap(canvas, w, h) → bool, lens, city (record|null), badge ({label,color}|null),
 *        nation (nation.json root), site (string), url (string)}
 * Returns the finished 1080×1440 canvas.
 */
export function composePoster(info) {
  const cv = document.createElement("canvas");
  cv.width = POSTER_W;
  cv.height = POSTER_H;
  const ctx = cv.getContext("2d");
  const city = info.city || null;
  const n = info.nation?.nation || {};

  // --- ground: deep water navy with two soft glows borrowed from the map palette ---
  const bg = ctx.createLinearGradient(0, 0, 0, POSTER_H);
  bg.addColorStop(0, "#132335");
  bg.addColorStop(0.55, "#0e1a29");
  bg.addColorStop(1, "#0b141f");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  let g = ctx.createRadialGradient(POSTER_W * 0.85, 60, 20, POSTER_W * 0.85, 60, 620);
  g.addColorStop(0, "rgba(201,164,92,.14)"); g.addColorStop(1, "rgba(201,164,92,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, POSTER_W, 500);
  g = ctx.createRadialGradient(80, POSTER_H * 0.8, 20, 80, POSTER_H * 0.8, 700);
  g.addColorStop(0, "rgba(42,77,143,.22)"); g.addColorStop(1, "rgba(42,77,143,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 700, POSTER_W, POSTER_H - 700);

  // --- header ---
  emblem(ctx, 76, 66, 30);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ecd08e";
  ctx.font = `bold 44px ${SERIF}`;
  ctx.fillText("中国文明", 128, 62);
  ctx.fillStyle = "#b9ab88";
  ctx.font = `italic 20px ${SERIF}`;
  ctx.fillText("把真实中国画成策略游戏地图", 130, 98);
  ctx.textAlign = "right";
  ctx.fillStyle = "#ecd08e";
  ctx.font = `24px ${SERIF}`;
  ctx.fillText(info.lens ? `${info.lens.name}透镜` : "地形", POSTER_W - 48, 60);
  ctx.fillStyle = "#b9ab88";
  ctx.font = `16px ${SANS}`;
  ctx.fillText(info.nation?.gdp_vintage || info.nation?.vintage || "", POSTER_W - 48, 94);
  ctx.textAlign = "left";
  ctx.fillStyle = "#c9a45c";
  ctx.fillRect(0, HEAD_H, POSTER_W, 3);
  ctx.fillStyle = "rgba(236,208,142,.25)";
  ctx.fillRect(0, HEAD_H + 6, POSTER_W, 1);

  // --- map frame ---
  const map = document.createElement("canvas");
  map.width = MAP_W;
  map.height = MAP_H;
  let ok = false;
  try {
    ok = info.renderMap(map, MAP_W, MAP_H);
  } catch (err) {
    console.warn("poster: map render failed", err);
  }
  ctx.fillStyle = "#0d2a47";
  ctx.fillRect(MAP_X, MAP_Y, MAP_W, MAP_H);
  if (ok) ctx.drawImage(map, MAP_X, MAP_Y);
  else {
    ctx.fillStyle = "#b9ab88";
    ctx.font = `22px ${SANS}`;
    ctx.textAlign = "center";
    ctx.fillText("地图渲染失败", POSTER_W / 2, MAP_Y + MAP_H / 2);
    ctx.textAlign = "left";
  }
  ctx.strokeStyle = "rgba(201,164,92,.6)";
  ctx.lineWidth = 2;
  ctx.strokeRect(MAP_X - 1, MAP_Y - 1, MAP_W + 2, MAP_H + 2);
  // 南海诸岛插图：复用屏幕左下角的既有插图画布（九段线按公开口径），置于图框左下，符合中国地图惯例。
  const inset = document.querySelector("#scs-inset canvas");
  if (inset && inset.width) {
    const iw = 168, ih = Math.round((inset.height / inset.width) * iw);
    const ix = MAP_X + 12, iy = MAP_Y + MAP_H - 12 - ih;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.55)";
    ctx.shadowBlur = 10;
    ctx.fillStyle = "#0e2438";
    ctx.fillRect(ix, iy, iw, ih);
    ctx.restore();
    ctx.drawImage(inset, ix, iy, iw, ih);
    ctx.strokeStyle = "rgba(201,164,92,.75)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ix - 0.5, iy - 0.5, iw + 1, ih + 1);
  }
  // 透镜色标：右下角小图例，让着色地图在海报里也能读。
  const lens = info.lens;
  if (lens?.ramp?.length && info.formatValue) {
    const rw = 260, rh = 10;
    const bx = MAP_X + MAP_W - 12 - rw - 16, by = MAP_Y + MAP_H - 12 - 44;
    ctx.fillStyle = "rgba(11,20,31,.82)";
    ctx.fillRect(bx - 10, by - 8, rw + 36, rh + 40);
    ctx.strokeStyle = "rgba(201,164,92,.5)";
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - 10.5, by - 8.5, rw + 37, rh + 41);
    const rg = ctx.createLinearGradient(bx, 0, bx + rw, 0);
    lens.ramp.forEach((c, i) => rg.addColorStop(i / (lens.ramp.length - 1), c));
    ctx.fillStyle = "rgba(0,0,0,.6)";
    ctx.fillRect(bx - 1, by - 1, rw + 2, rh + 2);
    ctx.fillStyle = rg;
    ctx.fillRect(bx, by, rw, rh);
    ctx.font = `14px ${SANS}`;
    ctx.fillStyle = "#d8cba8";
    ctx.textAlign = "left";
    ctx.fillText("≤ " + info.formatValue(lens, 0), bx, by + rh + 20);
    ctx.textAlign = "right";
    ctx.fillText("≥ " + info.formatValue(lens, 1), bx + rw, by + rh + 20);
    ctx.textAlign = "left";
  }

  // --- city / nation block ---
  ctx.fillStyle = "rgba(201,164,92,.5)";
  ctx.fillRect(0, MAP_Y + MAP_H + 12, POSTER_W, 1);
  const nameY = 992;
  const name = city ? city.name : "中国";
  ctx.font = `bold 72px ${SERIF}`;
  let nx = 48;
  if (city?.capital) {
    star(ctx, nx + 20, nameY - 24, 22, 9, "#f2c94c");
    nx += 52;
  }
  ctx.fillStyle = "#f3e6c4";
  ctx.fillText(name, nx, nameY);
  const nameW = ctx.measureText(name).width;
  const abbr = city ? (city.states || []).join("–") : "全国视图";
  if (abbr) {
    ctx.font = `28px ${SERIF}`;
    const aw = ctx.measureText(abbr).width + 36;
    const ax = nx + nameW + 28, ay = nameY - 46;
    ctx.fillStyle = "rgba(201,164,92,.16)";
    ctx.strokeStyle = "rgba(201,164,92,.55)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(ax, ay, aw, 52, 6) : ctx.rect(ax, ay, aw, 52);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ecd08e";
    ctx.fillText(abbr, ax + 18, nameY - 8);
  }
  // badge + ranks line
  const parts = [];
  if (city && info.badge?.label) parts.push(info.badge.label);
  const rl = city ? rankLine(city) : `人口 ${compact(n.population)} · GDP ${money(n.gdp)}`;
  if (rl) parts.push(rl);
  if (parts.length) {
    let px = 48;
    const py = 1040;
    if (city && info.badge?.label) {
      ctx.beginPath(); ctx.arc(px + 8, py - 8, 8, 0, Math.PI * 2);
      ctx.fillStyle = info.badge.color || "#6a7484"; ctx.fill();
      ctx.strokeStyle = "rgba(243,230,196,.7)"; ctx.lineWidth = 1.5; ctx.stroke();
      px += 26;
    }
    ctx.font = `26px ${SANS}`;
    ctx.fillStyle = "#d8cba8";
    ctx.fillText(fit(ctx, parts.join(" · "), POSTER_W - 96 - px), px, py);
  }

  // --- six-stat grid, 3×2 ---
  const rows = statRows(info);
  rows.forEach((r, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = 48 + col * 336, y = 1072 + row * 100;
    if (hasIcon(r.icon)) drawIcon(ctx, r.icon, x, y + 6, 40, { shadow: true });
    else {
      ctx.beginPath(); ctx.arc(x + 20, y + 26, 14, 0, Math.PI * 2);
      ctx.fillStyle = r.color; ctx.fill();
    }
    ctx.font = `20px ${SANS}`;
    ctx.fillStyle = "#b9ab88";
    ctx.fillText(r.label, x + 52, y + 26);
    ctx.font = `bold 32px ${SERIF}`;
    ctx.fillStyle = r.color;
    ctx.fillText(r.value == null ? "–" : r.fmt(r.value), x + 52, y + 66);
  });

  // --- footer: QR + site + credit ---
  ctx.fillStyle = "#c9a45c";
  ctx.fillRect(0, FOOT_Y, POSTER_W, 3);
  ctx.fillStyle = "rgba(236,208,142,.25)";
  ctx.fillRect(0, FOOT_Y + 6, POSTER_W, 1);
  const qrOk = drawQR(ctx, info.url || "", 48, 1304, 120);
  const tx = qrOk ? 196 : 48;
  ctx.fillStyle = "#c9a45c";
  ctx.font = `bold 30px ${SERIF}`;
  ctx.fillText(info.site || "中国文明", tx, 1348);
  ctx.fillStyle = "#d8cba8";
  ctx.font = `22px ${SANS}`;
  ctx.fillText(qrOk ? "扫码进入 · 搜你的家乡，开一局文明" : (info.url || "").slice(0, 60), tx, 1384);
  ctx.fillStyle = "#b9ab88";
  ctx.font = `16px ${SANS}`;
  ctx.fillText(fit(ctx, CREDIT + " · 示意地图，非标准地图", POSTER_W - tx - 48), tx, 1414);

  // --- gold frame ---
  ctx.strokeStyle = "rgba(201,164,92,.85)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, POSTER_W - 2, POSTER_H - 2);
  return cv;
}