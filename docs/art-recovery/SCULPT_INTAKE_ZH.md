# 方源：雕刻源文件入场检查

**现有起稿不是已雕刻角色。** 这项检查只读 Blender 文件和仓库中的 [CC0 HM08 底模](https://github.com/luzhitao9947/GuWorld-Codex/blob/62fd629fd70d3e42910e67e4027ee5c455c87717/ArtQA/references/characters/mpfb2/base.obj)，不创建、改写、导出网格，也不改动游戏。检查通过不代表美术通过。

## 先看哪张图

1. [方源面部原始特写](https://github.com/luzhitao9947/GuWorld-Codex/blob/62fd629fd70d3e42910e67e4027ee5c455c87717/reference/user_chars/%E6%96%B9%E6%BA%90%E9%9D%A2%E9%83%A8.png)（1254×1254）在仓库里，但不在现有起稿的三张内嵌图中。另开图像编辑器对照：上睑压住眼球，眉骨到鼻根有转折，鼻翼和人中分得开，下颌向颏部收窄但不削尖。图中低头和强侧光会改变比例感，别把投影雕成沟。
2. [古月方源全貌](https://github.com/luzhitao9947/GuWorld-Codex/blob/62fd629fd70d3e42910e67e4027ee5c455c87717/reference/user_chars/%E5%8F%A4%E6%9C%88%E6%96%B9%E6%BA%90.png) 用于黑发轮廓、领口与肩宽；[R3g 旧版正面](https://github.com/luzhitao9947/GuWorld-Codex/blob/62fd629fd70d3e42910e67e4027ee5c455c87717/ArtQA/candidate/run-FVgRF7/fangyuan/front.png) 只作反例，留意帽壳式发际、扁平眼裂和颈领空隙。起稿内第三张转面图仅作参考。
3. 在可交互的 Blender 里**另存副本**，先看正脸、两侧 45° 与侧脸的眼眶深度、鼻唇投影、耳下颌角；再看全身正、侧、背的后颈到肩峰、胸廓与骨盆、肘膝骨点。用同一灰模和中性光复拍，先不靠发束、服装和贴图遮挡。没有实际雕刻源文件前不进入绑定或游戏替换。

## 复现

从仓库根目录运行，使用 Blender 4.3.2 或兼容环境。只检查可信的、在物体模式保存的文件。将示例中的文件名换成实际路径，JSON 必须是新文件。

```powershell
blender -b --factory-startup --disable-autoexec "GuWorld_Sculpt_Start.blend" --python-exit-code 7 --python scripts/audit_sculpt_intake.py -- --report intake.json
blender -b --factory-startup --disable-autoexec "GuWorld_Sculpt_Start.blend" --python-exit-code 7 --python scripts/audit_sculpt_intake.py -- --require-nonstock
```

若有多个可见网格，在最后的 `--` 后加 `--object "身体对象名"`；分离工作区可加 `--source "底模路径/base.obj"`。没有 `--report` 时只打印结果。二次检查原起稿时，第二条命令**应退出 7**，并出现 `Non-stock base cage not demonstrated`；其他读取错误也会退出 7，须看具体报错。

- `STOCK_OR_GLOBAL_TRANSFORM`：与已核对哈希的原始底模面序一致，扣除一次全局仿射变换后，最大顶点残差不超过包围盒对角线的 0.0002%。仅改名字、摆放、缩放或换 UV 不算改形。
- `BASE_CAGE_DIFFERS`：只说明同面序的基础网格有局部差异。一个误动的点也可能触发，不能证明手雕或质量。
- `TOPOLOGY_OR_ORDER_UNVERIFIED`：换拓扑、重排顶点或其他来源，必须人工对照。多级细分雕刻、形态键、修改器、独立头部也应另看原工程，不能靠基网判定。严格检查只对第二种状态返回成功。

## 已核验证据

`GuWorld_Sculpt_Start.blend`（SHA-256 前 12 位 `99fca770caa5`）为 1.66 米原始基网，13,380 顶点、13,378 面、1 层 UV，无修改器和形态键。最大相对残差 2.46×10⁻⁸，状态为 `STOCK_OR_GLOBAL_TRANSFORM`。5 个脸部机位各检查顶部 1/8 高度的 3,979 个顶点，3 个全身机位各检查全部顶点，均未出框。这只验证取景范围，不验证遮挡、肖似或实机画质。手雕、绑定、游戏接入与 Windows 人物实机复验：**NOT RUN**。
