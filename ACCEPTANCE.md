# OrthoIllusion 项目验收文档

> 项目：Monument Valley Demo — 基于 Three.js 的视觉错位解谜
> 版本：`0.1.0`（`package.json`）
> 验收基线：Git 提交 `13f5094`（已合并 `origin/main` 的 `f8b18eb` 验收注释更新，以及石桥平面跟随拖拽与正交双轴同步拖拽修复）
> 文档更新日期：2026-12-21
> 验收环境：Windows / Node.js `v22.14.0` / npm `11.2.0`
> 构建命令：`npm run build`（= `tsc --noEmit && vite build`）

---

## 1. 验收说明

### 1.1 验收范围

本文档覆盖以下交付内容：

1. 源码工程：`src/` 下的类型定义、核心逻辑层、Three.js 渲染层、三关关卡数据、应用入口与样式，以及 `tests/corridor.ts` 逻辑验证脚本。
2. 工程配置：`package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`.gitignore`。
3. 功能验收：双相机、正交双轴（方位角 + 俯仰角）同步旋转与磁吸、整数网格图、门锁与 BFS 寻路、双模式错位判定、角色跨越错位边、机关平面跟随旋转、第 3 关“错位回廊”状态机与点灯过场、GLSL 风格化着色、接缝发光、调试视图、三关卡与 HUD。
4. 自动化回归：`tests/corridor.ts` 对第 3 关双轴对齐、桥向、过场、门锁与寻路的断言。
5. 非功能验收：类型检查、生产构建、资源释放、性能约束、兼容性与安全约束。

### 1.2 验收判定符号

| 符号 | 含义 |
| --- | --- |
| 通过（代码） | 已通过源码走查确认实现与需求一致 |
| 通过（构建） | 已通过命令执行确认 |
| 通过（测试） | 已通过自动化回归脚本确认 |
| 待人工 | 需要在浏览器中按用例步骤人工执行并记录结果 |

### 1.3 本次已执行的自动检查

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 严格类型检查 | `tsc --noEmit`（由 `npm run build` 触发） | 通过，无类型错误 |
| 生产构建 | `vite build`（由 `npm run build` 触发） | 通过，19 个模块完成转换 |
| 构建产物 | `dist/index.html`、`dist/assets/index-ccG4WTyN.css`（`5.01 kB`）、`dist/assets/index-C1Gou_6M.js`（`565.30 kB`，gzip `148.19 kB`） | 已生成 |
| 构建告警 | 单 chunk 约 `565.30 kB`（gzip `148.19 kB`） | 仅体积提示，不阻断验收 |
| 第 3 关回归测试 | `npx esbuild tests/corridor.ts --bundle --platform=node --outfile=<临时文件> && node <临时文件>` | 通过，输出 `PASS 90 90`、`PASS 90 270`、`PASS 270 90`、`PASS 270 270` |

> 说明：交互与视觉类验收项需要在浏览器中按第 7 章用例执行。仓库同时跟踪了可直接静态试玩的 `dist/` 产物（`dist/assets/ortho-38670a7aa2.js`、`dist/assets/ortho-525aea2468.css`、`dist/THREE-LICENSE.txt`）；后续本地改动合并后如需静态试玩，请先重新执行 `npm run build` 更新 `dist/`。

---

## 2. 交付物清单

### 2.1 工程根目录

| 文件 | 作用 | 验收关注点 |
| --- | --- | --- |
| `index.html` | 页面骨架与 HUD DOM | 所有 HUD 元素 id 与 `main.ts` 取值一致；新增 `#pitch-panel` / `#pitch-slider`；入口脚本为 `/src/main.ts` |
| `package.json` | 依赖与脚本 | `dev/build/preview` 脚本；Three.js `^0.170.0`；TypeScript `^5.7.2`；Vite `^6.0.5` |
| `tsconfig.json` | TypeScript 配置 | `strict: true`、`noUnusedLocals`、`noUnusedParameters`、`resolveJsonModule` |
| `vite.config.ts` | Vite 配置 | 开发端口 `5173` |
| `.gitignore` | 忽略计划文档 | 忽略 `PLAN.md`、`plan.md` |
| `README.md` | 项目说明 | 第三关通关角度、操作、目录结构与回归测试命令与实际实现一致 |
| `ACCEPTANCE.md` | 本文档 | 验收依据 |

### 2.2 源码与测试目录

| 文件 | 分层 | 主要职责 |
| --- | --- | --- |
| `src/main.ts` | 应用编排 | 初始化、三关卡加载、交互、双轴磁吸、HUD 同步、第 3 关过场与主循环 |
| `src/style.css` | 表现层 | HUD 布局、状态色、响应式全屏画布、俯仰面板与禁用态 |
| `src/vite-env.d.ts` | 类型声明 | Vite 客户端类型 |
| `src/types/level.ts` | 类型层 | 关卡、方块、机关、节点、边、路径、`corridor` 与双轴配置类型 |
| `src/core/GraphManager.ts` | 纯逻辑层 | 节点图、整数旋转、物理边、错位边、门锁、BFS |
| `src/core/IllusionDetector.ts` | 纯逻辑层 | 模式 A 规则判定（含俯仰角）、模式 B NDC 投影判定 |
| `src/core/CharacterController.ts` | 纯逻辑层 | 图节点插值移动、错位边中点瞬移、`onStep` 节点回调 |
| `src/core/Corridor.ts` | 纯逻辑层 | 第 3 关错位回廊状态机、阶段过滤、过场缓动与状态文案 |
| `src/core/illusionMath.ts` | 纯逻辑层 | 视平面接缝方向、边缘中点与 `seamAngles` 接缝角度计算 |
| `src/render/SceneManager.ts` | 渲染层 | 正交双轴/透视相机、OrbitControls、渲染循环与视口同步 |
| `src/render/LevelBuilder.ts` | 渲染层 | 关卡 JSON 转 Three.js 方块、机关组、角色与第 3 关布景（门/金灯/光环） |
| `src/render/Shaders.ts` | 渲染层 | 方块、角色、接缝发光 GLSL 着色器 |
| `src/render/SeamGlowVisualizer.ts` | 渲染层 | 错位接缝脉冲发光 |
| `src/render/DebugVisualizer.ts` | 渲染层 | 节点球、物理边、错位边调试视图 |
| `src/levels/level1.json` | 数据层 | 第 1 关：旋转桥梁错位 |
| `src/levels/level2.json` | 数据层 | 第 2 关：双方位角错位阶梯 |
| `src/levels/level3.json` | 数据层 | 第 3 关：错位回廊（双轴、蓝桥/金桥、金灯与门锁） |
| `tests/corridor.ts` | 回归测试 | 第 3 关双轴对齐、桥向、过场、门锁与寻路断言 |

---

## 3. 总体架构与数据流

### 3.1 分层约束

项目严格分为三层，并增加独立回归测试，满足“逻辑与渲染解耦”的验收要求：

1. **数据层**：`src/levels/*.json` 与 `src/types/level.ts`，只描述关卡数据，不含渲染逻辑。
2. **纯逻辑层**：`src/core/*`，不依赖 Three.js 场景对象。`GraphManager` 只依赖类型；`IllusionDetector` 仅使用 `THREE.OrthographicCamera` 做矩阵投影，不持有场景对象；`CharacterController` 只做向量插值；`Corridor` 为纯状态机。
3. **渲染层**：`src/render/*`，负责几何、材质、相机、调试可视化，不参与寻路与错位规则计算。
4. **测试层**：`tests/corridor.ts` 直接驱动 `GraphManager`、`IllusionDetector`、`CharacterController`、`Corridor` 与 `level3.json`，不依赖浏览器。

### 3.2 运行时数据流

```text
level1.json / level2.json / level3.json
        │
        ├─> LevelBuilder.build() ──> Three.js 场景（方块 / 机关组 / 角色 / 描边 / 第 3 关布景）
        │
        └─> GraphManager.buildFromLevel()
                  │  节点、整数网格坐标、机关局部坐标、门锁
                  ├─> 自动构建物理邻接边（门锁未开时剔除首尾捷径）
                  │
                  └─> IllusionDetector.detect(graph)
                            │  模式 A：规则 + 相机方位角/俯仰角
                            │  模式 B：正交投影 NDC 共线判定
                            ▼
                     Corridor.filter()（仅第 3 关）
                            │  按落位世界坐标保留去程/回程错位边
                            ▼
                     GraphManager.setIllusionEdges()
                            │
                            ├─> DebugVisualizer.rebuild()
                            ├─> SeamGlowVisualizer.syncEdges()
                            └─> CharacterController / BFS.findPath()
                                      ├─> onStep：第 3 关点灯/回程状态推进
                                      └─> onArrive：终点判定与门锁解除
                                      ▼
                               SceneManager.start() 每帧回调
                                      │
                                      ├─> 机关吸附、双轴松手吸附
                                      ├─> 蓝桥折叠 / 金桥升起过场
                                      ├─> 接缝脉冲、角色位置同步
                                      └─> 金灯晶石旋转与光环呼吸
```

关键编排代码：`src/main.ts`（创建核心系统、关卡加载、统一刷新管线、过场动画与每帧回调）；`src/core/Corridor.ts` 为第 3 关阶段过滤与节点推进。

---

## 4. 需求验收矩阵

> “代码位置”均指当前仓库相对路径与行号。行号以当前工作区（含补充注释）为准，验收基线为提交 `13f5094`。

