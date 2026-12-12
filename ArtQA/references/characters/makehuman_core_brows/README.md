# MakeHuman eyebrow001 原始来源

本目录保留官方系统资产包 `eyebrows/eyebrow001/` 中的原始 OBJ、RGBA PNG、mhclo 绑定、mhmat 材质与预览。没有修改原文件。

官方列表：https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html

官方档案：https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip

`SOURCE.json` 记录档案内路径、字节数、原 ZIP 的 CRC32 和本地 SHA256。每个解压条目的 CRC32 与字节数均通过核验，PNG 是 512 × 512 RGBA。官方列表、mhmat 和 mhclo 的头部均明确 CC0；完整许可见 `LICENSE.ASSETS.md`。

## 接入当前头部

`eyebrow001.mhclo` 指定 `basemesh hm08`。原 OBJ 共 124 个顶点，其默认脸形与仓库里的未应用目标形变的 base.obj 有差异，不能仅按相同坐标系直接贴上。

当前生成脚本通过 mhclo 的三个基体顶点、权重及位移拟合，再执行 GuWorld 的 `fitted` 变换。mhclo 的顶点引用为 **0-based**；OBJ 面引用是 **1-based**，两者不能混用。

该规则已对照 [MakeHuman 官方 proxy.py](https://github.com/makehumancommunity/makehuman/blob/master/makehuman/shared/proxy.py) 的 `ProxyRefVert.fromTriple`、`getCoords` 与 `TMatrix.getMatrix` 核对：按权重组合源顶点，再添加按三个参考尺度换算的位移。

保持源 OBJ 的面与 UV；运行时使用独立透明裁切材质。接入后仍要检查眉毛高度、曲率、颜色、面部贴合与 GLB 回读，原始资产的存在不构成人物美术通过。
