# PROJECT_SPEC.md — PROJECT GU WORLD《蛊界：逆命》工程规格说明书

## 1. 目标定位与环境诚实声明（第 27 / 33 条强制规范）
- **远景终极目标**：Unreal Engine 5（Nanite / Lumen / VSM / Niagara / Control Rig / Motion Matching）超写实开放世界东方神话动作 RPG。
- **当前环境侦察事实**：
  - 硬件：AMD Ryzen 9 9955HX (16C/32T)、16 GB RAM、NVIDIA GeForce RTX 5060 Laptop GPU (8 GB VRAM)、E 盘 1.16 TB 可用。
  - 工具链：MSVC 14.51（Visual Studio）、Node.js v26.1.0、npm 11.13、pnpm 9.15、Python 3.12、Git 2.54、Chrome/Edge 硬件 WebGL2 加速。
  - **缺失工具**：本机未安装 Unreal Engine 5、Blender、Godot 或 Unity。
- **当前交付定性**：
  - 本工程为 **「面向 UE5 终局架构的全系统可运行 3D 垂直切片原型（Three.js WebGL2 PBR + TypeScript 仿真核心 + UE5 1:1 C++ 数据结构映射）」**。
  - **绝不将本 WebGL2 原型伪称为已编译的 UE5 Nanite/Lumen AAA 最终成品**；同时在当前环境极限内实现最高水准的东方山地写实氛围渲染、完整首章《青茅山·蛊师初成》20–40 分钟可玩闭环、全部核心硬核模拟系统与严格可复现验收测试。

## 2. 模块架构（严格对照指令第 28 条）

| 逻辑模块 | 代码位置 | 职责 | UE5 映射目标 |
|---|---|---|---|
| `WorldSimulation` | `src/engine/gameEngine.ts`, `src/engine/worldEvents.ts` | 世界时钟、昼夜、天气、狼潮与动态事件编排 | `UGuWorldSimulationSubsystem` |
| `Character` | `src/engine/character.ts`, `src/render/humanoid.ts`, `src/render/beasts.ts` | 玩家与 NPC 外观、高细节可动古装骨骼与无滑步步态、野兽/草傀 3D 模型 | `AGuMasterCharacter` |
| `Cultivation` & `Aperture` | `src/engine/aperture.ts`, `src/render/apertureView.ts` | 空窍状态机、真元量质、冲壁突破、3D 空窍实时内视渲染器 | `UGuApertureComponent` |
| `GuSystem` | `src/data/guDefinitions.ts`, `src/engine/guSystem.ts`, `src/render/guModels.ts` | 17 种高辨识度蛊虫定义、独立实例生命周期、饲养衰弱、3D 实体建模与微距图鉴 | `UGuDefinitionAsset` / `FGuInstance` |
| `Refinement` | `src/data/recipes.ts`, `src/engine/refinement.ts` | 炼化归属、合炼/升炼配方、残方研读与可解释成功率拆解 | `UGuRefinementSubsystem` |
| `KillerMove` | `src/data/killerMoves.ts`, `src/engine/killerMove.ts` | 核心/辅助蛊协同杀招、顺序与反噬、自定义合法性校验工坊 | `UGuKillerMoveComponent` |
| `Combat` | `src/engine/combat.ts`, `src/render/vfx.ts` | 前摇/判定/后摇/闪避无敌帧、月刃弹道、防御减伤、地听声波、青藤束缚、顿帧与震屏 | `UGuCombatComponent` + Niagara |
| `NPC` | `src/engine/npcSimulation.ts`, `src/engine/dialogue.ts` | 18 名具名自主 NPC 效用 AI、近距高频/远距低频 LOD（85m）、信息差隔离观测 | MassEntity / StateTree |
| `Faction` & `Economy` | `src/engine/factionEconomy.ts`, `src/engine/auditLog.ts` | 三寨与商队有限库存、动态供需物价、声望警戒、账本守恒审计日志 | `UGuEconomySubsystem` |
| `Quest` & `Inheritance` | `src/engine/inheritance.ts`, `src/engine/gameEngine.ts` | 无全知指引、花酒行者石门机关与地藏花遗藏、方源/散修自主竞争 | `UGuInheritanceManager` |
| `ImmortalAperture` | `ue5_blueprint/GuWorldTypes.h`（预留接口） | 远期六转仙窍接口设计（首期明确标注未实装玩法） | `UGuImmortalApertureWorld` |
| `SaveGame` | `src/engine/saveSystem.ts` | 版本化存档（v1）、FNV-1a 校验和、localStorage 自动存盘 + JSON 导入导出 | `UGuWorldSaveGame` |
| `UI` | `src/ui/styles.css`, `src/ui/uiController.ts` | 古朴墨玉东方界面、零虚假按钮、100% 绑定真实引擎状态 | CommonUI / UMG |

## 3. 首章垂直切片场景拓扑（青茅山 500m × 330m 开放山谷，严格对齐 `qingmao_layout.json`）
地形由 `src/engine/terrain.ts` 与 `src/render/terrainMesh.ts` 共享同一高度场，采用 5 层 Poly Haven CC0 PBR 贴图（含陡坡三平面投影）与 78 个校验贴图/HDRI 文件：
1. **古月寨（山腰中枢 `-16, -38`）**：青石木栅寨门、前广场与青铜香炉、五层家主阁、古月学堂（含草傀靶场）、石筑蛊室、两层吊脚楼学子宿舍、杂货交易处、青竹酒铺与民居吊脚楼。
2. **地下灵泉洞（古月寨南下 `-16, 24..37`）**：喀斯特岩洞拱门、封闭地窟岩穹、发光翡翠灵泉水池、希望蛊暖金光群与祖碑。
3. **东南竹海、流溪与溪上石桥（`72..140, -18..34`）**：1,850 株风动青茅竹与多层竹冠、后山瀑布奔流而下的动态溪流、石拱桥、猎户窝棚篝火、野猪林与月兰花采集点。
4. **花酒行者传承山缝（东南绝壁 `151..176, 47..56`）**：绝壁裂隙、守卫裂牙老豕、刻诗可开启机关石门与地藏花蛊石室。
5. **熊家寨（前山 `-162, -30`）与白家寨（后山瀑布旁 `132, -96`）**：两座独立家族吊脚楼山寨，后者倚邻后山飞瀑。
6. **青茅村（山脚 `-11, 96`）**：竹墙吊脚凡人村落与晒谷场，每日割竹叶供应山上商铺酿青竹酒。
7. **荒谷狼穴（西南 `-150, 62`）**：雷纹狼与电狼王聚集区，第十六日狼潮自此沿山道真实推进至古月寨门。
