# TEST_REPORT.md — 《蛊界：逆命》验收与验证报告

> 生成日期：2026-12-11  
> 测试范围：无头仿真内核（Vitest 32 项） + TypeScript 严格静态检查 + Vite 生产打包 + 真实 Chrome 硬件 WebGL2（1920×1080，RTX 5060）14 帧实机截帧与运行时审计 + 5 个定点场景的逐项渲染开销剖析。  
> 原则：所有结论均对应真实执行命令与磁盘证据，**零伪造数据**。未执行的项在第 5 节逐条标明。

## 1. 测试执行总览

| 测试层 | 执行命令 | 结果 | 证据位置 |
|---|---|---|---|
| TypeScript 严格检查（`strict: true`） | `npx tsc --noEmit` | **PASS**（0 错误） | 终端输出 |
| 仿真内核与规则验收套件 | `npm test`（Vitest 3.2.7） | **PASS**（32 / 32 通过，用例 145 ms，全程 904 ms） | `tests/acceptance.spec.ts` |
| 生产打包构建 | `npm run build`（Vite 6） | **PASS** | `dist/` |
| 真实 Chrome 硬件 WebGL2 端到端截帧与审计 | `npm run verify:e2e` | **PASS**（14 / 14 实景帧，0 console error，0 exception，0 audit error，存档在；加载 3,160 ms） | `screenshots/01..14.png`, `.scratch/e2e_report.json` |
| 运行时状态抽查（同一轮 E2E） | 同上 | 狼潮阶段 `assaulting`；场上实时战斗体 23 | `.scratch/e2e_report.json` 的 `checks` |
| 定点场景渲染开销剖析 | `node scripts/profile_scene.mjs` | **PASS**（5 场景 × 9 个变体，0 console error，0 exception） | `.scratch/profile_report.json`，`PERFORMANCE.md` 第 3 节 |
| UE5 C++ 编译与打包 | — | **NOT RUN**（本机无 UE5 引擎环境，详见 `PROJECT_SPEC.md §1`） | `ue5_blueprint/GuWorldTypes.h` 仅作类型镜像 |

## 2. 指令第 30 条（21 项强制可验证验收项）逐条核验表

| # | 验收项 | 状态 | 验证方式与证据 |
|---|---|---|---|
| 1 | 工程可正常编译、启动并进入游戏世界 | **PASS** | `npm run build` 0 错；`npm run verify:e2e` 加载 3,160 ms 进入标题并切入 3D 青茅山（`screenshots/01_title_vista.png`, `02_guyue_plaza_day.png`） |
| 2 | 角色创建与开窍大典可完整跑通，产出真实资质并开辟空窍 | **PASS** | Vitest `ceremony awakens the player...` + UI 角色创建流与实机大典触发 |
| 3 | 资质百分比真实影响真元总量，低资质仍可修行突破 | **PASS** | Vitest `aptitude scales capacity, not quality` + 全章通关测试含冲壁突破 |
| 4 | 真元量质分离（转数/小阶影响催蛊折减，酒虫提纯生效） | **PASS** | Vitest `higher quality reduces activation cost; liquor worm purifies` |
| 5 | 严禁杀怪经验值升级；唯有洗刷窍壁与破境晋升 | **PASS** | Vitest `killing enemies grants no cultivation progress` & `wall washing and rank-2 breakthrough` |
| 6 | 元石既是货币也是修行资源，战斗汲取需读条且受击打断 | **PASS** | Vitest `stones are both currency and essence; channeling in combat can be interrupted` |
| 7 | 蛊虫为独立实体，未炼化严禁催动 | **PASS** | Vitest `unrefined Gu cannot be activated`（实体 `GuInstance` + `refinedProgress >= 100` 硬闸） |
| 8 | 蛊虫需对应食料喂养，长期不喂会饥饿、衰弱直至饿死 | **PASS** | Vitest `feeding restores satiety; starvation weakens and kills Gu` |
| 9 | 月光蛊月刃具备真实弹道、真元消耗与伤害结算 | **PASS** | Vitest `moonlight Gu fires a projectile that spends essence and deals damage` + 实机截帧 `screenshots/06_moonblade_combat.png` |
| 10 | 防御/增益类蛊虫（玉皮/白豕/青藤/地听等）具备独立实机效果 | **PASS** | Vitest `jade skin reduces damage` + `src/render/vfx.ts` 独立特效 |
| 11 | 境界压制真实生效，闪避具备无敌帧，无动态等级缩放 | **PASS** | Vitest `rank suppression and dodge i-frames` |
| 12 | 活蛊交易所有权原子转移且重置炼化，本命蛊不可售出 | **PASS** | Vitest `live Gu transfer resets refinement and vital Gu cannot be sold` |
| 13 | 炼蛊具备透明可解释成算公式，成败真实消耗材料与主蛊 | **PASS** | Vitest `refinement breakdown, consumption and failure` + `screenshots/10_refinement_panel.png` |
| 14 | 杀招含核心/辅助/损耗，自创杀招具备合法性防作弊校验 | **PASS** | `src/engine/killerMove.ts` `validateCustomMove` + `src/ui/uiController.ts` 杀招工坊 |
| 15 | NPC 按相同规则运转（空窍/养蛊/自主决策），无全知信息泄露 | **PASS** | Vitest `NPCs follow the same rules and act autonomously` & `information asymmetry` |
| 16 | 经济闭环与账本守恒（20 日模拟零刷钱/零负数/零套利，篡改可检出） | **PASS** | Vitest `20-day economy conservation` & `ledger tamper detection` + 实机 E2E `auditErrors === 0` |
| 17 | 仙蛊天地唯一性接口防重复生成（仅预留机制，未虚标仙窍玩法） | **PASS** | Vitest `immortal Gu uniqueness guard` |
| 18 | 动态世界事件（商队周期、物价波动、带真实兵力与寨门耐久的兽潮） | **PASS** | Vitest `caravan & price response` + `wolf tide` + 实机截帧 `screenshots/12_beast_tide_gate.png`（阶段 `assaulting`，23 个战斗体） |
| 19 | 花酒行者遗藏具备守卫、诗谜机关与 NPC 抢先竞争（方源可先一步夺取） | **PASS** | Vitest `an NPC can reach the inheritance first, and it stays taken` + 实机可开启石门与地藏花（`screenshots/14_inheritance_shrine.png`） |
| 20 | 存档/读档校验和防篡改，且读档续跑 6 日与连续运行结果等价 | **PASS** | Vitest `save/load equivalence across 6 days` & `tamper rejection`；E2E 中存档键存在 |
| 21 | 3D 画面、材质光照、人物动作、防穿模碰撞与首章完整闭环验证 | **PASS** | 首章全流程通关测试通过；14 张 1920×1080 实拍帧逐张审查（见第 4 节）；地面通行性回归测试（第 32 项）。**未做**：真人以键鼠从头打到尾的手感验收 |

