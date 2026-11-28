// Map-art extension: tile improvements (Interstates and major highways, railroads, ports, airports),
// military forts and restricted ground, wonders and protected land, and freight trade routes, each as a static layer
// drawn into the cached map (nothing animates; an idle map draws no frames), with a switch in the "Map" menu.
//
// Data: infrastructure.json, military.json, wonders.json and trade.json (loaded eagerly by main.js right after the
// first frame; app.loadData returns the same promise). A missing file (null) leaves its layers off and their switches
// harmless. Defaults: roads, rail, ports & airports, military and wonders on (roads, rail and hubs only from the region
// view in: see each layer's minRpx), trade routes off.
import { createModel } from "./model.js";
import { makeLayers } from "./layers.js";
import { tips } from "./tips.js";

const TOGGLES = [
  { id: "roads", label: "公路", icon: "t-road", def: true, title: "高速公路与主要公路（公开地图数据，仅作地图示意）", layers: ["roads"] },
  { id: "rail", label: "铁路", icon: "t-rail", def: true, title: "干线与支线铁路（公开地图数据，仅作地图示意）", layers: ["rail"] },
  { id: "hubs", label: "港口与机场", icon: "d-harbor", def: true, title: "交通运输部主要港口（按吞吐量）与民航局主要客运及货运机场", layers: ["hubs"] },
  { id: "military", label: "军事", icon: "m-army", def: true, title: "仅公开信息：五大战区机关驻地等军事设施，最大训练区域以军事管理区显示", layers: ["forts", "restricted", "plates"] },
  { id: "wonders", label: "奇观", icon: "w-landmark", def: true, title: "游览人次最多的保护地、顶尖科研大学与精选文化遗产", layers: ["wonders", "protected", "plates"] },
  { id: "trade", label: "贸易线路", icon: "t-trade", def: false, title: "省际最大的 40 条货运流（合成模型估算）", layers: ["trade"] },
];

export function install(app) {
  const model = createModel(app.w);
  const on = Object.fromEntries(TOGGLES.map((t) => [t.id, t.def]));
  const layers = makeLayers(model, on, { tips, app });
  for (const l of layers) app.registerStaticLayer(l);

  for (const t of TOGGLES) {
    app.ui.addMapToggle({
      id: t.id, label: t.label, icon: t.icon, title: t.title, default: t.def,
      get: () => on[t.id],
      set: (v) => {
        on[t.id] = !!v;
        app.requestDraw();
      },
    });
  }

  const apply = (name, data) => {
    model.setData(name, data);
    app.requestDraw();
  };
  for (const name of ["infrastructure", "military", "wonders", "trade"]) {
    if (app.data[name] !== undefined) apply(name, app.data[name]);
    else app.loadData(name).then((d) => apply(name, d), (err) => console.warn(`map layers: ${name} failed to load`, err));
  }

  // For debugging and the gallery: the model and switches.
  app.mapArt = { model, on, layers };
}