### 4.1 相机与视角

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-CAM-01 | 默认正交等轴测视角，方位角 45°、俯仰角 `atan(1/√2)≈35.264°` | `src/render/SceneManager.ts:14-18`、`src/render/SceneManager.ts:175-191` | 代码走查 + 启动观察 | 通过（代码） |
| FR-CAM-02 | 正交相机启用 MSAA 抗锯齿、sRGB、关闭 ShadowMap | `src/render/SceneManager.ts:62-73` | 代码走查 | 通过（代码） |
| FR-CAM-03 | 支持切换透视相机 + OrbitControls | `src/render/SceneManager.ts:90-101`、`src/render/SceneManager.ts:238-257`；`src/main.ts:688-692` | 代码走查 + TC-03 | 通过（代码） |
| FR-CAM-04 | 透视模式下左键旋转/右键平移/滚轮缩放，且不与机关拖拽冲突 | `src/render/SceneManager.ts:94-101`、`src/render/SceneManager.ts:231-235`；`src/main.ts:921`、`src/main.ts:990`、`src/main.ts:1043` | 代码走查 + TC-03/TC-04 | 通过（代码） |
| FR-CAM-05 | 水平单轴旋转保持俯仰角不变，方位角可环绕 0-360° | `src/render/SceneManager.ts:140-148`、`src/render/SceneManager.ts:175-191`；`src/main.ts:958-977` | 代码走查 + TC-11 | 通过（代码） |
| FR-CAM-06 | 水平旋转支持磁吸：拖拽 2.2°、肩部 4.0°、松手 5.5°、吸附速度 28°/s | `src/main.ts:39-45`、`src/main.ts:51-103`、`src/main.ts:758-764`、`src/main.ts:1140-1152` | 代码走查 + TC-11/TC-12 | 通过（代码） |
| FR-CAM-07 | 方位角/俯仰角滑块与画布拖动共享同一磁吸逻辑 | `src/main.ts:715-723`、`src/main.ts:766-781` | 代码走查 + TC-11/TC-24 | 通过（代码） |
| FR-CAM-08 | 视口尺寸/DPR 变化时同步正交视锥、透视纵横比与渲染尺寸 | `src/render/SceneManager.ts:194-206`、`src/render/SceneManager.ts:284-298` | 代码走查 + TC-18 | 通过（代码） |
| FR-CAM-09 | 每帧 delta 时间上限 0.1s，避免切后台后大跳 | `src/render/SceneManager.ts:266-281` | 代码走查 | 通过（代码） |
| FR-CAM-10 | 正交俯仰角可在 10°~80° 调整，支持纵向拖拽与滑块输入 | `src/render/SceneManager.ts:155-168`；`src/main.ts:958-977`、`src/main.ts:766-781`；`index.html:65-69` | 代码走查 + TC-22/TC-24 | 通过（代码） |
| FR-CAM-11 | 第 3 关点灯后磁吸目标切换为回程方位角与回程俯仰角 | `src/main.ts:292-297`、`src/main.ts:752-755`；`src/core/Corridor.ts:17-20` | 代码走查 + TC-23 | 通过（代码） |

### 4.2 图、坐标与寻路

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-GRAPH-01 | 静态方块坐标必须为整数，非法坐标直接抛错 | `src/types/level.ts:1-9`；`src/render/LevelBuilder.ts:48-58`、`src/render/LevelBuilder.ts:133-136`、`src/render/LevelBuilder.ts:228`、`src/render/LevelBuilder.ts:330` | 代码走查 + TC-19 | 通过（代码） |
| FR-GRAPH-02 | 机关局部坐标按 90° 倍数做整数旋转，避免浮点漂移 | `src/core/GraphManager.ts:34-75` | 代码走查 | 通过（代码） |
| FR-GRAPH-03 | 机关世界坐标 = pivot + 旋转后的局部坐标 | `src/core/GraphManager.ts:204-215` | 代码走查 | 通过（代码） |
| FR-GRAPH-04 | 自动构建物理邻接边：3D 距离为 1 且同层（高度差 < 1e-4） | `src/core/GraphManager.ts:271-313` | 代码走查 + TC-09 | 通过（代码） |
| FR-GRAPH-05 | 机关未吸附时，其节点不参与坐标索引、物理边与寻路 | `src/core/GraphManager.ts:221-250`、`src/core/GraphManager.ts:277-282`、`src/core/GraphManager.ts:413-471` | 代码走查 + TC-04/TC-05 | 通过（代码） |
| FR-GRAPH-06 | 标准 BFS 最短路径，支持是否允许错位边 | `src/core/GraphManager.ts:413-499` | 代码走查 + TC-08/TC-09 | 通过（代码） |
| FR-GRAPH-07 | 错位边写入前校验节点存在、非自环、已吸附、非物理重复边 | `src/core/GraphManager.ts:324-342` | 代码走查 | 通过（代码） |
| FR-GRAPH-08 | 图提供节点、坐标查节点、物理边对、错位边对等查询接口 | `src/core/GraphManager.ts:355-408` | 代码走查 | 通过（代码） |
| FR-GRAPH-09 | 第 3 关门锁禁用起点与终点间的一步物理捷径，完成回程后 `openGate` 解除 | `src/core/GraphManager.ts:94-101`、`src/core/GraphManager.ts:113-115`、`src/core/GraphManager.ts:290-291`；`src/main.ts:620-626`；`tests/corridor.ts:63-64`、`tests/corridor.ts:86-90` | 代码走查 + TC-23/TC-25 | 通过（代码） |

### 4.3 视觉错位判定

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-ILL-01 | 模式 A：机关吸附到目标 90° 倍数且相机方位角匹配时触发规则 | `src/core/IllusionDetector.ts:143-190` | 代码走查 + TC-08 | 通过（代码） |
| FR-ILL-02 | 模式 A 默认要求 45° 相机方位，规则可覆盖；容差 1.5° | `src/core/IllusionDetector.ts:25-27`、`src/core/IllusionDetector.ts:155-163` | 代码走查 + TC-08 | 通过（代码） |
| FR-ILL-03 | 模式 B：正交相机投影到 NDC 并做纵横比各向同性校正 | `src/core/IllusionDetector.ts:225-239`、`src/core/IllusionDetector.ts:374-384` | 代码走查 + TC-10/TC-11 | 通过（代码） |
| FR-ILL-04 | 模式 B 仅对已吸附节点两两检测，跳过物理边与距离 < 0.5 的组合 | `src/core/IllusionDetector.ts:229-288` | 代码走查 | 通过（代码） |
| FR-ILL-05 | 模式 B 校验共线边缘双端点同时重合（含顺序交换） | `src/core/IllusionDetector.ts:345-356` | 代码走查 + TC-10 | 通过（代码） |
| FR-ILL-06 | 模式 B 校验两方块顶面位于接缝异侧，禁止重叠方块互连 | `src/core/IllusionDetector.ts:358-365` | 代码走查 | 通过（代码） |
| FR-ILL-07 | 模式 B 校验深度遮挡一致性，前景侧面不得遮挡远景顶面 | `src/core/IllusionDetector.ts:337-343` | 代码走查 | 通过（代码） |
| FR-ILL-08 | 判定容差 `DEFAULT_NDC_EPSILON = 0.011`（约 ±1.2°） | `src/core/IllusionDetector.ts:23` | 代码走查 | 通过（代码） |
| FR-ILL-09 | 支持运行时切换模式 A/B，并立即刷新图与发光反馈；第 3 关锁定投影模式 | `src/main.ts:698-705`、`src/main.ts:538-543` | 代码走查 + TC-15 | 通过（代码） |
| FR-ILL-10 | 模式 A 规则可指定 `cameraElevationDeg`，缺省按 35.264° 校验，容差 1.5° | `src/core/IllusionDetector.ts:147-160`；`src/types/level.ts:76-79` | 代码走查 + TC-25 | 通过（代码） |

### 4.4 角色与移动

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-CHAR-01 | 角色移动完全基于图节点与线性插值，不使用物理引擎 | `src/core/CharacterController.ts:48-84`、`src/core/CharacterController.ts:273-290` | 代码走查 | 通过（代码） |
| FR-CHAR-02 | 默认移动速度 3.2 网格单位/秒，按 delta 时间推进 | `src/core/CharacterController.ts:11-15`、`src/core/CharacterController.ts:157-179` | 代码走查 + TC-09 | 通过（代码） |
| FR-CHAR-03 | 物理边：从当前节点中心线性走向目标节点中心，并更新朝向 | `src/core/CharacterController.ts:187-218`、`src/core/CharacterController.ts:278-281` | 代码走查 + TC-09 | 通过（代码） |
| FR-CHAR-04 | 错位边：先走向当前方块边缘，中点瞬移到目标方块边缘，再走向目标中心 | `src/core/CharacterController.ts:204-218`、`src/core/CharacterController.ts:224-245`、`src/core/CharacterController.ts:283-290` | 代码走查 + TC-09 | 通过（代码） |
| FR-CHAR-05 | 接缝边缘由当前正交视线方向计算，取投影后最接近的四个基本方向 | `src/core/illusionMath.ts:9-14`、`src/core/illusionMath.ts:36-74`、`src/core/illusionMath.ts:84-133` | 代码走查 | 通过（代码） |
| FR-CHAR-06 | 移动中重新点击时，以“正在前往的节点”作为新路径起点，避免斜穿 | `src/core/CharacterController.ts:121-127`；`src/main.ts:852-854` | 代码走查 | 通过（代码） |
| FR-CHAR-07 | 路径走完才触发 `onArrive`，用于终点判定 | `src/core/CharacterController.ts:251-265`；`src/main.ts:617-632` | 代码走查 + TC-17 | 通过（代码） |
| FR-CHAR-08 | 透视模式下禁止使用错位边寻路，并给出提示 | `src/main.ts:852-866` | 代码走查 + TC-03 | 通过（代码） |
| FR-CHAR-09 | 每到达一个节点触发 `onStep(from, node)`，第 3 关用于点灯与回程状态推进 | `src/core/CharacterController.ts:74-75`、`src/core/CharacterController.ts:251-264`；`src/main.ts:599-615`；`src/core/Corridor.ts:64-74` | 代码走查 + TC-22/TC-25 | 通过（代码） |

