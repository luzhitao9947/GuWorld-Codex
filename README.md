# 《蛊界：逆命》 PROJECT GU WORLD — 第一章：青茅山·蛊师初成

> **诚实定位声明（依据项目规范 §27）**：本机未安装 Unreal Engine 5 / Blender。本工程是在当前环境下实际编译、打包、并在真实 Chrome 硬件 WebGL2（RTX 5060，1920×1080）中运行验证通过的 **TypeScript + Three.js 写实三维垂直切片原型**。核心仿真引擎（`src/engine/`）零 DOM/WebGL 依赖，并与 `ue5_blueprint/GuWorldTypes.h` 保持 1:1 类型映射，以便未来迁移至 UE5。**本工程不宣称为 UE5 AAA 最终成品**；《蛊真人》世界观版权归原作者所有，本工程仅限非商业私人研究原型。

## 快速运行与验证

**Windows 桌面版**。从 `release/win-unpacked/` 双击 `GuWorld.exe`，也可用 `release/GuWorld-Windows-x64.zip` 分发整个目录。程序读取随包资源，在标题菜单可开局、读档或进入人体动力学试验，按 F11 可切换全屏。请保留可执行文件旁的运行库和 `resources` 目录。

在 Windows 上用 `npm.cmd run build:windows` 重建桌面包，`npm.cmd run verify:windows` 启动打包后的 EXE 并采集实机证据。`npm.cmd run desktop` 可在完成生产构建后，从工程直接运行桌面窗口。桌面程序使用内置 Electron 运行时和现有 Three.js/WebGL2 渲染器，资源由程序内部协议提供。

确保 Node.js 已在 `PATH` 中（本机环境位于 `D:\`）：

```bash
# 1. 安装依赖（首次）
npm install

# 2. 启动开发服务器（打开 http://127.0.0.1:5173/）
npm run dev

# 3. 运行核心仿真、首章闭环与人体刚体验收测试
npm test

# 4. TypeScript 严格检查 + Vite 生产打包（输出至 dist/）
npm run build

# 5. 真实 Chrome 硬件 WebGL2 14 帧截帧与性能采集（输出至 screenshots/）
npm run verify:e2e

# 6. 五个定点场景的逐项渲染开销剖析（需先 build）
node scripts/profile_scene.mjs

