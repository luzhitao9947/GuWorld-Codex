# AGENTS.md — PROJECT GU WORLD 研发协同与质量红线

## 工程原则
1. **绝对诚实**：绝不伪造测试、日志、截图或帧率。任何未执行项必须标明 `NOT RUN`，任何原型与 UE5 最终目标的差距必须显式说明。
2. **保护既有素材**：`E:\蛊真人素材\` 根目录下原有的 `01_剧情研究` 至 `07_分镜脚本`、`README.md` 等漫剧素材只读参考，严禁修改或删除。所有游戏工程代码与产出仅位于 `E:\蛊真人素材\GuWorld\`。
3. **仿真与渲染解耦**：`src/engine/` 与 `src/data/` 必须保持零 DOM/零 WebGL 依赖，可在 Node/Vitest 中以确定性种子高速运行全量仿真与验收测试。
4. **核心规则不可破坏**：
   - 无击杀经验升级；
   - 蛊虫未炼化不可催动；
   - 蛊虫存在真实食料、饱食度与衰弱死亡；
   - 资源交易走 `AuditLedger` 严格守恒；
   - NPC 不读取玩家隐藏信息；
   - UI 禁止出现无底层状态的装饰假按钮。
5. **审美红线**：古朴、克制、湿润的南方山地写实东方质感（墨灰石板、湿绿青苔、暗木吊脚楼、暖橙灯火、冷青月光与灵泉），严禁廉价荧光色污染或粗陋塑料球占位。

## 美术专项返工与验收

- 执行 [`ART_QUALITY_SPEC.md`](./ART_QUALITY_SPEC.md)。先保留 Windows 桌面版的真实美术基线，再集中打磨一名写实蛊师及黄金场景。阶段内暂停地图、剧情、境界和玩法扩张，保留现有可玩流程。
- 以实际桌面画面、完整动作序列、资产授权和同条件前后复验判定视觉状态。编译、代码测试和性能通过属于各自的工程证据。参评的主要角色必须使用经过实机检查的资产。
- 缺陷、阶段结果及资产源分别记入 `ART_DEFECTS.json`、`ART_PROGRESS.md`、`ASSET_MANIFEST.csv` 和 `ART_ACCEPTANCE_REPORT.md`。修复后保留原证据。资产与功能同步交付。
- 未经用户批准保留验收规格和目标。发现 P0/P1 或缺证继续定位、修改和复验。达到 `READY FOR ART REVIEW` 后由用户或授权审查者裁定 `ART APPROVED`。

## 常用命令（在 `E:\蛊真人素材\GuWorld` 目录运行）
- `npm run dev` — 启动本地 Vite 开发服务器
- `npm run build` — TypeScript 严格类型检查 + 生产构建打包
- `npm test` — 运行 Vitest 自动化仿真与验收测试套件
- `npm run verify:e2e` — 启动构建产物并在真实 Chrome/Playwright 中执行实机画面截帧与性能采集
- `node scripts/profile_scene.mjs` — 五个定点场景的逐项渲染开销剖析（先 `npm run build`）
- `node scripts/dev_browser.mjs serve | eval | shot | reload | stop` — 开发用的常驻无头 Chrome：冻结时钟逐帧步进、传送、拾取、分区截图

## 实机验证的两条硬教训（2026-12-11）
- **传送不校验通行性。** `grottoBlocked` 曾把全图判成不可通行，而所有实机检查都靠 `teleport` 落位，把问题盖了很久。验证“能不能走”必须让角色真实移动一段距离再量位移。
- **一个 `NaN` 像素会经泛光扩散成约占屏幕三分之一宽的黑方块。** 看到大块纯黑先查 `NaN`：用 `readRenderTargetPixels` 读回半浮点缓冲，按“指数位全 1 且尾数非 0”计数；修复要在源头、烘焙和泛光三处设防。
- **着色器预编译必须绑着帧循环真正绘制的渲染目标。** `renderer.compile()` 在没有渲染目标时编出的是“画到屏幕”的版本，画进 HDR 缓冲时会全部重编。编译后要用 `compileAsync` 等链接完成，否则第一帧逐个串行等待。E2E 报的“加载时间”量的是主线程从第一帧恢复响应的时刻，不是标题出现的时刻。
- **本机帧率读数有约 ±10% 漂移（连续压测会热降频）。** 判断回归看绘制调用数、三角面数和逐项开销的相对关系；测量前让 GPU 冷下来。


## 桌面人物返工执行补充（2026-12-13）

- 当前工程是 Three.js + Electron；桌面目标为 RTX 5060、Ryzen 9 9955HX、1920×1080，16GB 暂按系统 RAM 记录。不能将硬件目标写成已取得的性能成绩。
- 继续工作先读 `docs/art-recovery/CODEX_EXECUTION_PROMPT_ZH.md`、`DESKTOP_UPGRADE_PLAN_ZH.md`、`CPU_MEMORY_PLAN_ZH.md` 和本轮独立审查。
- `npm run desktop:art` 打开使用同一人物工厂的检查室，可导出和回读 GLB。检查室用于结构与导入检查，正式艺术审查还需真实 Windows 游戏、完整移动和战斗序列。
- `npm run verify:art -- <capture目录> ./dist` 验证证据和阻断项；它不观看图片，不会授予 `ART APPROVED`。门禁失败时修复缺陷，不得改低标准或仅更改台账状态。
- 构建 Worker 销毁后不能继续计作活动线程；只报告实际生命周期计数。多线程调整必须保留同一逻辑任务与种子，分别测主线程、GPU 和内存。
