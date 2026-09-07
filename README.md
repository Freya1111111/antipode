# 对跖点 · Antipode 🌍

> 点选地球上任意位置，找出它穿过地心的正对面 —— **垂直挖洞，你会从哪冒出来？**

一个作品级的 3D 对跖点可视化工具：写实地球（NASA Blue Marble 卫星贴图）、大气辉光、星空背景，点选任意地点即可查看对跖点坐标、海陆、最近城市、穿心距离与冷知识。

在线体验：https://freya-tong.gitee.io/antipode/ （Gitee Pages）

## ✨ 功能

- **3D 写实地球**：Blue Marble 卫星贴图 + 大气辉光 + 星空；拖拽旋转 / 滚轮缩放 / 触摸操作
- **四种定位方式**：地名搜索（内置 243 大城市 + Nominatim 在线增强）、📡 我的位置、精确坐标输入（十进制 / 度分秒 / 半球前缀）、点击地表
- **对跖点完整信息**：双向坐标（十进制 + 度分秒）、海陆判定（0.5° 位图）、最近城市、反查地名
- **数据统计**：穿心弦长（≈12,742km）、地表大圆距离（≈20,015km）、时差约 12h、季节相反
- **冷知识**：71% 对跖点在海洋、日期变更线、地心隧道想象
- **2D 降级模式**：WebGL 不可用时自动切换 Leaflet 2D 地图（高德 / OSM 双图层），功能不缺失
- **分享链接**：一键复制 `?lat=&lon=` 链接，对方打开即定位
- **离线优先**：除地图瓦片与在线地名增强外全部内置，网络失败自动降级

## 🚀 使用

### 方式一：本地直接打开（最简单）

双击 `dist/index.html`（单文件，全内置）或用浏览器打开 `src/index.html`（源码调试版）。

### 方式二：Gitee Pages 部署

1. 仓库已包含构建产物 `dist/`（单文件 + 资源）
2. Gitee 仓库 → 服务 → Gitee Pages → 选择分支 `master`、部署目录 `dist`、强制 HTTPS → 启动
3. 等待审核通过即可访问

## 🛠 开发

```bash
node --version        # 需要 Node ≥ 18

npm run test          # 单元测试（对跖点数学/距离/DMS/海陆/城市库/坐标解析）
npm run build:data    # 数据管线：NE GeoJSON → 海陆位图 + 城市库（含 100% 一致性校验）
npm run build         # 构建单文件产物 dist/index.html
```

目录结构：

```
src/
  index.html          页面（调试版，file:// 可直接打开）
  main.js             装配入口
  app/                业务模块（GeoModule/DataModule/LocationModule/Render3D/Render2D/UIModule）
  data/               构建生成：海陆位图 + 城市库（勿手改）
  vendor/             第三方库（three.js r148 / leaflet 1.9.4，均本地内置）
  assets/             地球纹理（Blue Marble 4K / 法线 / 星空）
tools/
  build-data.mjs      数据管线脚本
  build.mjs           单文件构建脚本
test/unit.mjs         单元测试
```

## 📊 数据来源与许可

| 数据 | 来源 | 许可 |
|------|------|------|
| 海陆位图 / 城市库 | Natural Earth 110m | 公共领域 |
| 地球纹理 | NASA Blue Marble（turban/webgl-earth 镜像） | 公共领域 |
| 地图瓦片 | 高德地图 / OpenStreetMap | 各自条款 |
| 地名在线增强 | OpenStreetMap Nominatim | ODbL（遵守 1 req/s 使用政策） |
| 3D 引擎 | three.js r148 | MIT |
| 2D 地图 | Leaflet 1.9.4 | BSD-2-Clause |

## 🗺 路线图

- [x] 阶段 0：数据管线（海陆位图 + 城市库 + 校验）
- [x] 阶段 1：3D 写实地球
- [x] 阶段 2：定位全套
- [x] 阶段 5：2D 降级模式
- [x] 阶段 6：分享链接 / 位置记忆 / 冷知识
- [x] 阶段 7：单文件构建 + Pages 部署
- [x] 阶段 4：穿心动画（三段式镜头穿越：俯冲 → 地心隧道岩层/粒子流/重力反转 → 破土而出；可暂停/跳过/调速/中断）
- [ ] 阶段 8：验收测试与文档收尾
- [ ] P2：双语切换 / 截图分享 / 音效

详细规划见 [项目方案书.md](项目方案书.md)。
