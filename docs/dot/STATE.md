# GuWorld 项目接续状态

更新时间：2026-12-15（UTC+08:00）。此文件只跟踪当前可恢复状态。缺陷以 [`ART_DEFECTS.json`](../../ART_DEFECTS.json) 为准；素材以 [`ASSET_MANIFEST.csv`](../../ASSET_MANIFEST.csv) 为准；队列见 [`MODULE_BACKLOG.md`](./MODULE_BACKLOG.md)。

## 当前目标与授权

以 TypeScript / Three.js / Vite / Electron 的现有工作版完成一个可信、可近看、可移动和实际战斗的主角及一段古月学堂黄金路线；不扩大现有地图和任务。人物 `CHAR-01` 脸部和形体优先。Lu 在 2026-12-15 的项目附件中明确固定 `gpt-6.3-astra`、推理 `max`；此前已明确不以代码生成新人物，先有可审阅的手雕源，再绑定与入游戏。现有私有工作分支可提交已核验内容；不擅动 `main`，不自行批准美术，不对外联系、购买或迁移。自动接续沿用已存在的任务，不另开重复任务；这是制作续接，不是定时提醒。

## 仓库、执行与配置

- 开工核实 `main`：`a550768106eaa83d651e82bf7cb74d1a03d4c4f4`。工作分支 `art/academy-pass-20261215` 基准 `3d2f88563719ecbaca270bbfee70a1dd833aed41`，其最后一条是走行证据文档，不改运行时。未选用历史提交回退。
- 协调者已读 `AGENTS.md`、`README.md`、`package.json`、`ART_DEFECTS.json`、`ART_PROGRESS.md`、`ASSET_MANIFEST.csv`、`ART_ACCEPTANCE_REPORT.md`，以及 R3g、学堂和人物入场的最新恢复报告。当前云端是独立测试副本，未触及用户电脑或本地未提交改动；三项工作均隔离，未通过的差异不提交。
- 执行任务的显式配置由委派任务控制：已确认列表支持该模型和 `max`，提交 `model=gpt-6.3-astra, reasoning_effort=max` 并成功建任务。服务端最终加载型号或推理用量没有独立读回，标为 `UNVERIFIED`。协调本身的模型读回也 `UNVERIFIED`，不计为生产任务配置。计划唤醒没有直接指定模型字段；醒来通过明确配置的生产任务执行，不能验证任务选择时不默默换档。接收附件后，之前以其他推理档派出的两个任务已停止，未取其结果作为交付。

| 任务标识 | 职责 | 请求 / 提交的配置 | 环境及核验 |
|---|---|---|---|
| `academy_collision_max` | 左厢走行、相机与碰撞对齐 | `gpt-6.3-astra / max` | Linux 云端，独立工作区；任务创建确认，后端读回 `UNVERIFIED` |
| `academy_side_art_max` | 门廊到侧院的视觉过渡 | `gpt-6.3-astra / max` | Linux 云端，独立工作区；任务创建确认，后端读回 `UNVERIFIED` |
| `fangyuan_face_review_max` | 人物 P0 只读根因和可验证参照 | `gpt-6.3-astra / max` | Linux 云端，独立工作区；任务创建确认，后端读回 `UNVERIFIED` |

## 最近有效证据与阻塞

- 当前上一版 WIP：学堂入口薄青石、前场与原建筑过渡；67 项 Vitest 和 6 项证据门禁单测通过。两步 0.56 米不是长程：另一个连续 20 步游戏走行实测 5.60 米到台阶前。参见[场景记录](../art-recovery/ACADEMY_YARD_PASS_ZH.md)和[走行原证据](../../ArtQA/academy-yard-r2/approach-walk.json)。上一版 Windows 预览包版本 2（SHA‑256 `aa9968e04bb8153e90da09fbcbe9d17aa0c777732dcece899450aabb3738d370`），独立存档；云端打包不等于目标 Windows 启动。
- 当前人物起稿是未雕刻的 CC0 基网，不能作为完成的三维人物或替代运行时资产。真实脸部参考、起稿证据和只读诊断见[入场检查](../art-recovery/SCULPT_INTAKE_ZH.md)。只有云电脑，未注册可直接交互雕刻的 Windows/Blender 桌面；当前没有已手雕的角色源文件。实际手雕、传模、游戏新人物复验：`NOT RUN`。Multires 或重新拓扑需在实际层级看原工程，不能只凭基础笼网判定。
- 目标 RTX 5060、Ryzen 9 9955HX、16 GB 内存、1920×1080；新构建上实际 GPU、显存、驱动、功耗、热态及真实帧时间尚未读取或验证（`NOT RUN`）。R3g 记录是历史，不是当前预览性能。局部技术通过不等于 `READY FOR ART REVIEW` 或 `ART APPROVED`。

下一条可执行动作：同一路径和实际游戏光复现左厢卡碰，独立验侧院画面和路面；如能取得可手工编辑的合格人物源，先停下非必要扩展并恢复 `CHAR-01`。