### 4.5 机关交互

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-MECH-01 | 鼠标拖拽蓝色机关旋转，超过 6px 阈值才激活 | `src/main.ts:31`、`src/main.ts:951-1008` | 代码走查 + TC-04 | 通过（代码） |
| FR-MECH-02 | 拖拽松手后吸附到最近 90° 倍数，并以 10 rad/s 动画收敛 | `src/main.ts:37`、`src/main.ts:1062-1068`、`src/main.ts:1116-1138` | 代码走查 + TC-04 | 通过（代码） |
| FR-MECH-03 | 点击轮轴把手旋转 90° | `src/main.ts:1070-1073`；`src/render/LevelBuilder.ts:278-312` | 代码走查 + TC-05 | 通过（代码） |
| FR-MECH-04 | 右上角按钮“旋转机关 (+90°)”旋转 90° | `src/main.ts:418-437`、`src/main.ts:458-477`；`index.html:23` | 代码走查 + TC-06 | 通过（代码） |
| FR-MECH-05 | 角色移动中或站在该机关上时禁止旋转，并提示 | `src/main.ts:402-410`、`src/main.ts:422-427`、`src/main.ts:984-992` | 代码走查 + TC-07 | 通过（代码） |
| FR-MECH-06 | 机关旋转开始即清除当前错位边与目标环，避免残留 | `src/main.ts:432-436`、`src/main.ts:993-997` | 代码走查 | 通过（代码） |
| FR-MECH-07 | 机关吸附完成后同步逻辑节点坐标并重算图与错位边 | `src/main.ts:1124-1132`；`src/core/GraphManager.ts:221-250` | 代码走查 + TC-04 | 通过（代码） |
| FR-MECH-08 | 关卡可配置 `hideHandle` 隐藏轮轴把手（第 3 关蓝桥/金桥） | `src/types/level.ts:58-59`；`src/render/LevelBuilder.ts:260-265`；`src/levels/level3.json:62`、`src/levels/level3.json:67` | 代码走查 + TC-22 | 通过（代码） |
| FR-MECH-09 | 第 3 关仅当前阶段可操作桥可旋转，过场/非当前桥按钮禁用且拖拽被拦截 | `src/main.ts:402-403`、`src/main.ts:457-477`、`src/main.ts:906-910`；`src/core/Corridor.ts:15-16` | 代码走查 + TC-22 | 通过（代码） |

### 4.6 渲染与视觉反馈

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-RENDER-01 | 禁止 ShadowMap，使用自定义 GLSL 按世界法线着色 | `src/render/SceneManager.ts:71`；`src/render/Shaders.ts:84-141` | 代码走查 | 通过（代码） |
| FR-RENDER-02 | 方块侧面沿局部高度渐变、顶面沿屏幕垂直渐变，接缝色彩一致 | `src/render/Shaders.ts:128-136` | 代码走查 + TC-08 | 通过（代码） |
| FR-RENDER-03 | 方块使用 `EdgesGeometry` 描边，静态与机关使用不同边色 | `src/render/LevelBuilder.ts:43-45`、`src/render/LevelBuilder.ts:121-122`、`src/render/LevelBuilder.ts:145-155`、`src/render/LevelBuilder.ts:357-358` | 代码走查 | 通过（代码） |
| FR-RENDER-04 | 角色使用半兰伯特分层 + Fresnel 边缘光着色器 | `src/render/Shaders.ts:172-230`；`src/render/LevelBuilder.ts:366-387` | 代码走查 + 启动观察 | 通过（代码） |
| FR-RENDER-05 | 错位连通瞬间接缝发光脉冲，之后指数衰减并保留微光 | `src/render/SeamGlowVisualizer.ts:37-116`；`src/render/Shaders.ts:233-291` | 代码走查 + TC-08 | 通过（代码） |
| FR-RENDER-06 | 发光面片放置在更靠近相机的一侧边缘，避免被前景遮挡 | `src/render/SeamGlowVisualizer.ts:74-99` | 代码走查 | 通过（代码） |
| FR-RENDER-07 | 调试视图：节点球 + 绿色物理边 + 红色错位边，默认隐藏 | `src/render/DebugVisualizer.ts:17-22`、`src/render/DebugVisualizer.ts:45-53`、`src/render/DebugVisualizer.ts:75-112` | 代码走查 + TC-14 | 通过（代码） |
| FR-RENDER-08 | 渲染器按 DPR 上限 2 设置像素比，视口分辨率同步 | `src/render/SceneManager.ts:68-74`、`src/render/SceneManager.ts:294-297` | 代码走查 + TC-18 | 通过（代码） |
| FR-RENDER-09 | 第 3 关专属布景：起点门框、金灯晶石与灯座光环；点灯后变色，通关后隐藏门框 | `src/render/LevelBuilder.ts:32-40`、`src/render/LevelBuilder.ts:83-118`、`src/render/LevelBuilder.ts:188-190`；`src/main.ts:599-611`、`src/main.ts:620-626` | 代码走查 + TC-22/TC-23 | 通过（代码） |
| FR-RENDER-10 | 第 3 关金灯晶石持续旋转、光环呼吸缩放，金桥初始沉于 pivot 下方 3 格 | `src/main.ts:647-652`、`src/main.ts:1167-1172` | 代码走查 + TC-22 | 通过（代码） |

### 4.7 关卡、HUD 与交互

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-UI-01 | 启动默认加载第 1 关 | `src/main.ts:106`、`src/main.ts:1102-1106` | 代码走查 + TC-01 | 通过（代码） |
| FR-UI-02 | 关卡切换按钮由数据动态生成，高亮当前关（共 3 关） | `src/main.ts:439-455`；`index.html:13-19` | 代码走查 + TC-16 | 通过（代码） |
| FR-UI-03 | 机关旋转按钮按关卡机关动态生成，第 3 关非当前桥禁用 | `src/main.ts:457-477`；`index.html:23` | 代码走查 + TC-16/TC-22 | 通过（代码） |
| FR-UI-04 | 重置关卡按钮与 `R` 键重新加载当前关 | `src/main.ts:674-676`、`src/main.ts:792-809`；`index.html:26-28` | 代码走查 + TC-16 | 通过（代码） |
| FR-UI-05 | `D` 键与按钮切换调试视图 | `src/main.ts:694-696`、`src/main.ts:792-809`；`index.html:32-35` | 代码走查 + TC-14 | 通过（代码） |
| FR-UI-06 | 判定模式按钮在 A/B 间切换；第 3 关锁定投影模式 | `src/main.ts:538-543`、`src/main.ts:698-705`；`index.html:29-31` | 代码走查 + TC-15 | 通过（代码） |
| FR-UI-07 | 相机切换按钮同步文案与状态点 | `src/main.ts:268-277`、`src/main.ts:688-692`；`index.html:36-40` | 代码走查 + TC-03 | 通过（代码） |
| FR-UI-08 | 实验水平旋转开关、方位角滑块、复位 45° 按钮；第 3 关同一按钮切换旋转轴 | `src/main.ts:728-790`；`index.html:43-62` | 代码走查 + TC-11/TC-13/TC-24 | 通过（代码） |
| FR-UI-09 | 状态胶囊显示机关角度/旋转中/错位连通数/第 3 关阶段/通关状态 | `src/main.ts:329-380`；`src/style.css:103-130` | 代码走查 + TC-08/TC-17/TC-22 | 通过（代码） |
| FR-UI-10 | 通关浮窗显示完成文案，支持重玩与下一关；末关隐藏下一关 | `src/main.ts:514-525`、`src/main.ts:678-686`；`index.html:73-79`；`src/style.css:261-287` | 代码走查 + TC-17 | 通过（代码） |
| FR-UI-11 | 点击可行走方块/终点圆环沿最短路径移动；点击金灯晶石同样走向灯座 | `src/main.ts:838-889`、`src/main.ts:1093-1096`；`src/render/LevelBuilder.ts:106-110` | 代码走查 + TC-09/TC-22 | 通过（代码） |
| FR-UI-12 | 点击终点前显示目标环 | `src/main.ts:109-121`、`src/main.ts:873-880`、`src/main.ts:617-619` | 代码走查 + TC-09 | 通过（代码） |
| FR-UI-13 | 第 3 关俯仰角面板默认隐藏，仅正交模式显示；滑块与 HUD 数值/已磁吸标记同步 | `src/main.ts:304-327`；`index.html:65-69`；`src/style.css:289-313` | 代码走查 + TC-24 | 通过（代码） |
| FR-UI-14 | 第 3 关画布聚焦时 `Tab` 切轴、`Space` 复位视角、`Esc` 退出焦点 | `src/main.ts:792-803`、`src/main.ts:815-816` | 代码走查 + TC-24 | 通过（代码） |
| FR-UI-15 | 第 3 关相机提示与状态文案随点灯/过场/回程阶段动态变化 | `src/main.ts:236-265`、`src/main.ts:329-380`；`src/core/Corridor.ts:76-82` | 代码走查 + TC-22/TC-23 | 通过（代码） |

### 4.8 工程与质量

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-ENG-01 | TypeScript 严格模式，禁止未使用变量/参数 | `tsconfig.json:13-16` | `npm run build` | 通过（构建） |
| FR-ENG-02 | JSON 关卡可被 TypeScript 直接导入 | `tsconfig.json:18`；`src/main.ts:17-19` | `npm run build` | 通过（构建） |
| FR-ENG-03 | 生产构建可用 | `package.json:6-10` | `npm run build` | 通过（构建） |
| FR-ENG-04 | 关卡切换释放旧几何与材质 | `src/render/LevelBuilder.ts:389-416`；`src/main.ts:552-557` | 代码走查 | 通过（代码） |
| FR-ENG-05 | 调试视图重建时释放动态几何 | `src/render/DebugVisualizer.ts:146-152` | 代码走查 | 通过（代码） |
| FR-ENG-06 | 渲染循环支持停止与资源释放 | `src/render/SceneManager.ts:301-310` | 代码走查 | 通过（代码） |
| FR-ENG-07 | 无外部网络资源、无密钥、无物理引擎依赖 | `package.json:11-18`；`src/core/CharacterController.ts:48-84` | 代码走查 | 通过（代码） |
| FR-ENG-08 | 第 3 关具备独立回归测试，覆盖双轴对齐、桥向、过场、门锁与寻路 | `tests/corridor.ts:13-91` | 自动测试 + TC-25 | 通过（测试） |