# 7.（开发用）常驻无头 Chrome：冻结时钟逐帧步进、传送、拾取、分区截图
node scripts/dev_browser.mjs serve      # 后台运行
node scripts/dev_browser.mjs eval "<脚本路径>"
node scripts/dev_browser.mjs shot <名字> [等待毫秒] [x,y,w,h]
node scripts/dev_browser.mjs stop
```

人体动力学试验的模型、测量与复现命令见 [HUMAN_PHYSICS.md](./HUMAN_PHYSICS.md)。

## 操作说明

| 按键 | 功能 |
|---|---|
| `W / A / S / D` | 角色移动（`Shift` 奔跑） |
| 鼠标右键拖动 / 滚轮 | 旋转第三人称防穿墙镜头 / 缩放距离 |
| 鼠标左键 | 近战挥击 |
| `1 / 2 / 3 / 4` | 催动快捷槽中的已炼化蛊虫（月光蛊月刃、玉皮、白豕、地听、青藤、活力草等） |
| `Q` | 催动已装配的杀招（支持固定杀招与自创杀招） |
| `Space` | 消耗气力闪避（带真实无敌帧） |
| `R` | 战斗中握石汲取元石真元（1.6 秒读条，受击打断） |
| `F` | 锁定 / 取消锁定附近敌对目标 |
| `E` | 上下文交互（与 NPC 交谈、开窍大典、采集野草、步入蛊室、探察花酒遗藏） |
| `Tab` / `G` / `B` / `M` / `J` | 空窍 3D 内视与修行 / 蛊虫管理 / 行囊 / 青茅山舆图 / 山中纪事与存盘 |
| `Esc` | 关闭当前卷宗面板 |

## 核心已实装系统

- **青茅山 500m × 330m 实景世界**：共享高度场 + Poly Haven CC0 PBR 贴图（陡坡三平面投影）+ HDRI 环境光照 + 昼夜大气散射与雨雾；风动竹海、镜头周身密草、程序化巨石；后山瀑布与流溪；地下灵泉洞；古月寨（寨门/前广场/五层家主阁/学堂/蛊室/宿舍/交易处/青竹酒铺）、熊家寨、白家寨、青茅村、花酒行者传承石窟。
- **渲染管线**：HDR 半浮点缓冲 + 4×MSAA、大气叠加、GTAO、泛光、电影调色；地形与植被在 8 个 CPU 工作线程上并行构建，粒子物理另占一个线程。
- **人物与动作**：原创角色（面部、发丝、交领右衽、马尾），部件刚体蒙皮；跑动、出招带弹簧关节的二次运动。
- **青茅山舆图**：由同一份高度场绘制的墨色山图，地名自动避让，在地形采样线程上打印，不占主线程。
- **硬核蛊修内核（零杀怪经验值）**：空窍真元量（资质成数）与质（转数/小阶/酒虫提纯）严格分离；打坐以真元洗刷窍壁破境；17 种具独立 3D 模型的活体蛊虫（炼化门槛、本命蛊、食料喂养、饥饿衰弱死亡）；透明概率公式炼蛊台；带防作弊合法性校验的自创杀招工坊。
- **自主世界与首章完整闭环**：18 名独立 NPC（古月方源、方正、白凝冰等均按同一规则修行、养蛊、交易、争夺花酒遗藏）；信息差观测与无全知通缉；账本守恒经济；周期性蛤蟆商队；第十六日真实兵力推进的雷纹狼潮与电狼王攻寨；FNV-1a 校验版本化存读档。
- **明确未实装（M10+ 远期规划）**：六转以上仙窍与福地经营、天意推演、春秋蝉逆转时光、三至五转高阶流派与五域大世界。

## 项目关键文件索引

- `src/engine/` — 无头确定性仿真内核（空窍、蛊虫、炼蛊、杀招、战斗、经济账本、NPC 效用 AI、传承、狼潮、对话、校验存档）
- `src/render/` — Three.js WebGL2 渲染管线（贴图库、大气天空、PBR 地形、巨石、密草、水体瀑布、风动植被、吊脚楼建筑、可动人物/野兽/17 蛊虫、空窍内视、VFX、工作线程池、WebAudio）
- `src/ui/` — 克制古朴墨玉风格 UI、样式与青茅山舆图
- `tests/acceptance.spec.ts` — 32 项自动化验收测试
- `scripts/verify_e2e.mjs` — Chrome 硬件 WebGL2 截帧与性能采集脚本
- `scripts/profile_scene.mjs` — 定点场景逐项开销剖析
- `scripts/dev_browser.mjs` — 开发用的常驻无头 Chrome
- `screenshots/` — 14 张 1920×1080 实机验证截图
- `LORE_BIBLE.md` / `WORLD_RULES.md` / `PROJECT_SPEC.md` / `PLAN.md` / `PROGRESS.md` / `TEST_REPORT.md` / `PERFORMANCE.md` / `ASSET_MANIFEST.csv` — 完整考据、规格、资产清单与测试性能文档

## 当前状态（2026-12-11）

`tsc` 0 错；32/32 测试通过；E2E 14 帧 0 console error、0 exception、0 audit error；冷启动加载 3.2 秒（修复首帧卡顿前为 6.6 秒）；本机 1080p 实测 89–191 FPS，五个剖析场景的基线为 105–153 FPS（本机读数有约 ±10% 漂移）。自评与已知待办见 `PROGRESS.md`，未执行项见 `TEST_REPORT.md` 第 5 节。

## 2026-12-13 人物与桌面美术返工候选

本轮状态仍为 **PARTIAL**；具体已修复项和未通过项见 [R2 记录](docs/art-recovery/RECOVERY_REPORT_ZH.md)。

- [交给 Codex 的完整执行提示词](docs/art-recovery/CODEX_EXECUTION_PROMPT_ZH.md)
- [桌面方案升级](docs/art-recovery/DESKTOP_UPGRADE_PLAN_ZH.md) · [9955HX / RTX 5060 CPU 与内存计划](docs/art-recovery/CPU_MEMORY_PLAN_ZH.md)
- [真实三维资产的导入和限制](docs/art-recovery/ASSET_IMPORT_ZH.md) · [独立视觉复核](docs/art-recovery/INDEPENDENT_REVIEW_ZH.md)

`npm run desktop:art` 在 Electron 中打开人物检查室；执行前先安装依赖并构建。可检查同一人物工厂的五个面部视角、全身姿态，并导出/回读带皮肤、眉毛、骨架和三段原型动作的 GLB。导出成功不等于写实人物已完成。当前这轮在 Linux 软件 WebGL 中验证，新 Windows 构建与目标显卡实测仍需执行。