## 3. 实机浏览器测试中发现并修复的真实缺陷记录

### 第一轮（2026-12-08）

1. **建筑飞檐屋顶 `NaN` 法线污染 Bloom 缓冲（严重视觉 Bug）** — `makeCurvedRoof` 中 `Math.pow(1 - az, 1.35)` 在屋檐边缘因浮点精度出现负底数产出 `NaN`，经 `UnrealBloomPass` 多级降采样扩散为纯黑矩形。修复：所有 `Math.pow` 底数显式 `Math.max(0, ...)`。
2. **炼蛊台面板抛出 `Unknown item: 0`** — `Recipe.materials` 是数组却被 `Object.entries()` 遍历。修复：按 `{ itemId, qty }` 解构。
3. **Draw Call 统计被 `OutputPass` 覆盖为 `DC 1`** — 关闭 `renderer.info.autoReset`，每帧 `composer.render()` 前显式 `reset()`。

### 第二轮（2026-12-08 至 12-11，本报告覆盖的版本）

4. **人物几何的 `NaN` 顶点色经泛光扩散成大块黑方块（严重视觉 Bug，与第 1 条同类）**  
   - **现象**：冻结时钟逐帧步进时，屏幕中央出现约 1,124 px 宽的纯黑方块。  
   - **定位过程**：DOM 探针排除界面元素 → 逐个隐藏场景子节点 → 逐个关闭后处理 Pass（锁定 `UnrealBloomPass`）→ 用 `readRenderTargetPixels` 读回半浮点缓冲，按“指数位全 1 且尾数非 0”统计 `NaN`（亮部提取缓冲 209 px，第一级模糊 907,200 px，最终缓冲 3,635,280 px）→ 回溯到人物身体几何有 96 个 `NaN` 顶点色（马尾收拢处顶圈的 32 个顶点）。  
   - **根因**：`t = 0.5 − y / len` 在 float32 位置下得到 −5.3e-9，`Math.pow(负数, 0.7)` 产出 `NaN`。  
   - **修复**：源头钳制到 [0, 1]；蒙皮烘焙时非有限值一律回落为 1；泛光亮部提取着色器加入 `NaN`/`Inf` 置零与上限钳制。  
   - **验证**：三个缓冲非有限值计数全部为 0，控制台 0 报错。
5. **`grottoBlocked` 把全图判为不可通行（严重玩法回归）**  
   - **现象**：玩家与 NPC 离开一条南北向 2.2 m 走廊后寸步难行。  
   - **根因**：灵泉洞岩壁判定在距祭坛 10 m 以外、且不在走廊内的所有点都返回“阻挡”，也就是整个世界。  
   - **为何此前没被发现**：之前的实机检查靠传送落位，而传送不校验通行性，把问题盖住了。  
   - **修复**：岩壁改为洞窟所在的岩丘椭圆；新增回归测试（第 32 项），并实测 8 个方向各跑 4.6 m、625 个网格点全空。