### 4.9 第 3 关“错位回廊”

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-COR-01 | 纯逻辑状态机维护 `lit/elapsed/shifting/activeBridge/returned/open/outbound/inbound` | `src/core/Corridor.ts:8-44` | 代码走查 + TC-25 | 通过（代码） |
| FR-COR-02 | 过场总时长 1.5s：蓝桥 0~0.85s 折叠，金桥延迟 0.35s 后在 1.15s 内升起，使用 smoothstep 缓动 | `src/core/Corridor.ts:22-33`；`src/main.ts:482-511` | 代码走查 + TC-22/TC-25 | 通过（代码） |
| FR-COR-03 | 按去程/回程世界坐标对过滤投影错位边；过场期间返回空数组并更新 `outbound/inbound` | `src/core/Corridor.ts:46-62`；`src/main.ts:386-396` | 代码走查 + TC-25 | 通过（代码） |
| FR-COR-04 | 到达金灯坐标点亮；点灯后从回程入边节点走到出边节点标记 `returned` | `src/core/Corridor.ts:64-74`；`src/main.ts:599-615` | 代码走查 + TC-22/TC-23 | 通过（代码） |
| FR-COR-05 | 第 3 关流程：点灯前仅蓝桥可操作；点灯后蓝桥折叠、金桥升起并成为可操作桥 | `src/levels/level3.json:18-76`；`src/main.ts:457-511`、`src/main.ts:647-652` | 代码走查 + TC-22 | 通过（代码） |
| FR-COR-06 | 到达终点前必须完成回程接缝；首次到达时隐藏门框、解除门锁并刷新错位边 | `src/main.ts:617-631`；`src/core/GraphManager.ts:97-101` | 代码走查 + TC-23/TC-25 | 通过（代码） |
| FR-COR-07 | 第 3 关 HUD 状态与相机提示按阶段提示操作（去程/点灯/过场/回程/通关） | `src/core/Corridor.ts:76-82`；`src/main.ts:236-265`、`src/main.ts:329-380` | 代码走查 + TC-22/TC-23 | 通过（代码） |
| FR-COR-08 | 第 3 关接缝角度由 `seamAngles` 统一计算，测试覆盖 90°/270° 蓝桥与 90°/270° 金桥四种组合 | `src/core/illusionMath.ts:135-150`；`tests/corridor.ts:13-20`、`tests/corridor.ts:22-91` | 自动测试 + TC-25 | 通过（测试） |

### 4.9 第三关 · 错位回廊与双轴视角

| 编号 | 需求 | 代码位置 | 验收方式 | 结论 |
| --- | --- | --- | --- | --- |
| FR-L3-01 | 支持正交相机俯仰角调节，范围限制在 `10°~80°` | `src/render/SceneManager.ts:154-161`、`168-184` | 代码走查 + TC-23 | 通过（代码） |
| FR-L3-02 | 方位角与俯仰角共享三段式磁吸阻尼与松手 `5.5°` 归位逻辑 | `src/main.ts:737-764`、`941-953`、`1116-1141` | 代码走查 + TC-23/TC-25 | 通过（代码） |
| FR-L3-03 | 画布聚焦时支持 `Tab` 切轴、`Space` 复位视角、`Esc` 退出焦点 | `src/main.ts:776-785`、`797-798`；`src/style.css:289` | 代码走查 + TC-27 | 通过（代码） |
| FR-L3-04 | `seamAngles()` 按接缝两点反算候选方位角与俯仰角 | `src/core/illusionMath.ts:136-146`；`tests/corridor.ts:11-16` | 自动化测试 | 通过（测试） |
| FR-L3-05 | 模式 A 支持可选 `cameraElevationDeg` 校验（容差 `1.5°`） | `src/types/level.ts:77`；`src/core/IllusionDetector.ts:147-158` | 代码走查 | 通过（代码） |
| FR-L3-06 | `Corridor` 两阶段状态机：点灯前仅蓝桥激活，点灯后 `1.5s` 过场收蓝升金 | `src/core/Corridor.ts:5-22`、`main.ts:475-503`、`636-640` | 自动化测试 + TC-24 | 通过（测试） |
| FR-L3-07 | 按落位世界坐标筛选去程/回程接缝，兼容 `90°`/`270°` 两种桥向 | `src/core/Corridor.ts:30-42` | 自动化测试 + TC-23/TC-25 | 通过（测试） |
| FR-L3-08 | 门锁独立于投影，重建物理边持续剔除首尾捷径，`openGate()` 后恢复 | `src/core/GraphManager.ts:94-99`、`111-112`、`286-287` | 自动化测试 + TC-22/TC-26 | 通过（测试） |
| FR-L3-09 | `CharacterController.onStep` 触发点灯与回程接缝解锁；点击灯后路径会在灯座截停 | `src/core/CharacterController.ts:74`、`255`；`src/main.ts:590-605`、`862-867` | 自动化测试 + TC-24 | 通过（测试） |
| FR-L3-10 | 第 3 关锁定模式 B（禁用判定切换按钮），机关支持 `hideHandle` 隐藏把手 | `src/main.ts:533-534`、`686`；`src/types/level.ts:58`；`src/render/LevelBuilder.ts:249` | 代码走查 + TC-28 | 通过（代码） |
| FR-L3-11 | 第 3 关生成门、八面体金灯与光环，金灯参与射线拾取并映射到灯座节点 | `src/render/LevelBuilder.ts:83-108`、`178`；`src/main.ts:643` | 代码走查 + TC-22/TC-24 | 通过（代码） |
| FR-L3-12 | 点灯后晶石变色并嵌入地面防穿插；透视模式下禁止操作第 3 关切轴与双轴面板 | `src/main.ts:303-306`、`596-602`、`1142-1146` | 代码走查 + TC-24/TC-28 | 通过（代码） |

---

## 5. 分文件代码验收明细

### 5.1 `src/main.ts`（应用编排）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 交互阈值与磁吸常量集中定义 | `31-45` | 拖拽 6px、机关 0.011 rad/px、视角 0.28°/px、吸附 10 rad/s、磁吸三段阈值、标准等轴测俯仰目标 |
| 机关旋转辅助几何函数 | `getAxisVector` / `projectPerpToAxis` / `signedAngleAroundAxis` | 桥身拖拽使用 3D 旋转平面有符号极角跟随指针，避免抓取远端时反转 |
| 最短角差与最近磁吸目标 | `51-79` | 处理 0/360 环绕 |
| 磁吸阻尼函数 | `88-103` | `<=2.2°` 直接吸附；`2.2°~4.0°` 线性过渡；其余保持原值 |
| 关卡注册 | `106` | `level1.json`、`level2.json`、`level3.json` |
| 目标环 | `109-121` | 半透明环，默认隐藏，`renderOrder=5` |
| 拖拽状态类型 | `DragState` | `mechanism`（含 `plane`/`linear` 拖拽模式与平面参数）与 `ortho-azimuth`（记录 `rawAzimuthDeg`/`rawElevationDeg`） |
| DOM 元素强校验 | `151-157` | 缺少 HUD 元素直接抛错，避免静默失败 |
| 核心系统创建 | `bootstrap` | SceneManager、LevelBuilder、GraphManager、IllusionDetector、Debug/Seam 可视化、目标环 |
| 第 3 关运行时状态 | `bootstrap` | `corridor`、`orbitAxis`（`'both' \| 'horizontal' \| 'vertical'`）、`pitchSnap`、`azimuthSnapTargetDeg` |
| 相机提示同步 | `updateCameraHint` | 正交/透视/双轴正交实验/第 3 关阶段提示（含“纵向向下拖抬高视角”） |
| 相机/调试/判定 HUD 同步 | `sync*Hud` | 相机按钮、调试按钮、模式 A/B 文案 |
| 磁吸目标来源 | `getMagneticTargets` / `targets` | 第 3 关点灯后切换回程角；未配置俯仰目标的关卡默认回吸 `35.264°` |
| 实验旋转 HUD 同步 | `syncExpOrbitHud` | 开关文案、双轴滑块面板显隐、已磁吸标记与 `Tab` 轴锁文案 |
| 状态胶囊 | `updateStatusBanner` | 旋转中、第 3 关阶段、已连通数量、未连通、通关 |
| 图与错位刷新 | `refreshGraphAndIllusions` | 检测 -> 第 3 关过滤 -> 写入图 -> 调试图 -> 接缝发光 -> 状态栏 |
| 机关旋转阻塞 | `isMechanismBlocked` | 过场、非当前桥、角色移动中或站在该机关上时禁止 |
| 按钮旋转 90° | `rotateMechanismByStep` | 取最近吸附角 +90°，清除旧错位边 |
| 关卡标签与机关按钮重建 | `rebuild*` | 三关标签高亮；第 3 关禁用非当前桥并显示阶段文案 |
| 点灯过场 | `startShift` / `updateShift` | 记录蓝桥起始角；每帧推进折叠/升起并提交逻辑状态 |
| 通关浮窗 | `showGoalBanner` | 写入文案；末关隐藏“下一关”按钮 |
| 关卡加载 | `loadLevel` | 清理旧关卡、相机取景、模式切换、构建场景与图、创建角色、绑定 `onStep/onArrive`、第 3 关初始化、可拾取网格、HUD |
| 忙碌判定与角度应用 | `busy` / `applyAngles` | 过场/移动/拖拽/视角吸附期间禁交互；合并双轴更新避免单帧重复刷新判定 |
| 实验旋转开关 | `toggleExpOrbitBtn` | 普通关卡开关双轴实验；第 3 关循环切换 `双轴 / 横向 / 纵向` |
| 双轴滑块与复位 | `azimuthSlider` / `pitchSlider` / `resetAzimuthBtn` | 共享磁吸与 `5.5°` 松手吸附；复位回到 `45° / 35.264°` 与双轴模式 |
| 键盘快捷键 | `keydown` | `D` 调试、`R` 重置；第 3 关画布聚焦时 `Tab/Space/Esc` |
| 射线拾取 | `setRayFromClient` / `pickHit` / `pickMesh` | 客户端坐标转 NDC，返回世界命中点与网格 |
| 点击行走 | `tryWalkToMesh` | 校验可行走、已吸附、门锁、BFS 路径；第 3 关未点灯路径在灯座截断；透视模式提示错位不可达 |
| 指针交互 | `pointerdown` / `pointermove` / `finishPointerInteraction` | 机关平面跟随（把手/轴心回退水平拖拽）；正交双轴同步拖拽（向下拖抬高视角、向左拖增大方位角、俯仰限制 `10°~80°`） |
| 主循环 | `sceneManager.start` | 机关吸附、方位角吸附、俯仰角吸附、金灯/光环动画、过场、接缝脉冲、角色更新 |

