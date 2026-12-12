# 美术返工进度

依据 [美术质量规范 V3.0](./ART_QUALITY_SPEC.md) 冻结新增玩法。首个黄金场景使用古月学堂实战空地、寨内建筑和邻近竹林，以既有草傀和原著 NPC 跑通角色、月光蛊与玉皮蛊的验证。视觉发布判定按 [缺陷台账](./ART_DEFECTS.json) 和 [验收报告](./ART_ACCEPTANCE_REPORT.md) 执行。

## 2026-12-12 基线与第一轮人物返工

- 基线从开发用 Electron 入口调用原 Windows 游戏渲染产物，按固定脚本捕获 A01–A17。初采将玉皮蛊记录到约 5.73 秒，遗漏了 30 秒后的消退。维持原游戏时长，补拍连续序列到约 31.2 秒并验证消退。 [首次采集，保留失败证据](./ArtQA/baseline/run-B7bagM/capture.json) · [补齐后的基线](./ArtQA/baseline/run-HrU3qI/capture.json)
- 基线面部原为环向生成网格，眼睛与皮肤共用涂绘。适配 MPFB2 实际头面网格和两个独立眼球，导入原游戏的主角渲染路径。颈部切口延伸到领内，皮肤在原游戏材质路径读取微表面图和局部色层。眼球使用独立材质。 [基线正脸](./ArtQA/baseline/run-HrU3qI/A04.png) · [第一次候选正脸](./ArtQA/candidate/run-AOXct2/A04.png)
- 第一次候选发现发髻根部穿出、发际线浮离实际头皮、颈部裁切边露出。按实际头皮裁切发片并缩小束发根部，按切平面补齐领内颈部，再从打包的桌面程序同条件复拍。 [修订候选复拍](./ArtQA/candidate/run-S1gmy7/A04.png)
- 将同一导入流程用于古月方源，修订主角唇色定位，补拍方源昼夜近景。方源补拍的第一份记录因退出卷宗后画布重置而出现空画面，修复捕获时序后复验。当前批次保持原有角色身份、战斗数值与章节内容。 [最终候选](./ArtQA/candidate/run-C2ubu5/capture.json) · [资产来源及参考](./ArtQA/references/README.md)
