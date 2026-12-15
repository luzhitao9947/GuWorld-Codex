# 美术返工进度

## 2026-12-15 · 方源 P0 只读复现与学堂侧廊 WIP

- **方源睑缘：复现，未修复。** 同机位中性光 1080p 检查室中，闭眼峰值每眼 55 对分离三角面相交，旧闭眼行程超过新眼裂；回开中央分离后周边仍相交。保留原图、量测与复现，不以统一减速或改暗灯光冒充修复。待真实手雕源或可交互 Blender；不替换现用角色。见[人物入场与根因](docs/art-recovery/SCULPT_INTAKE_ZH.md)。
- **学堂：局部技术验证，仍为 WIP。** 双翼纸窗移到柱间，补檐下遮帘和木构支撑；统一吊脚楼碰撞的世界到局部坐标变换，不改变可走面或任务。生产构建、81 项 Vitest 和 6 项证据门禁用例通过。[学堂报告](docs/art-recovery/ACADEMY_YARD_PASS_ZH.md)及[素材清单](ASSET_MANIFEST.csv)记录独立产物、环境与限制。
- 当前阶段的管理与交接在 [`docs/dot/STATE.md`](docs/dot/STATE.md) 和 [`MODULE_BACKLOG.md`](docs/dot/MODULE_BACKLOG.md)。目标 Windows 上的新预览启动、稳定帧率、完整 A01–A17、美术批准均 `NOT RUN`。旧版 R3g 报告不证明本构建。

## 2026-12-14 · R3g Windows 实机复验

[本轮报告与未关闭项](docs/art-recovery/R3_DESKTOP_ZH.md) · [资产身份](ArtQA/recovery-r3g/build-id.json) · [原始场景](ArtQA/candidate/run-E0ujj7/capture.json) · [棚拍与 GLB 回读](ArtQA/candidate/run-FVgRF7/studio.json)

修复下颌和颈部裁切、表情合批、眼睑和耳轮遮盖。重做衣袖、手掌、走跑支撑和闪避，校正广场台面。实测发现受击手臂交叉与倒地鞋底下穿，复拍后保留衣摆穿插、接触误差和表情不足。月刃加入首帧预热，玉皮改用局部皮肤材质。当前仍有 2 项 P0、4 项 P1，继续冻结玩法扩张。

依据 [美术质量规范 V3.0](./ART_QUALITY_SPEC.md) 冻结新增玩法。首个黄金场景使用古月学堂实战空地、寨内建筑和邻近竹林，以既有草傀和原著 NPC 跑通角色、月光蛊与玉皮蛊的验证。视觉发布判定按 [缺陷台账](./ART_DEFECTS.json) 和 [验收报告](./ART_ACCEPTANCE_REPORT.md) 执行。

## 2026-12-12 基线与第一轮人物返工

- 基线从开发用 Electron 入口调用原 Windows 游戏渲染产物，按固定脚本捕获 A01–A17。初采将玉皮蛊记录到约 5.73 秒，遗漏了 30 秒后的消退。维持原游戏时长，补拍连续序列到约 31.2 秒并验证消退。 [首次采集，保留失败证据](./ArtQA/baseline/run-B7bagM/capture.json) · [补齐后的基线](./ArtQA/baseline/run-HrU3qI/capture.json)
- 基线面部原为环向生成网格，眼睛与皮肤共用涂绘。适配 MPFB2 实际头面网格和两个独立眼球，导入原游戏的主角渲染路径。颈部切口延伸到领内，皮肤在原游戏材质路径读取微表面图和局部色层。眼球使用独立材质。 [基线正脸](./ArtQA/baseline/run-HrU3qI/A04.png) · [第一次候选正脸](./ArtQA/candidate/run-AOXct2/A04.png)
- 第一次候选发现发髻根部穿出、发际线浮离实际头皮、颈部裁切边露出。按实际头皮裁切发片并缩小束发根部，按切平面补齐领内颈部，再从打包的桌面程序同条件复拍。 [修订候选复拍](./ArtQA/candidate/run-S1gmy7/A04.png)
- 将同一导入流程用于古月方源，修订主角唇色定位，补拍方源昼夜近景。方源补拍的第一份记录因退出卷宗后画布重置而出现空画面，修复捕获时序后复验。当前批次保持原有角色身份、战斗数值与章节内容。 [最终候选](./ArtQA/candidate/run-C2ubu5/capture.json) · [资产来源及参考](./ArtQA/references/README.md)