验收结论：应用编排完整，交互状态机清晰，所有 HUD 元素均在 `index.html` 中存在对应 id（见 5.10）；第 3 关阶段切换、过场与门锁流程闭环。

### 5.2 `src/core/GraphManager.ts`（图与寻路）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 坐标键 | `26-28` | `x,y,z` 字符串键 |
| 90° 归一化 | `34-42` | `normalizeQuarterTurns`、`normalizeAngleDeg` |
| 整数旋转 | `47-75` | 按 Y/X/Z 右手定则逐 90° 旋转，全程整数 |
| 门锁字段与解除 | `94-101` | `gate` 保存起点/终点节点对；`openGate` 清空并重建物理边 |
| 关卡建图 | `109-140` | 带 `corridor` 配置时初始化门锁 -> 清空 -> 静态节点 -> 机关节点 -> 重算边 |
| 静态节点注册 | `146-165` | 跳过 `walkable=false` 与 `decorative` |
| 机关节点注册 | `171-201` | 保存 `mechanismId` 与 `localCoord` |
| 机关世界坐标 | `204-215` | pivot + 旋转局部坐标 |
| 机关状态更新 | `221-250` | 仅在 `settled` 时提交角度并刷新节点坐标 |
| 机关状态查询 | `253-265` | 角度、机关吸附、节点吸附 |
| 物理边重建 | `271-297` | 仅使用已吸附节点，O(n²) 两两判定；门锁生效时跳过起点/终点边 |
| 物理邻接条件 | `303-313` | 3D 距离 1 且高度差 < 1e-4（同层） |
| 物理边查询 | `316-318` | `hasPhysicalEdge` 作为错位边去重依据 |
| 错位边写入 | `324-342` | 校验节点、自环、吸附状态、非物理重复 |
| 无向边写入 | `345-352` | 双方邻接表同时写入 |
| 查询接口 | `355-409` | 节点、坐标、全部/已吸附节点、物理/错位边对 |
| BFS | `413-475` | 队列 + visited + parent；物理边优先加入，错位边可选 |
| 路径重建 | `477-499` | 反向回溯后反转，起点 `edgeType=null` |

验收结论：图逻辑纯函数化程度高，整数坐标约束严格，BFS 为标准最短路径实现；门锁通过统一物理边重建路径生效并在 `openGate` 后恢复。

### 5.2.1 `src/core/Corridor.ts`（第 3 关回廊状态机）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 阶段与激活桥 | `6-12` | `lit=false` 激活 `bridge`（蓝桥），`lit=true` 激活 `return`（金桥）；`shifting` 区间 `0 ≤ elapsed < 1.5s` |
| 过场缓动曲线 | `14-21` | `advance(dt)` 使用 smoothstep；`fold` 在 `0~0.85s` 收起蓝桥，`lift` 在 `0.35~1.5s` 升起金桥 |
| 世界坐标接缝过滤 | `30-42` | 过场期间返回空数组；其余时间仅放行当前阶段 `outbound`/`inbound` 对应坐标对 |
| 单步推进与状态解锁 | `44-49` | 踏上 `lamp` 置 `lit=true`；点灯后从金桥出口踏入低层入口置 `returned=true` |
| 阶段文案 | `51-56` | 返回过场中/去程/回程/已跨过回程接缝状态提示 |

### 5.3 `src/core/IllusionDetector.ts`（错位判定）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 容差与标准常量 | `23-27` | NDC 0.011、标准 45°、规则容差 1.5° |
| 四条基本边 | `39-60` | 顶面 ±X/±Z 四条边的局部端点与方向 |
| 模式分发 | `133-138` | `projection` 走投影，否则规则 |
| 规则判定 | `143-190` | 相机方位、相机俯仰（可覆盖，默认 35.264°）、机关吸附、角度归一化相等、节点吸附 |
| 相机方位计算 | `196-202` | 由相机世界朝向反算 `atan2` 方位角 |
| 投影判定入口 | `211-307` | 更新矩阵、视线、视锥纵横比、节点投影、两两检测 |
| 排除物理边/近距 | `276-288` | 物理相邻不重复；3D 距离 < 0.5 跳过 |
| 共享边三项约束 | `317-372` | 深度遮挡、双端点重合、异侧校验缺一不可 |
| 深度遮挡 | `337-343` | 边缘方向与视线点积 × 深度差 > 1e-4 |
| 双端点重合 | `345-356` | 直接匹配或交换匹配，均需小于容差 |
| 异侧校验 | `358-365` | 两中心相对接缝中点的点积 < 0 |
| 各向同性投影 | `374-384` | NDC x 乘纵横比，消除非等比视口畸变 |
| 屏幕距离 | `387-389` | 欧氏距离 |

验收结论：模式 B 同时满足“共线双端点、异侧、深度遮挡”三项约束，能有效避免斜角单点误连；模式 A 已补充俯仰角约束以支持双轴关卡。

### 5.4 `src/core/CharacterController.ts`（角色控制）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 速度与常量 | `11-15` | 3.2 单位/秒、最小段长、`1/√3` 默认视线 |
| 节点回调 | `74-77` | `onStep` 每到达一段触发；`onArrive` 整条路径结束时触发 |
| 视线方向 | `86-92` | 外部注入正交相机方向并归一化 |
| 重置状态 | `95-104` | 重置节点、位置、路径队列与转场状态 |
| 导航起点 | `121-127` | 移动中以目标节点为起点 |
| 移动状态 | `130-132` | 当前段或队列非空即移动中 |
| 路径设置 | `139-151` | 丢弃起点，空闲时立即开始 |
| 帧更新 | `157-179` | 按剩余距离循环消耗，支持一帧跨多段 |
| 段开始 | `187-218` | 物理段计算长度与朝向；错位段固定长度 1 |
| 错位转场 | `224-245` | 调用 `computeIllusionSeam` 得到入/出边缘与朝向 |
| 到达结算 | `251-265` | 更新当前节点、触发 `onStep`，队尾触发 `onArrive` |
| 位置求值 | `273-290` | 前 50% 走向入边，后 50% 从出边走向中心 |

验收结论：完全无物理引擎，错位跨越采用“边缘-中点瞬移-边缘”方案，符合纪念碑谷式错觉表现；`onStep` 为第 3 关提供节点级事件钩子。

### 5.5 `src/core/Corridor.ts`（第 3 关状态机）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 状态字段 | `8-20` | `lit/elapsed/shifting/activeBridge/returnAzimuth/returnElevation` |
| 过场缓动 | `22-33` | 总时长 1.5s；蓝桥 0.85s，金桥延迟 0.35s 后在 1.15s 内升起；smoothstep |
| 阶段与回程标记 | `35-44` | `returned/open/outbound/inbound` |
| 错位边过滤 | `46-62` | 过场期间返回空；按 `outbound/inbound` 世界坐标对匹配；更新连通标记 |
| 节点推进 | `64-74` | 到达金灯置 `lit`；点灯后从回程入边节点走到出边节点置 `returned` |
| 状态文案 | `76-82` | 过场、回程完成、回程接通/寻找接缝、去程接通/寻找接缝 |

验收结论：第 3 关流程从应用编排中抽离为纯状态机，可在 Node 环境直接测试。

### 5.6 `src/core/illusionMath.ts`（接缝数学）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 四方向常量 | `9-14` | ±X/±Z |
| 投影到视平面 | `36-43` | 去除视线方向分量 |
| 选择最佳基本方向 | `49-74` | 投影后余弦相似度最大 |
| 接缝计算 | `84-133` | 起终点差投影 -> 起方向 -> 反方向 -> 两侧边缘中点 |
| 接缝角度 | `135-150` | 由同一接缝对应点求候选方位角（0~360°）与俯仰角（0~90°）；竖直线退化返回 `null` |

### 5.7 `src/render/SceneManager.ts`（相机与渲染）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 等轴测常量 | `14-18` | 距离 35、方位 45°、俯仰 `atan(1/√2)` |
| 渲染器配置 | `62-74` | antialias、alpha、DPR≤2、关闭阴影、sRGB |
| 正交相机 | `77-87`、`194-206` | 视锥高度可配置，随纵横比更新 |
| 透视相机与控制器 | `90-101` | 初始位置、目标、阻尼、距离限制、默认禁用 |
| 关卡取景 | `109-129` | 同时设置正交目标/视锥与透视相机位置 |
| 重置等轴测 | `134-138` | 恢复方位 45° 与标准俯仰 |
| 水平方位 | `144-153` | 设置时环绕 0-360°；提供 getter |
| 俯仰角 | `155-168` | getter 返回度数；setter 限制 10°~80° |
| 正交位姿 | `175-191` | 由方位角与俯仰角计算球坐标相机位置并 `lookAt` |
| 相机模式与活动相机 | `209-216` | 正交/透视查询与活动相机返回 |
| 视线方向 | `222-228` | 返回“目标指向相机”的单位向量 |
| 透视控制器暂停 | `231-235` | 机关拖拽期间临时暂停 OrbitControls |
| 相机切换 | `238-257` | 透视启用控制器，正交关闭控制器 |
| 主循环 | `260-281` | `requestAnimationFrame`、delta 限制、控制器更新、回调、渲染 |
| 尺寸变化 | `284-298` | 正交视锥、透视纵横比、DPR、渲染尺寸同步 |
| 释放 | `301-310` | 取消 RAF、移除监听、释放控制器与渲染器 |

