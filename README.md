# 中国文明（chinaciv）

[![License: MIT](https://img.shields.io/badge/License-MIT-c9a45c.svg)](LICENSE)
[![Deploy Pages](https://github.com/zhensong1211/chinaciv/actions/workflows/pages.yml/badge.svg)](https://github.com/zhensong1211/chinaciv/actions/workflows/pages.yml)
[![Stars](https://img.shields.io/github/stars/zhensong1211/chinaciv?style=social)](https://github.com/zhensong1211/chinaciv/stargazers)
[![Forks](https://img.shields.io/github/forks/zhensong1211/chinaciv?style=social)](https://github.com/zhensong1211/chinaciv/forks)

> 把真实的中国画成一张 4X 策略游戏地图。
> China, drawn as a 4X strategy-game map from real public statistics — a Chinese-language replica of Karpathy's *usaciv*.

**在线 demo / Live demo：<https://zhensong1211.github.io/chinaciv/>**（GitHub Pages，main 分支推送后自动部署）

[![中国文明地图首页](docs/preview-map.jpg)](https://zhensong1211.github.io/chinaciv/)

六边形地形、城市产出横幅、资源图标、透镜着色、城市视图（市民／区域／经济）、顾问仪表盘、图鉴、分享链接与一键家乡海报（1080×1440 竖版，含城市产出、排名与二维码）。

本项目是 Andrej Karpathy「usaciv」（<https://karpathy.ai/usaciv/>，MIT 协议）的**中国版复刻**：前端逻辑与布局与原项目保持一致，全部展示内容为中文，数据替换为中国公开数据与注明口径的合成模型。

## 亮点

- **真实数据策略地图**：20992 个六边形格（Albers 等积投影），地表覆盖、地貌、河流湖泊与资源图标；300+ 城市产出横幅（粮食／产能／金币／科技／文化）。
- **透镜系统**：人口密度、人均 GDP、人均可支配收入、房价收入比、通勤、宽带、贸易流量等 22 种着色透镜，附色标与数据来源。
- **城市视图**：市民就业、区域产业（LQ 专业化）、经济结构六页签；城市类型徽章（如「金融之城」）。
- **顾问仪表盘**：经济、人口、民生、军事（仅公开口径）等顾问报告。
- **一键家乡海报**：选中城市即生成 1080×1440 竖版分享图——区域地图、六产出、全国排名、城市徽章、南海诸岛插图与回流二维码，微信可直接粘贴。
- **零依赖前端**：ES modules + Canvas 2D，无框架、无构建；数据管线为 Node.js .mjs 脚本。

## 家乡海报

分享面板 →「生成家乡海报」：以家乡为中心取景（沿海城市自动向陆地偏移），附产出六宫格、排名与扫码回流链接。

<img src="docs/preview-poster.jpg" width="360" alt="上海家乡海报示例：地图、六产出、排名与二维码">

## 快速开始

无需 npm、无需构建步骤，仅需 Node.js（≥18）：

```bash
node pipeline/fetch.mjs     # 首次：下载原始边界／高程数据（部分境外源需代理；raw/ 不在仓库中）
node pipeline/build.mjs     # 生成 web/data/ 下 16 个 JSON（约 1–2 分钟）
node pipeline/scs.mjs       # 生成南海诸岛插图数据 web/data/scs.json
node pipeline/server.mjs    # 本地静态服务器 → http://localhost:8123
```

浏览器打开 <http://localhost:8123> 即可。任意静态服务器托管 `web/` 目录亦可（需 HTTP，不能 file://）。

重新下载原始边界／高程数据：`node pipeline/fetch.mjs`（部分境外源需代理）。
残留英文展示文字自检：`node pipeline/sweep.mjs`。

## 目录结构

```
pipeline/            Node.js 数据管线（.mjs）
  build.mjs          主构建：格网、地形、城市、省级、透镜、图层、奇观、贸易等
  scs.mjs            南海诸岛插图（九段线）
  fetch.mjs          原始数据下载
  server.mjs         本地静态服务器（no-store）
  geo.mjs            Albers 投影、六边形格网、几何工具
  data/              人工整理的公开数据表（城市、省份、站点、线路等）
  raw/               原始边界 GeoJSON 与 ETOPO 高程切片（不入仓库，fetch.mjs 重新下载）
web/                 静态前端（ES modules + Canvas 2D，无框架）
  index.html         页面骨架
  css/               样式
  js/                渲染、交互、顾问、城市视图、图层等
  data/              构建产物（16 个 JSON + scs.json）
docs/                预览图（README 首屏地图与家乡海报示例）
GLOSSARY.md          汉化词汇表与标识符规则（内部 code 保留英文）
LICENSE              MIT（保留原项目版权声明）
```

## 数据与口径

- 格网：Albers 等积投影（lat1=25、lat2=47、lat0=35、lon0=105），pointy-top odd-r 六边形，半径约 25 km，164×128 = 20992 格；坐标单位为"地图 km"，y 向下。
- 边界：阿里云 DataV GeoAtlas（省、地级、直辖市辖区）；高程／水深：NOAA ETOPO1；河流湖泊：Natural Earth。
- 统计：国家统计局及各省统计公报（2023–2024）、第七次全国人口普查（2020）、交通运输部／民航局公报（2024）。
- 合成模型：地表覆盖、宜居指数、通勤、宽带、贸易流量、行业就业等为模型估算，均在对应 JSON 的 `vintage`／`rule`／`sources` 中注明；游戏内"图鉴 → 数据来源"可逐条查看。
- 货币一律人民币（¥），进位使用万／亿／万亿。
- 免责声明：本图为风格化游戏地图，**非标准地图**；边界、行政区划与地名仅为示意，不作为边界划定、行政管理或导航的依据；南海诸岛插图（九段线与岛名）按公开口径绘制。

## 敏感信息过滤清单（军事层）

复刻过程中对军事相关内容做了如下过滤，仅保留官方公开口径：

1. **基地精确位置与边界**：不收录任何基地、训练场、限制区的精确坐标或边界多边形。`military.json` 的 `ranges` 为空数组；`installations` 仅含五大战区机关驻地城市（南京、广州、兰州、沈阳、北京，据公开报道），`tier` 统一为"驻地"级，`area_km2`、`cells` 均为 null。
2. **部队番号与装备部署**：不收录任何部队番号、编制、装备型号与部署细节；军种字段仅保留"其他（联合战区机关）"一类。
3. **涉密设施**：不收录任何涉密设施名称、坐标或描述。
4. **分省驻军与开支**：无公开分省数据，`states` 全部为 null，顾问"军事"页相关表格与地图着色留空并注明原因。
5. **城市驻军人口**：不设城市驻军图层，"驻军城市"表为空；城镇化率等替代指标仅使用公开统计。
6. **保留的全国公开总量**：现役员额约 200 万、2025 年国防预算约 1.784 万亿元（占 GDP 约 1.3%）、五大战区机关驻地城市。以上均为官方公开报道口径，并在界面与 `sources.json`（`military_public`）中注明"仅公开信息"。

## 参与贡献

欢迎 Issue 与 PR：数据口径修正（附公开来源）、新透镜、新图层、无障碍与移动端体验优先。汉化用词见 [GLOSSARY.md](GLOSSARY.md)；界面展示文字一律中文，内部 code 保留英文。

## English summary

**chinaciv** renders China as a 4X strategy-game map: 20,992 hex cells (Albers equal-area projection), terrain / land cover / rivers / resources, yield banners for 348 cities (food, production, gold, science, culture), 22 data lenses, a city view (citizens, districts, economy), advisor dashboards, a pedia, search, share links and one-click **hometown posters** (1080×1440 vertical PNG with the city's yields, national ranks and a QR code back to the live view).

It is a Chinese-language replica of Andrej Karpathy's [usaciv](https://karpathy.ai/usaciv/) (MIT): same front-end logic and layout, all display text in Chinese, data replaced with Chinese public statistics (NBS, 7th census, provincial bulletins) plus clearly-labelled synthetic models. Zero-dependency front-end (ES modules + Canvas 2D, no framework, no build); the data pipeline is plain Node.js `.mjs` scripts.

Live demo: <https://zhensong1211.github.io/chinaciv/>. The map is a stylised game map, **not a standard map**; boundaries and names are illustrative only. See the README above for data provenance and the military-content filtering list.

## 许可

MIT。前端代码衍生自 usaciv（Copyright (c) Andrej Karpathy），保留原版权声明；数据管线与整理数据为本项目编写。