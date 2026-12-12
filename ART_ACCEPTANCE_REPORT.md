# 美术验收记录 · R1

**总体状态 `PARTIAL`。** 人物和黄金场景仍存在未关闭的 P0/P1 缺陷。本轮证据支持实机基线和角色资产候选。用户艺术审查仍待进行。

## 证据身份与条件

- 旧版基线 `ArtQA/baseline/run-HrU3qI/`（349 个画面文件），沿用返工前生产渲染资源，通过桌面开发入口启动。当前候选 `ArtQA/candidate/run-C2ubu5/`（351 个画面文件），从 `release/artqa-r1/win-unpacked/GuWorld.exe` 捕获。两者使用 Electron 45.7.0、Three.js/WebGL2、RTX 5060 Laptop、2139 × 1296。GIF/合成改图均不充当原始证据。
- A04 主角对照使用相同世界坐标、相机四元数、视场角、15:00 晴天及设备像素比。A04 日夜方源近景是新增的补充工况。第一次方源近景发生卷宗关闭与画布重置后停帧，出现黑画面。保留失败图。候选现等待实际游戏渲染处理尺寸变化，再冻结机位，并检查画面中部是否近似均匀黑色。 [失败补充近景](./ArtQA/candidate/run-rvV99H/A04-fangyuan-day.png)
- 画面中的固定步长 HUD FPS 用于采样流程。正式帧时间分位数及 GPU 帧时间 `NOT RUN`。导入静态三维网格、构建与桌面 GPU 运行已实测，专业动画导入与 UE5 编辑器自动化未在当前环境验证。

## 本轮验收

| 检查 | 结果 | 证据 |
|---|---|---|
| 17 类实机证据覆盖 | 17/17 已生成。环境、蛊虫、主角多机位与动作连续帧可检查 | [基线清单](./ArtQA/baseline/run-HrU3qI/capture.json) · [候选清单](./ArtQA/candidate/run-C2ubu5/capture.json) |
| 人物面部 | 真眼球、真实头颈表面带来结构变化，仍有塑质皮肤、静态眼神，状态 `PARTIAL` | [旧版正脸](./ArtQA/baseline/run-HrU3qI/A04.png) · [新版正脸](./ArtQA/candidate/run-C2ubu5/A04.png) · [新版侧脸](./ArtQA/candidate/run-C2ubu5/A04-profile.png) |
| 方源 | 真正游戏内 NPC 读取新资产，已检查昼夜近景。束发尾、肩袖与头颈运动仍有僵硬感，状态 `PARTIAL` | [日间](./ArtQA/candidate/run-C2ubu5/A04-fangyuan-day.png) · [夜间](./ArtQA/candidate/run-C2ubu5/A04-fangyuan-night.png) |
| 动作 | 已录真实仿真行走、跑步、转停、闪避、普通攻击。完整动作重做和接触验收未通过 | [行走和跑步](./ArtQA/candidate/run-C2ubu5/A08/) · [转身与闪避](./ArtQA/candidate/run-C2ubu5/A09/) |
| 月光蛊 | 已采集释放、投射物和草傀真实受损，完整的造型、材质与命中反馈验收仍待进行 | [月刃序列](./ArtQA/candidate/run-C2ubu5/A15/) |
| 玉皮蛊 | 234 帧覆盖约 31.2 秒，已核实生效、状态内受击和状态结束。材质与特效仍为 `PARTIAL` | [防御序列](./ArtQA/candidate/run-C2ubu5/A16/) |
| 功能回归 | 生产构建通过，Vitest 40/40，候选 A01–A17 捕获无控制台错误 | [候选原始清单](./ArtQA/candidate/run-C2ubu5/capture.json) |
| 黄金场景与最终艺术 | `FAIL`，仍需关闭 [P0/P1 台账](./ART_DEFECTS.json) | [V3.0 规范](./ART_QUALITY_SPEC.md) |

## 运行与复现

解压 Windows 候选包后打开 `GuWorld/GuWorld.exe`。随包的 `ArtQA` 目录保留可比较的原始画面和序列。

```powershell
npm.cmd run build
npm.cmd test
npm.cmd exec -- electron-builder --win dir --x64 --config.directories.output=release/artqa-r1
$env:GUWORLD_ART_QA_GOLDEN = '1'
$exe = (Resolve-Path -LiteralPath 'release/artqa-r1/win-unpacked/GuWorld.exe').Path
node scripts/capture_art_qa.mjs candidate $exe
node scripts/verify_desktop.mjs $exe
```