### 5.8 `src/render/LevelBuilder.ts`（场景构建）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 构建结果类型 | `25-40` | `BuiltMechanism`、`BuiltLevel`（含可选 `fixtures`） |
| 整数断言 | `48-58` | 起点、终点、方块、机关 pivot 均校验 |
| 颜色调色板 | `64-81` | 基于基色派生顶/左/右/背/底与渐变色调 |
| 第 3 关布景 | `83-118` | 起点门框、金灯晶石（可拾取）、灯座光环 |
| 关卡构建 | `128-191` | 静态方块、终点标记、机关组、角色、第 3 关布景 |
| 终点祭坛标记 | `194-214` | 环 + 圆心，抬升 0.503 防 z-fighting |
| 机关组 | `222-273` | 组位置 = pivot，组旋转 = 初始角，块使用局部坐标 |
| 隐藏把手 | `260-265` | `hideHandle` 为真时不创建轮轴把手 |
| 轮轴把手 | `278-312` | 轴 + 两根辐条，`userData.isHandle=true` |
| 方块网格 | `320-361` | 位置、调色板、`userData`（nodeId/walkable/kind/mechanismId）、描边 |
| 角色模型 | `366-387` | 胶囊 + 圆锥帽，位于起点顶面 |
| 释放关卡资源 | `393-416` | 遍历释放非共享几何与所有材质 |
| 释放共享几何 | `419-422` | 释放 `boxGeometry` 与 `edgesGeometry` |

### 5.9 `src/render/Shaders.ts`（GLSL）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 六套调色板 | `23-78` | normal/start/goal/decorative/mechanism/handle |
| 方块顶点着色器 | `84-93` | 传世界法线与局部坐标 |
| 方块片元着色器 | `101-141` | 世界法线分面、局部/屏幕渐变、色调混合、色彩空间转换 |
| 方块材质 | `148-169` | uniform 注入、polygonOffset |
| 角色着色器 | `172-230` | 半兰伯特分层 + Fresnel 边缘光 |
| 角色材质 | `216-230` | 亮色/暗色/边缘色 |
| 接缝发光着色器 | `233-291` | 横向高斯衰减、纵向正弦淡出、核心色混合、脉冲 |
| 接缝材质 | `277-291` | 透明、关闭深度写入、双面 |

### 5.10 `src/render/SeamGlowVisualizer.ts` 与 `DebugVisualizer.ts`

| 文件 | 验收点 | 代码位置 | 说明 |
| --- | --- | --- | --- |
| SeamGlowVisualizer | 边集合签名去重 | `37-51` | 相同边集合不重建 |
| SeamGlowVisualizer | 新连通触发脉冲 | `68-72` | `pulse=1`、`opacity=1` |
| SeamGlowVisualizer | 选择近相机侧接缝 | `74-99` | 根据深度选择 `entryEdge/exitEdge` |
| SeamGlowVisualizer | 时间衰减 | `106-116` | `exp(-3.2·dt)` |
| DebugVisualizer | 节点颜色 | `17-22` | normal/start/goal/decorative |
| DebugVisualizer | 重建节点与边 | `75-112` | 节点球、物理边、错位边 |
| DebugVisualizer | 动态边几何 | `118-143` | `LineSegments` + `BufferAttribute` |
| DebugVisualizer | 释放动态几何 | `146-152` | 每次重建前 dispose |

### 5.11 `index.html`、`src/style.css` 与关卡数据

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 画布容器 | `index.html:11` | `#canvas-container` |
| 左上 HUD | `index.html:13-19` | 关卡切换、标题、提示、状态胶囊 |
| 右上 HUD | `index.html:22-71` | 机关按钮组、重置、判定、调试、相机、实验旋转、方位滑块、俯仰面板、相机提示 |
| 俯仰角面板 | `index.html:65-69` | `#pitch-panel`、`#pitch-slider`（10~80）、`#pitch-value` |
| 通关浮窗 | `index.html:73-79` | 文案、重玩、下一关 |
| 入口脚本 | `index.html:81` | `/src/main.ts` |
| 全屏布局 | `src/style.css:24-35` | html/body/#app/#canvas-container 100% |
| 隐藏类 | `src/style.css:44-46` | `.is-hidden` |
| 状态色 | `src/style.css:103-130` | 连通绿色、通关黄色 |
| 实验面板 | `src/style.css:180-202` | 滑块与复位按钮布局 |
| 通关浮窗样式 | `src/style.css:261-287` | 底部居中、毛玻璃、阴影 |
| 第 3 关补充样式 | `src/style.css:289-313` | 画布触控、HUD 限宽、俯仰面板、低高度响应式、按钮禁用态 |

#### 第 1 关数据验收（`src/levels/level1.json`）

| 验收点 | 行号 | 说明 |
| --- | --- | --- |
| 起点/终点 | `9-10` | 起点 `(-2,0,0)`，终点 `(8,3,1)` |
| 低台静态路径 | `12-15` | `(-2,0,1)`、`(-2,0,0)`、`(-1,0,0)`、`(0,0,0)` |
| 高台静态路径 | `17-20` | `(7,3,3)`、`(8,3,3)`、`(8,3,2)`、`(8,3,1)` |
| 机关 | `22-35` | `bridge-1`，pivot `(2,0,0)`，绕 Y 轴，初始 0°，3 个局部块 |
| 错位规则 | `36-51` | 90°/270° 时连接 `bridge-1:0,0,1` 或 `0,0,-1` 到 `7,3,3` |
| 默认相机方位 | 规则未指定 | 模式 A 使用默认 45° 判定 |

#### 第 2 关数据验收（`src/levels/level2.json`）

| 验收点 | 行号 | 说明 |
| --- | --- | --- |
| 开启水平单轴旋转 | `7` | `enableHorizontalOrbit: true`，加载时自动进入模式 B |
| 磁吸目标 | `8` | `[45, 81.87]` |
| 起点/终点 | `11-12` | 起点 `(-3,0,2)`，终点 `(17,7,4)` |
| 低台/中台/高台 | `14-24` | 低台 y=0，中台 y=2，高台 y=7 |
| 低台机关 | `27-38` | `bridge-low`，pivot `(1,0,2)` |
| 高台机关 | `39-50` | `bridge-high`，pivot `(7,2,2)` |
| 第一段规则 | `52-66` | 90°/270° 连接低桥到 `5,2,4`，默认 45° |
| 第二段规则 | `67-82` | 90°/270° 连接高桥到 `16,7,3`，要求相机方位 `81.87°` |

#### 第 3 关数据验收（`src/levels/level3.json`）

| 验收点 | 行号 | 说明 |
| --- | --- | --- |
| 关卡元信息 | `2-6` | id `level3-corridor`、名称、描述、提示与通关文案 |
| 双轴旋转与磁吸 | `7-13` | `enableHorizontalOrbit: true`；磁吸方位 `63.4349488°`、俯仰 `41.8103149°` |
| 相机取景 | `14-15` | `cameraTarget (3,2.25,3.5)`、`orthoFrustumHeight 13` |
| 起点/终点 | `16-17` | 起点 `(-1,0,0)`，终点 `(-1,0,1)`，两点物理相邻 |
| 回廊配置 | `18-30` | 金灯 `(7,2,3)`；去程接缝两端 `(2,0,0)`/`(5,2,1)`；回程 `(4,2,7)`/`(2,0,4)`；回程方位 `18.4349488°`、俯仰 `32.3115332°` |
| 静态方块 | `31-49` | 起点/终点、低层回廊、高台与灯座平台 |
| 蓝桥机关 | `51-63` | `bridge`，pivot `(1,0,0)`，绕 Y 轴，3 块局部坐标，`hideHandle: true` |
| 金桥机关 | `64-76` | `return`，pivot `(5,2,7)`，绕 Y 轴，3 块金色方块，`hideHandle: true` |

### 5.12 `tests/corridor.ts`（第 3 关回归测试）

| 验收点 | 代码位置 | 说明 |
| --- | --- | --- |
| 去程接缝角度 | `13-16` | `seamAngles` 计算结果与关卡磁吸方位/俯仰一致 |
| 回程接缝角度 | `17-20` | 与 `corridor.returnAzimuth/returnElevation` 一致 |
| 四组合覆盖 | `22-91` | 蓝桥 90°/270° × 金桥 90°/270° |
| 视角构造与过滤 | `29-36` | 设置正交相机球坐标、刷新错位边并返回视线 |
| 去程负例 | `45-49` | 标准 45°、方位偏差 5°、俯仰偏差 5° 均不可达 |
| 门锁与点灯 | `63-70` | 未点灯阻断起点到终点；走到金灯后 `lit/shifting`；过场 0.25s/1.5s 进度断言 |
| 回程负例与正例 | `73-85` | 回程需同时匹配方位与俯仰；通过回程接缝后 `returned` |
| 门锁解除与重建 | `86-90` | `openGate` 后起点/终点恢复物理边；重建关卡后门锁重新生效 |

---

## 6. 关卡通关验收

### 6.1 第 1 关：旋转桥梁错位

**预期目标**：在 45° 等轴测视角下，将中央石桥旋转 90° 或 270°，使低台桥端与高台 `(7,3,3)` 视觉重合，角色跨越 `Δy=3` 的物理断层到达终点 `(8,3,1)`。

