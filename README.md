# cesium-boundary-25d

CesiumJS 伪 2.5D 行政区划边界可视化插件 + 配置工作台。把省 / 市 / 区县边界渲染成抬升顶面、阶梯墙体、底面轮廓的「2.5D 地景」，叠加影像裁剪、边界扫光、内外遮罩。不改地形、不碰业务图层，挂接到现有 Cesium 场景即可。

> 从零复现自 GIS 探索发现公众号文章《这个 CesiumJS 插件，不改地形，也能给区域边界加上"3D立体"效果》。

## 原理

不做真实三维挤出，用三层视觉元素拼出立体感：

- **顶面层**：带洞顶面承载区域影像 / 底色，外沿缓冲带与内边线；边界扫光在这层运行
- **伪墙体层**：沿顶面外沿向南偏移的一圈墙带，配合缓冲带形成阶梯厚度感
- **底面层**：南向偏移 + 遮挡差集，垫底托住抬升轮廓

## 仓库结构

```
packages/cesium-boundary-25d/   库本体（渲染器、配置、数据源、影像裁剪）
apps/workbench/                 Vue3 + Vite 配置工作台
examples/minimal-integration/   最小接入示例（ESM + Vite）
examples/minimal-integration-html/ 单文件示例（<script> 直接引入）
```

## 本地开发

```bash
pnpm install
pnpm dev          # 构建库 + 启动工作台 → http://localhost:5174
```

Cesium 静态资源（Workers / Assets / Widgets）已从 `cesium` npm 包复制到
`apps/workbench/public/cesium/`，工作台完全离线自包含，不依赖 CDN。

打开工作台：左侧切换行政区划、调节抬升 / 墙体 / 扫光 / 遮罩参数，右侧实时预览；
点右上角「导出配置」保存 JSON。视口较窄（<640px）时面板自动收起，可点蓝色圆点展开。

## 接入项目

### ESM（Vite / Webpack）

```bash
pnpm add cesium-boundary-25d cesium
```

```ts
import { BoundaryRenderer, DataVSource } from 'cesium-boundary-25d';

const renderer = new BoundaryRenderer(viewer.scene);
const boundary = await new DataVSource().load('320000'); // 江苏省
renderer.create(boundary, config); // config 来自工作台导出的 JSON，可省略
```

### 单文件（<script>）

先构建库：`pnpm --filter cesium-boundary-25d build`，然后直接打开
`examples/minimal-integration-html/index.html`。

## API

| API | 说明 |
| --- | --- |
| `new BoundaryRenderer(scene)` | 传入 `viewer.scene` 创建渲染器 |
| `create(boundary, config?)` | 首次渲染；已渲染态再次调用 = 销毁重建（切换区划） |
| `updateParams(patch)` | 增量更新参数，按字段最高 rebuild 级别路由 |
| `setLayerVisible('top'\|'wall'\|'bottom', visible)` | 图层显隐，不重建几何 |
| `destroy()` | 释放全部图元与影像层（幂等） |

数据源：`DataVSource`（按 adcode 加载）、`GeoJsonSource`（自定义 GeoJSON，支持 GCJ-02→WGS-84）。

## License

MIT

> AI生成
