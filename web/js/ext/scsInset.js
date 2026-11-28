// 南海诸岛插图：固定于左下角的小canvas，绘制九段线、海南岛与主要群岛。独立屏幕空间，不随地图相机移动。
export async function initSCS() {
  let data;
  try {
    const res = await fetch("data/scs.json");
    if (!res.ok) return;
    data = await res.json();
  } catch { return; }

  const wrap = document.createElement("div");
  wrap.id = "scs-inset";
  wrap.className = "panel scs-inset";
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", "南海诸岛插图，含九段线");
  wrap.title = "南海诸岛 · 九段线";
  wrap.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:12;padding:4px;line-height:0;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.45);pointer-events:none;";
  // 叠放在小地图上方，避免遮挡；小地图隐藏时贴底。
  const place = () => {
    const mm = document.getElementById("minimap-wrap");
    const visible = mm && getComputedStyle(mm).display !== "none";
    const h = visible ? mm.getBoundingClientRect().height : 0;
    wrap.style.bottom = (12 + h + (h ? 8 : 0)) + "px";
  };
  place();
  window.addEventListener("resize", place);
  new MutationObserver(place).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  requestAnimationFrame(place);
  const cv = document.createElement("canvas");
  wrap.appendChild(cv);
  document.body.appendChild(wrap);

  const W = data.width, H = data.height;
  const scale = 0.82;
  const cw = Math.round(W * scale), ch = Math.round(H * scale);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = cw * dpr; cv.height = ch * dpr;
  cv.style.width = cw + "px"; cv.style.height = ch + "px";
  const ctx = cv.getContext("2d");
  ctx.scale(dpr * scale, dpr * scale);

  // 海水底色
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#16324f"); g.addColorStop(1, "#0e2438");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 海南岛
  if (data.hainan?.length) {
    ctx.beginPath();
    data.hainan.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = "#3f6b3a"; ctx.fill();
    ctx.strokeStyle = "#7fbf3f"; ctx.lineWidth = 0.8; ctx.stroke();
  }

  // 九段线
  ctx.strokeStyle = "#f2c94c"; ctx.lineWidth = 1.6; ctx.lineJoin = "round";
  for (const poly of data.dashes || []) {
    for (const ring of poly) {
      ctx.beginPath();
      ring.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.closePath();
      ctx.fillStyle = "rgba(242,201,76,0.85)"; ctx.fill();
    }
  }

  // 群岛标注
  ctx.fillStyle = "#e8eef2";
  ctx.font = "600 8px 'Noto Serif SC', 'Songti SC', STSong, SimSun, serif";
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  for (const it of data.islands || []) {
    ctx.beginPath(); ctx.arc(it.x, it.y, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = "#7fd1c0"; ctx.fill();
    ctx.fillStyle = "#dfe8ee";
    ctx.fillText(it.name, it.x + 3.5, it.y);
  }

  // 标题
  ctx.fillStyle = "#f2c94c";
  ctx.font = "700 10px 'Noto Serif SC', 'Songti SC', STSong, SimSun, serif";
  ctx.textAlign = "center";
  ctx.fillText(data.title || "南海诸岛", W / 2, 11);

  // 边框
  ctx.strokeStyle = "rgba(201,164,92,0.55)"; ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
}