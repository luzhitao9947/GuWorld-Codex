# 青茅山美术参考索引

| 范围 | 参考与用法 | 权限与状态 |
|---|---|---|
| 人物结构 | MPFB2 官方人体底网和双眼几何，导入主角近景，作为面部比例、眼眶、眼睑、耳廓与颈部连接的基础 | CC0 1.0。源码程序与图形资产分开授权。已留存原始 `characters/mpfb2/base.obj` 和随附许可。 [固定版本原始网格](https://raw.githubusercontent.com/makehumancommunity/mpfb2/3dd4b202ab5c2f1ac47e391d89302e0258ca3803/src/mpfb/data/3dobjs/base.obj) · [官方许可说明](https://raw.githubusercontent.com/makehumancommunity/mpfb2/3dd4b202ab5c2f1ac47e391d89302e0258ca3803/LICENSE.md) |
| 服装 | 观察历史织物的纱罗、丝绢与织造细节，服务于构图克制的原创青茅山服饰 | 视觉参考，未导入展品图像。 [香港故宫织物展](https://www.hkpm.org.hk/en/exhibition/a-history-of-china-in-silk-the-chris-hall-collection-at-the-hong-kong-palace-museum) |
| 角色运动 | 检查移动重心、脚触地及起步停步的连续性。Quaternius 提供走跑等重定向候选 | Quaternius 库为 CC0。当前参考索引未记录导入动画。 [官方动作库](https://quaternius.com/packs/universalanimationlibrary.html) |
| 场景和材质 | 用可信的石材、泥土和竹木表面反射及尺度检查青茅山。实际入包纹理按 `ASSET_MANIFEST.csv` 追溯 | Poly Haven 图形资产按其 CC0 条款，已经导入的文件逐项看清单。 [Poly Haven 许可](https://polyhaven.com/license) |
| 蛊虫 | 真实昆虫足节、甲壳与体节可作为参考，超自然部分按原著考据和原创设计记录 | 候选博物馆样本需核实单条记录许可。 [史密森昆虫馆藏](https://naturalhistory.si.edu/research/entomology/collections-access) |
| 战斗效果 | 用商业游戏实际战斗画面比对轮廓可读性、攻击与反馈的时序、局部光的克制程度 | 只作质量参考。 [PlayStation 游戏页的实机素材入口](https://www.playstation.com/en-us/games/black-myth-wukong/) |

MPFB2 `base.obj` 的 SHA256 为 `8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c`。`python -I scripts/build_portrait_mesh.py` 复现头像、颈部和眼球裁切、拟合与三角化。项目保留原始输入，游戏引用适配产物 `src/render/assets/mpfb-portrait.json`。