| 步骤 | 操作 | 预期结果 | 代码依据 |
| --- | --- | --- | --- |
| 1 | 打开页面 | 默认加载第 1 关，正交 45°，状态显示“旋转石桥 0° · 错位通道未连通” | `src/main.ts:1102-1106`、`src/main.ts:334-380` |
| 2 | 点击/拖拽石桥旋转 | 石桥连续旋转，松手吸附到 0/90/180/270° | `src/main.ts:951-1008`、`src/main.ts:1062-1068` |
| 3 | 旋转到 90° | 状态显示“已连通 1 处错位通道”，接缝出现脉冲发光 | `src/core/IllusionDetector.ts:143-190`、`src/render/SeamGlowVisualizer.ts:68-72` |
| 4 | 点击终点或高台方块 | 角色沿低台路径走到桥边，中点瞬移到高台边缘，再走向终点 | `src/core/GraphManager.ts:413-471`、`src/core/CharacterController.ts:224-290` |
| 5 | 到达终点 | 状态变为通关，底部出现完成浮窗 | `src/main.ts:617-632`、`src/main.ts:514-525` |
| 6 | 切换透视视角 | 可看到角色跨越的真实 3D 断层 | `src/render/SceneManager.ts:238-257` |

### 6.2 第 2 关：变角错位阶梯

**预期目标**：第一段在 45° 下跨越 `y=0 → y=2`；第二段将相机水平旋转到 81.87° 后跨越 `y=2 → y=7`。

| 步骤 | 操作 | 预期结果 | 代码依据 |
| --- | --- | --- | --- |
| 1 | 切换到第 2 关 | 自动开启双轴正交实验视角，判定模式自动切为 B | `src/main.ts`；`src/levels/level2.json:7` |
| 2 | 旋转“低台石桥”到 90° | 45° 视角下与中台视觉对齐，错位边连通 | `src/levels/level2.json:52-66` |
| 3 | 点击中台/终点方向 | 角色跨越第一段断层到达中台 `(5,2,*)` | `src/core/GraphManager.ts:413-471` |
| 4 | 旋转“高台石桥”到 90° | 高桥转向高台方向 | `src/main.ts` |
| 5 | 拖动空白处或滑块，使方位角接近 81.87° | 在 2.2° 内自动磁吸，HUD 显示“已磁吸” | `src/main.ts` |
| 6 | 松手 | 若距离目标 ≤5.5°，平滑吸附到 81.87°（俯仰默认磁吸至 35.264°） | `src/main.ts` |
| 7 | 点击终点 | 模式 B 判定高桥与高台共线，角色跨越 `Δy=5` 到达终点 | `src/core/IllusionDetector.ts:211-307`、`src/core/CharacterController.ts:224-290` |
| 8 | 到达终点 | 显示第 2 关完成文案，并显示“下一关”按钮（可进入第 3 关） | `src/main.ts` |

### 6.3 第 3 关：错位回廊

**预期目标**：去程在 `(方位 63.435°, 俯仰 41.810°)` 下让蓝桥接上高台，点亮金灯后蓝桥收起、金桥升起；回程在 `(方位 18.435°, 俯仰 32.312°)` 下让金桥接上低层回廊，跨越回程接缝后门锁解除，回到门后的红色圆环通关。

| 步骤 | 操作 | 预期结果 | 代码依据 |
| --- | --- | --- | --- |
| 1 | 切换到第 3 关 | 自动开启双轴视角；判定锁定为投影模式；金桥沉在地下且禁用，仅蓝桥按钮可用；俯仰面板显示 | `src/main.ts`；`src/levels/level3.json:7-15` |
| 2 | 拖动/按钮旋转蓝桥到 90° 或 270° | 蓝桥随鼠标方向旋转并转向高台；状态提示“去程 · 寻找蓝桥的接缝”或“去程接通 · 点击金灯” | `src/main.ts`；`src/core/Corridor.ts:15-16`、`76-82` |
| 3 | 同时横/纵拖动空白处、拖动滑块或 `Tab` 切轴锁，调至 63.435° / 41.810° | 向左拖增大方位角，向下拖增大俯仰角（抬高视角）；2.2° 内磁吸，松手 5.5° 内归位；去程接缝连通并脉冲发光 | `src/main.ts`；`src/levels/level3.json:8-13` |
| 4 | 点击金灯或灯座 | 角色沿路径走到灯座并在灯座节点停步；金灯点亮，触发过场：蓝桥 0.85s 内折叠，金桥延迟 0.35s 后在 1.5s 内升起；金灯变色嵌入地面 | `src/main.ts`；`src/core/Corridor.ts:22-33` |
| 5 | 过场结束后旋转金桥到 90° 或 270° | 金桥成为唯一可操作桥；状态提示“回程 · 寻找金桥的接缝” | `src/main.ts`；`src/core/Corridor.ts:15-16` |
| 6 | 调整方位角到约 18.435°、俯仰角到约 32.312° | 磁吸目标已切换为回程角度；回程接缝连通，状态提示“回程接通 · 点击红色圆环” | `src/main.ts`；`src/core/Corridor.ts:17-20`、`46-62` |
| 7 | 点击终点红色圆环 | 角色跨越回程接缝；到达终点时因 `returned=true` 解除门锁、隐藏起点门框并通关；若未完成回程则无法通关 | `src/main.ts`；`src/core/Corridor.ts:64-74`；`src/core/GraphManager.ts:97-101` |
| 8 | 切换透视视角 | 可观察蓝桥/金桥真实高度差与回廊断层；判定模式按钮保持禁用 | `src/main.ts`；`src/render/SceneManager.ts:238-257` |
| 9 | 到达终点后 | 显示第 3 关完成文案；第 3 关为末关，不显示“下一关”；可点击“重玩本关” | `src/main.ts` |

---

## 7. 验收测试用例

> 执行方式：`npm run dev` 后访问 `http://localhost:5173`。每个用例记录“通过/失败/备注”。

| 用例 | 前置条件 | 操作步骤 | 预期结果 | 代码依据 |
| --- | --- | --- | --- | --- |
| TC-01 启动 | 已安装依赖 | 执行 `npm run dev`，打开页面 | 场景渲染，默认第 1 关，无控制台报错 | `src/main.ts` |
| TC-02 默认相机 | TC-01 | 观察画面与右上提示 | 正交等轴测，方位 45°，俯仰 35.264° | `src/render/SceneManager.ts:14-18`、`175-191` |
| TC-03 透视切换 | TC-01 | 点击“切换至：自由透视上帝视角”，再切回 | 透视下可旋转/平移/缩放；正交下恢复固定视角；HUD 文案与状态点同步 | `src/render/SceneManager.ts:238-257`；`src/main.ts` |
| TC-04 拖拽机关吸附 | 第 1 关，角色不在机关上 | 分别抓取桥近端与远端旋转约 30°，松手 | 桥身跟随鼠标指针方向旋转不反向；松手平滑吸附到最近 90° 倍数 | `src/main.ts` |
| TC-05 把手点击 | 第 1 关 | 点击桥下轮轴把手 | 机关旋转 +90° 并吸附 | `src/main.ts`；`src/render/LevelBuilder.ts:278-312` |
| TC-06 按钮旋转 | 第 1 关 | 点击右上角“旋转石桥 (+90°)” | 机关旋转 +90° 并吸附 | `src/main.ts` |
| TC-07 旋转阻塞 | 角色站在机关上或移动中 | 尝试旋转该机关 | 不旋转，状态提示“请先走回静态平台再旋转” | `src/main.ts` |
| TC-08 第 1 关错位 | 第 1 关，机关 0° | 旋转到 90° | 状态显示已连通；接缝发光；调试视图出现红色错位边 | `src/core/IllusionDetector.ts:143-190`；`src/render/DebugVisualizer.ts:75-112` |
| TC-09 错位跨越 | TC-08 | 点击终点 | 角色走到桥边，中点瞬移，继续走向终点；目标环先显示后隐藏 | `src/core/CharacterController.ts:224-290`；`src/main.ts` |
| TC-10 模式 B 对齐 | 第 2 关，高桥 90° | 将方位角调至 81.87° | 高桥与高台判定连通；偏离超过容差则断开 | `src/core/IllusionDetector.ts:211-307` |
| TC-11 磁吸拖拽 | 第 2 关，双轴旋转开启 | 拖动空白处经过 45°/81.87° 与俯仰 35.264° 附近 | 2.2° 内直接吸附；2.2°~4.0° 有阻尼过渡；HUD 显示“已磁吸” | `src/main.ts` |
| TC-12 松手吸附 | 第 2 关 | 在距 81.87° 约 4° 处松手 | 平滑吸附到 81.87° | `src/main.ts` |
| TC-13 复位方位 | 第 2 关 | 点击“复位视角” | 方位角回到 45°、俯仰角回到 35.264°，滑块同步 | `src/main.ts` |
| TC-14 调试视图 | 任意关卡 | 按 `D` 或点击按钮 | 节点球、绿色物理边、红色错位边显示/隐藏；按钮文案与状态点同步 | `src/main.ts`；`src/render/DebugVisualizer.ts:75-112` |
| TC-15 判定模式切换 | 第 1/2 关 | 点击“判定：模式A/B” | 模式切换并立即刷新错位边与状态；第 3 关按钮禁用 | `src/main.ts` |
| TC-16 关卡切换/重置 | 任意关卡 | 点击关卡标签、重置按钮、按 `R` | 场景与角色重置，HUD 与机关按钮重建，当前标签高亮 | `src/main.ts` |
| TC-17 通关流程 | 完成任意关卡 | 到达终点；点击“重玩本关”/“下一关” | 浮窗出现；重玩重置本关；下一关加载下一关（第 3 关末关隐藏按钮） | `src/main.ts` |
| TC-18 窗口缩放 | 任意关卡 | 调整窗口大小/切换 DPR | 画面不变形，正交视锥与透视纵横比同步 | `src/render/SceneManager.ts:194-206`、`284-298` |
| TC-19 非法坐标 | 修改关卡 JSON 为小数 | 重新加载 | 构建阶段抛出“坐标必须为整数”错误 | `src/render/LevelBuilder.ts:48-58`、`133-136` |
| TC-20 资源释放 | 连续切换关卡/调试 | 观察长时间运行 | 无持续增长的对象/几何；旧关卡资源被释放 | `src/render/LevelBuilder.ts:389-416`；`src/render/DebugVisualizer.ts:146-152` |
| TC-21 构建检查 | 依赖已安装 | 执行 `npm run build` | 类型检查与生产构建通过，19 个模块完成转换 | `package.json:6-10` |
| TC-22 第 3 关去程与点灯 | 已切换到第 3 关 | 旋转蓝桥到 90°/270°，按提示调双轴至 63.435°/41.810°，点击金灯 | 去程接缝连通；角色在灯座停步；蓝桥折叠、金桥升起；过场后金桥可操作、金灯变色 | `src/main.ts`；`src/core/Corridor.ts:22-33`、`64-74` |
| TC-23 第 3 关回程与门锁 | TC-22 完成 | 旋转金桥到 90°/270°，调双轴至 18.435°/32.312°，点击终点；重玩本关 | 回程接缝连通；到达终点后门框隐藏、门锁解除并通关；重玩后金桥重新沉底、门锁恢复 | `src/main.ts`；`src/core/GraphManager.ts:94-101`；`src/core/Corridor.ts:46-74` |
| TC-24 第 3 关双轴交互 | 第 3 关正交模式 | 点击画布聚焦；直接斜向拖动；再按 `Tab`、`Space`、`Esc` | 默认双轴同步拖动（向下拖抬高视角）；`Tab` 在 `双轴 / 横向 / 纵向` 间循环切换；`Space` 复位视角与轴模式；`Esc` 退出焦点 | `src/main.ts`；`index.html:65-69` |
| TC-25 第 3 关回归测试 | 依赖已安装 | 执行 `npx esbuild tests/corridor.ts --bundle --platform=node --outfile=<临时文件>` 后运行输出文件 | 退出码 0，输出四行 `PASS`（90/270 组合） | `tests/corridor.ts:13-91` |