6. **舆图首次打印在主线程上阻塞约 215–230 ms**  
   - **根因**：22.6 万次地形高度采样与竹密度采样都在主线程（实测 `heightAt` 一项 117 ms）。  
   - **修复**：采样分给 8 个工作线程；着色按行条在帧间完成；图面在标题画面期间印好。  
   - **过程中发现的第二个问题**：第一版依赖 `requestIdleCallback` 报告的空闲时间来决定每次画几行，在帧循环占满每帧的无头浏览器里回调迟迟不来，图面一直停在素纸。改为每次回调至少画 6 行、按实测耗时决定是否继续、超时上限一帧。  
   - **验证**：舆图面板首次打开的主线程耗时 5.7 ms。
7. **舆图地名互相压字** — 古月寨一带 9 个名字挤在约 200×220 px 内。修复：每个名字先取图上给定的位置，被占用则绕自己的圆点逐环找空位，挪远了补一条细引线；同时避开其它圆点、玩家标记和图上原有的题字。
8. **夜间狼潮里狼身几乎看不见** — 雷纹狼毛色底值 38–78/255，夜里只剩青色雷纹。修复：毛色提到石板青，材质加掠射角光泽，全身带一层微弱电荷辉光。
9. **其余精修**（均以实拍图或接触印相表核对）：面部按真实比例重绘并加鼻梁；交领右衽衣领与腰带后垂；马尾与发丝法线贴图；肩线下压；标题画面改为酉时寨门逆光并钉住时刻；瀑布入水口由整片白帘改为碎浪加水雾；溪水增加第三层缓波与漂浮泡沫；空窍页加高内视并补“窍中蛊虫”卡。
10. **标题出现后第一帧在主线程上阻塞 2.6–2.8 秒，表现为标题界面卡死**  
   - **定位过程**：给 `getProgramInfoLog`、`texSubImage2D`、`linkProgram`、`drawElements` 包一层计时并记录调用栈，再读 `renderer.info.programs` 的缓存键，逐项对照。  
   - **根因**：预编译在没有绑定渲染目标时进行，编出的着色器是“画到屏幕”的版本，画进 HDR 缓冲时 55 个程序全部重编；链接已发起但无人等待，第一帧逐个串行等；环境光贴图晚于预编译到位。  
   - **修复**：`src/render/worldScene.ts` 与 `src/render/sky.ts`，见 `PERFORMANCE.md` 第 4 节第 7 条。  
   - **验证**：程序数 120 → 77；E2E 加载时间 6,567 ms → 3,160 ms；14 帧重拍并逐张过目，画面与修复前一致，0 报错。

## 4. 实拍帧审查（`screenshots/01..14.png`，1920×1080）

14 帧于 2026-12-11 在最终构建上重拍并逐张过目（合成 4 张四格接触表审查，关键帧另看原尺寸）：标题逆光寨门、日间广场、竹海溪流石桥、夜景灯笼、地下灵泉、月刃出招、空窍内视、两张图鉴、炼蛊台、舆图、狼潮攻寨、白家飞瀑、遗藏石门。全部连贯，未见黑块、缺失面或压字。HUD 时辰与场景光照逐帧对应（午 12:35、申 16:13、酉 17:13、亥 21:37、巳 09:31）。

人物动作另以逐帧接触印相表核对：跑动 12 帧、月刃出招 12 帧（蓄力停顿 → 出手 → 刀光离手 → 收势），带弹簧关节的二次运动，未见关节翻转或滑步。

## 5. 明确未执行或未覆盖的项

| 项 | 状态 | 说明 |
|---|---|---|
| 真人键鼠完整通关的手感验收 | **NOT RUN** | E2E 经调试桥驱动游戏状态，不是合成键鼠事件；首章闭环由 Vitest 仿真测试覆盖 |
| 自动化键盘输入驱动的浏览器回归脚本 | **NOT RUN** | 现有 E2E 不走输入层 |
| 像素比大于 1 的高密度屏幕 | **NOT RUN** | 本机无头环境按像素比 1 采集 |
| Firefox / Safari / 核显笔记本 | **NOT RUN** | 只在 RTX 5060 Laptop + Chrome 上测过 |
| 音频听感 | **NOT RUN** | 无头环境不出声 |
| 冷启动加载分段剖析 | 已做（见第 3 节第 10 条） | 剩余约 1.2 秒的预热在加载画面背后；`ImageBitmap` 贴图上传 **NOT RUN** |
| 受控的帧率回归基线 | **NOT RUN** | 本机读数有约 ±10% 漂移，见 `PERFORMANCE.md` |
| UE5 构建 | **NOT RUN** | 本机无 UE5 |
| 仙窍、春秋蝉、福地经营 | **未实装** | 远期规划，不虚标 |