## 2026-12-13 R2：结构、真实贴图与交付链修复

- 定位并修复刚性蒙皮烘焙中重复应用 root 变换的问题；保留两个能够复现该错误的回归用例。
- 从官方 CC0 系统资产取得皮肤、眉毛源文件，保留原 OBJ 角点 UV；眉毛按 mhclo 绑定拟合，并使用真实 RGBA。源文件、CRC32 与 SHA256 均记录在 references 下。
- 增加人物检查室及实际 GLB 导出/回读；主角和方源目前共享底模，动作仍为现有程序驱动的采样。
- 修复月刃显示位置偏离真实投射物、特效实例资源释放以及线性 HDR 暗部裁黑；线程计数改为实际活动实例。
- 新增执行提示词、桌面方案、硬件与多线程计划、资产说明和独立审查。具体证据、检查条件及剩余问题见 [R2 记录](docs/art-recovery/RECOVERY_REPORT_ZH.md)。
- 本轮不能关闭人物、动作、黄金场景的 P0/P1。真实 Linux 软件 WebGL 画面只支持本轮范围的观察；没有重新执行目标 Windows 设备性能验收。

## 2026-12-15 方源 B01：闭眼形态键工作稿

- A01 中性稿未动。用 Blender 图形界面的雕刻笔刷另存 `Blink_B01`；正面与左右斜视同机位保留真实灰模序列。[独立复查](./ArtQA/sculpt-intake/fangyuan-blink-B01.json)。
- 只通过了这版眼区采样内的严格皮肤自交检查；旧参考眼球的斜视漏点、眼窝内壁交叠和正式高模眼球拟合仍待处理。未替换游戏人物，未做 Windows 或美术验收，`CHAR-01` 仍为 `PARTIAL`。

## 2026-12-15 方源 C01：Blender 高模眼球与角膜

- 保留 B01 眨眼及中性形态，交互装配双眼、原始 CC0 虹膜贴图和分层角膜。前后正面与斜侧原图以 Blender Cycles 同光同机位拍摄。[独立复查](./ArtQA/sculpt-intake/fangyuan-eyefit-C01.json)。
- 未清除眼角及眼窝贴合问题；游戏角色、全表情、Windows 实机及美术批准未变。

## 2026-12-15 方源 D01：视线和睑缘纠偏

- C01 观感不采用。D01 把瞳心、角膜反光与真实眼睑形状一起调整；Blender Cycles 同窗光正面前后已发图。[独立复核](./ArtQA/sculpt-intake/fangyuan-expression-D01.json)。
- 原 A01/B01/C01 冻结件不动。侧视与眉睫未达标，眨眼淡出只是评审配权，未绑定或接入游戏。

## 2026-12-15 方源 E01：眉形与整脸观感

- 保留 D01 眼球、身体与形态键。原 CC0 眉毛在 Blender 里手工贴形，收平眉尾并保留毛束透明边；同窗光 Cycles 实图复核正面和左右斜侧。[独立复查](./ArtQA/sculpt-intake/fangyuan-brows-E01.json)。
- 这是可编辑白模工作稿，不代表眉骨、睫毛、皮肤、发型或最终肖似通过。游戏、Windows 及美术批准尚未执行。

## 2026-12-15 方源 F01：完整头部首版工作稿

- 把真实肤面、交互面部结构与分缝长发合到同一可编辑 Blender 工程，一次输出正面及左右斜侧同机位真实对照。[独立复查](./ArtQA/sculpt-intake/fangyuan-head-F01.json)。
- 静态造型是工作版；发片接缝、实际头颈肩和透贴图导入验证尚未完成。未做运行时替换、Windows 或美术验收。

## 2026-12-15 方源 G01：眼睛与五官比例纠偏

- 依据 Lu 反馈，停止优先做动作，从 F01 副本手工扩大眼裂与眼角，再配平鼻口下颌。正面眼面积独审 +39.3%，六张真实同机位对照已发。[复查](./ArtQA/sculpt-intake/fangyuan-head-G01.json)。
- 目前仍是 Blender 工作稿，关闭过渡只在评审配权；游戏、Windows 与美术批准均未执行。