---

## 8. 非功能验收

### 8.1 类型与构建

- `tsconfig.json:13` 开启 `strict`；`14-15` 禁止未使用局部变量/参数；`18` 允许 JSON 导入；`20` 仅包含 `src`（因此 `tests/corridor.ts` 需通过 `esbuild` 打包执行）。
- 已执行 `npm run build`：`tsc --noEmit` 无错误，`vite build` 成功，19 个模块完成转换。
- 本次构建产物：`dist/index.html`、`dist/assets/index-ccG4WTyN.css`、`dist/assets/index-C1Gou_6M.js`；JS chunk 约 `565.30 kB`（gzip `148.19 kB`），CSS 约 `5.01 kB`（gzip `1.55 kB`）。
- 仓库跟踪的静态试玩产物：`dist/assets/ortho-38670a7aa2.js`、`dist/assets/ortho-525aea2468.css`、`dist/THREE-LICENSE.txt`。

### 8.2 自动化测试

- 回归测试文件：`tests/corridor.ts:13-91`，直接导入 `level3.json` 与纯逻辑层模块。
- 本次执行结果：`PASS 90 90`、`PASS 90 270`、`PASS 270 90`、`PASS 270 270`。
- 覆盖点：去程/回程 `seamAngles` 与关卡配置一致；四种桥向组合；错误视角不可达；门锁阻断与解除；过场 0.25s/1.5s 进度；回程必须同时匹配方位与俯仰；重建关卡后门锁重新生效。

### 8.3 性能与渲染约束

- 无 ShadowMap：`src/render/SceneManager.ts:71` 显式 `shadowMap.enabled = false`。
- 无物理引擎：依赖仅 `three`，角色移动为纯插值（`src/core/CharacterController.ts:48-84`）。
- 方块共享 `BoxGeometry` 与 `EdgesGeometry`（`src/render/LevelBuilder.ts:121-122`），降低几何开销。
- DPR 上限 2（`src/render/SceneManager.ts:68`、`src/render/SceneManager.ts:294`），避免高分屏过度渲染。
- 帧 delta 上限 0.1s（`src/render/SceneManager.ts:269`），防止后台恢复跳变。
- 已知告警：生产 JS chunk 约 `565.30 kB`，超过 Vite 500 kB 提示阈值，但不影响功能验收；后续可通过代码分割优化。

### 8.4 兼容性与运行环境

- Node.js 要求：`README.md:80` 标注 >=18；本次实测 `v22.14.0` / npm `11.2.0`。
- 浏览器要求：支持 WebGL、ES2020、Pointer Events、`backdrop-filter` 的现代浏览器。
- 构建目标：`tsconfig.json:3` 为 ES2020。
- 无外部网络资源与密钥，所有资源本地打包。

### 8.5 可维护性

- 数据、逻辑、渲染分层清晰，目录职责与 `README.md:48-73` 一致。
- 关键常量集中定义（`src/main.ts:31-45`、`src/render/SceneManager.ts:14-18`、`src/core/IllusionDetector.ts:23-27`）。
- 关键类型集中定义（`src/types/level.ts`）；第 3 关流程集中于 `src/core/Corridor.ts` 与 `src/main.ts:483-511`。
- 资源释放路径完整（关卡、调试图、渲染器）。
- 第 3 关具备可独立运行的回归测试（`tests/corridor.ts`）。

### 8.6 已知限制与说明

1. 物理邻接要求两节点同层（高度差 < 1e-4），不支持直接上下台阶；跨层必须依赖机关或错位边。
2. 模式 B 使用方块顶面四条轴向边进行共线检测，适用于当前轴对齐方块关卡；非轴对齐几何需扩展边定义。
3. 项目已有 `tests/corridor.ts` 覆盖第 3 关核心逻辑；浏览器交互与视觉表现仍以第 7 章人工用例为准。
4. 第 3 关为固定使用投影判定并禁用判定模式切换，属于关卡设计约束。
5. 构建体积告警为优化建议，不构成功能缺陷。

---

## 9. 验收结论

| 验收维度 | 结论 | 说明 |
| --- | --- | --- |
| 需求完整性 | 通过 | 双相机、正交双轴同步拖拽与磁吸、图寻路、门锁、双模式错位、角色跨越、机关平面跟随旋转、第 3 关错位回廊、GLSL 渲染、调试视图、三关卡均已实现 |
| 代码对应性 | 通过 | 第 4、5 章已逐项映射到对应文件与函数 |
| 构建与类型 | 通过 | `tsc --noEmit` / `npm run build` 成功，19 个模块完成转换 |
| 自动化回归 | 通过 | `tests/corridor.ts` 四种桥向组合全部 `PASS` |
| 运行时交互 | 待人工 | 按第 7 章 TC-01 至 TC-25 执行并记录 |
| 视觉验收 | 待人工 | 重点检查接缝色彩一致性、错位边连通发光、透视下断层可见、第 3 关过场与金灯/金桥表现 |
| 文档完整性 | 通过 | 本文件覆盖交付物、需求、代码、用例与结论 |

**总体结论**：项目实现与设计目标一致，代码分层清晰、构建通过、第 3 关回归测试通过，具备进入人工交互验收的条件。人工用例全部通过后，可判定项目验收通过。

### 验收签字

| 角色 | 姓名 | 结论 | 日期 |
| --- | --- | --- | --- |
| 开发人员 |  |  |  |
| 验收人员 |  |  |  |
| 指导教师 |  |  |  |

---

## 10. 附录

### 10.1 常用命令

```bash
npm install      # 安装依赖
npm run dev      # 启动开发服务器（http://localhost:5173）
npm run build    # 类型检查 + 生产构建
npm run preview  # 预览构建产物
# 第 3 关回归测试（输出文件建议放在仓库外或测试后清理）
npx esbuild tests/corridor.ts --bundle --platform=node --outfile=corridor-test.cjs
node corridor-test.cjs
```

### 10.2 快捷键与操作

| 按键/操作 | 功能 | 代码位置 |
| --- | --- | --- |
| `D` | 开关调试视图 | `src/main.ts` |
| `R` | 重置当前关卡 | `src/main.ts` |
| `Tab`（第 3 关画布聚焦） | 在 `双轴 / 横向 / 纵向` 拖拽模式间循环切换 | `src/main.ts` |
| `Space`（第 3 关画布聚焦） | 复位视角到 `45° / 35.264°` 与双轴模式 | `src/main.ts` |
| `Esc`（第 3 关画布聚焦） | 退出画布焦点 | `src/main.ts` |
| 鼠标左键 | 点击行走 / 拖拽机关（平面极角跟随）/ 拖拽正交双轴视角 | `src/main.ts` |
| 鼠标右键（透视） | 平移 | `src/render/SceneManager.ts:94-101` |
| 滚轮（透视） | 缩放 | `src/render/SceneManager.ts:94-101` |
| 方位角/俯仰角滑块 | 直接调整对应角度并共享磁吸 | `src/main.ts` |

### 10.3 需求编号索引

- 相机与视角：FR-CAM-01 ~ FR-CAM-11
- 图与寻路：FR-GRAPH-01 ~ FR-GRAPH-09
- 错位判定：FR-ILL-01 ~ FR-ILL-10
- 角色移动：FR-CHAR-01 ~ FR-CHAR-09
- 机关交互：FR-MECH-01 ~ FR-MECH-09
- 渲染反馈：FR-RENDER-01 ~ FR-RENDER-10
- 关卡与 HUD：FR-UI-01 ~ FR-UI-15
- 工程质量：FR-ENG-01 ~ FR-ENG-08
- 第 3 关错位回廊：FR-COR-01 ~ FR-COR-08
