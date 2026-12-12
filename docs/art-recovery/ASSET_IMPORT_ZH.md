# GuWorld 候选三维资产：导入、来源与验证边界

这份说明对应当前 Three.js + Electron 工程生成的实际资产。人物是修复中的候选模型，蛊虫是从既有游戏模型导出的原型；文件存在、可以解析或含有骨架，不等于艺术质量通过。

## 1. 包内内容

交付包中的 `02_Characters/` 包含：

| 文件 | 内容 |
| --- | --- |
| `player_candidate.glb` | 玩家古月墨的候选网格、材质、骨架及三段动作 |
| `fangyuan_candidate.glb` | 古月方源的候选网格、材质、骨架及三段动作 |

这两个角色使用同一套程序化身体和同一 MPFB2 基础头部，通过服饰、颜色、身形及现有参数区分。它们不是两套分别完成的独立角色雕刻，也没有形成经确认的最终人物形象。

`03_Gu/` 导出当前 `src/render/guModels.ts` 的 17 种既有模型，包括希望蛊、月光蛊、月芒蛊、酒虫及其变体、白豕蛊、玉皮蛊及其变体等。实际文件名与数量以本次包内清单和哈希为准。这批 GLB 是现有原型的可编辑导出，不是本轮新制作的 17 件高精度成品；造型与原著设定的对应仍需单独核对。

蛊虫 GLB 本身没有导出动作片段。游戏中的旋转、摆动、光效及战斗逻辑留在运行时代码中。

## 2. 模型实际包含什么

人物由 `src/tools/artStudio.ts` 调用实际运行时的 `buildHumanoid` 构建，再经 Three.js `GLTFExporter` 写成 GLB。网格、骨架权重、可移植材质、图片和动画数据在 GLB 中，不需要用人物海报补充所谓“三维模型”。

| 项目 | 当前状态 |
| --- | --- |
| 坐标与单位 | 人物 GLB 与游戏运行时：米，+Y 向上，+Z 为正面；导入器负责目标工具坐标转换 |
| 角色高度 | 玩家配置高度为 1.74 米；头饰、发髻和当前姿态会影响包围盒总高度 |
| 骨架 | 原型自定义关节层级及蒙皮数据；不是 UE Manny/MetaHuman 标准骨架 |
| 服装关节 | 保留现有分件与刚性权重的局限，不能据此声称衣袖连续软蒙皮已经完成 |
| 面部表情 | 无面部 rig、无表情 morph targets、无口型动画 |
| LOD | 未提供经验证的 LOD 链 |
| 碰撞与物理 | 没有随 GLB 提供完整角色控制器、碰撞体、Physics Asset 或布料配置 |
| 蛊虫单位 | 展示模型单位；不是经过原著考据确认的昆虫真实尺寸 |

每个人物包含以下三个实际片段，按运行时原型动作以 30 Hz 采样得到：

| 片段 | 时长 | 用途与限制 |
| --- | --- | --- |
| `idle` | 2.0 秒 | 原型站立动作采样 |
| `walk` | 1.6 秒 | 原型行走姿态采样；世界位移由游戏仿真负责，不能当成已完成的 root motion |
| `moon_cast` | 1.4 秒 | 月刃施法的准备、释放和收势姿态采样 |

它们不是动作捕捉、不是已经打磨的无缝循环。脚底接触、循环接点、肘肩过渡和衣物穿模仍应逐帧检查。每次重新导出均应重新验证，不沿用旧 GLB 的结论。

## 3. 材质为什么可能与游戏不同

Three.js 的 `onBeforeCompile` shader 修改不能直接写入 glTF。导出工具把 `aSurf` 中的粗糙度、金属度及法线强度转换成标准 PBR 材质分组，并保留可移植的颜色、贴图及材质参数。这是标准 PBR 近似。

最后一轮导出将原有发丝法线转为标准 normalMap，并保持现有 UV 与约 0.20 的法线强度；自定义逐顶点着色已转成材质组，仍属于标准 PBR 近似。发际线和眉毛等独立 RGBA 材质使用透明裁切，仍要在目标引擎检查边缘与双面显示。颜色正确不代表毛发造型已经完成。

本次两个角色 GLB 都包含真实眉毛网格和内嵌的 **512 × 512 RGBA** 眉毛图，来自 MakeHuman `eyebrow001`。导出的眉毛材质使用标准 `alphaMode: MASK`、`alphaCutoff: 0.25` 和双面显示；它是带透明裁切的网格，不是逐根毛发或已经完成的 Groom 系统。运行时的 `alphaToCoverage` 仍由目标渲染器配置决定，不能只凭 GLB 材质参数认定抗锯齿效果一致。

蛊虫模型中真正使用 `MeshBasicMaterial` 的部件通过 `KHR_materials_unlit` 保留，例如酒虫眼睛。目标工具对 unlit、透明、透射、清漆等特性的实现可能有差异。加法混合、泛光、Sprite、临时技能轨迹、光池与自定义 shader 不能视为已经完整迁移；实际蛊术效果需要对应运行时代码或在目标引擎重建。

皮肤颜色图使用 sRGB。法线、粗糙度等数据图应按数据解释；本次核心皮肤没有提供独立的这些贴图，不能将颜色图误填到 normal 槽。

## 4. 真实皮肤与可编辑源

原始文件在工程目录：

```text
ArtQA/references/characters/mpfb2/base.obj
ArtQA/references/characters/mpfb2/LICENSE.ASSETS.md
ArtQA/references/characters/makehuman_core_skin/young_lightskinned_male_diffuse3.png
ArtQA/references/characters/makehuman_core_skin/young_asian_male.mhmat
ArtQA/references/characters/makehuman_core_skin/SOURCE.json
ArtQA/references/characters/makehuman_core_skin/LICENSE.ASSETS.md
ArtQA/references/characters/makehuman_core_brows/eyebrow001.obj
ArtQA/references/characters/makehuman_core_brows/eyebrow001.png
ArtQA/references/characters/makehuman_core_brows/eyebrow001.mhclo
ArtQA/references/characters/makehuman_core_brows/eyebrow001.mhmat
ArtQA/references/characters/makehuman_core_brows/SOURCE.json
ArtQA/references/characters/makehuman_core_brows/LICENSE.ASSETS.md
```

包内对应原始文件位于 `02_Characters/Source/mpfb2/`、`02_Characters/Source/makehuman_core_skin/` 和 `02_Characters/Source/makehuman_core_brows/`，另附生成后的 `02_Characters/Source/mpfb-portrait.json`。

皮肤来源为 [MakeHuman 官方系统资产包](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html) 的 `skins/young_asian_male/`，眉毛来源为同包 `eyebrows/eyebrow001/`。官方列表及实际材质文件声明 CC0；`SOURCE.json` 记录原始档案地址、条目路径、字节数、CRC32 和 SHA256。

皮肤 PNG 是 **2048 × 2048 的全身颜色 atlas**，整张图还分配给身体、手脚等部位。脸部只占其中一块 UV 岛，其有效像素不是一张独立 2K 面部图。它没有独立 normal、roughness 或 SSS 贴图。本次保留原始图片，没有把放大图冒充高分辨率来源。

运行时副本为 `public/tex/characters/young_asian_male_diffuse.png`，原图 SHA256：

```text
f50016a5507fc687dc8df06599c8ea48de950cd185de33a71cafc1319ddab4d5
```

`scripts/build_portrait_mesh.py` 从原 OBJ 取出头部，保留焊接几何，按三角角点保存源 UV，并在颈部裁切位置插值 UV；结果写入 `src/render/assets/mpfb-portrait.json`。运行时使用同一源 UV。导入后应检查鼻孔、嘴唇、耳朵、发际线和颈部，不能仅以“图片加载成功”判断 UV 正确。

同一脚本根据 `eyebrow001.mhclo` 的基体顶点、权重及位移拟合眉毛，保留眉毛源 OBJ 的面和 UV，再与头部一起执行当前人物形变。眉毛运行时图片为 `public/tex/characters/eyebrow001.png`，由 `fittedPortrait.ts` 的独立材质实际使用。当前眉形、贴合和脸部辨识度仍是候选质量；真实来源与成功导出不代表角色艺术验收已通过。

原 OBJ、原始皮肤和眉毛文件是可编辑源；当前身体与动作的主要编辑源是 TypeScript。包内没有实际制作并验证过的完整 `.blend` 角色工程、雕刻高模或完整面部绑定工程，不应在资产清单中虚列。

## 5. 在现有桌面工程中查看和重新导出

在项目根目录、具备 Node.js 与 Electron 运行条件的机器上执行：

```powershell
npm ci
npm run build
npm run desktop:art
```

人物检查室直接加载当前项目角色。在角色下拉框中选择玩家或方源，检查正面、四分之三、侧面、全身和动作，再按“导出 GLB”。选择“回读检查”导入刚导出的文件，确认材质和骨架仍在；回读后动作按钮应驱动导入模型的动画。

此检查室是桌面工具入口。检查室棚光用于暴露结构问题，实际关卡日夜光照、战斗表现与桌面发行程序仍有各自的验证要求。

## 6. 导入 Blender：操作说明，未在本轮运行

本轮没有运行 Blender 导入。以下步骤根据 [Blender 官方 glTF 手册](https://docs.blender.org/manual/en/latest/addons/scene_gltf2.html) 整理；本机版本的菜单名称可能略有差异。

1. 新建独立场景，使用 `File → Import → glTF 2.0 (.glb/.gltf)`，选择一个人物 GLB。
2. 保留骨架、材质与动画导入。导入器处理 glTF 与 Blender 的坐标差异，先不要对每个网格分别旋转、缩放或应用变换。
3. 在 Outliner 检查网格与骨架层级；在材质预览中检查脸部、眉毛、眼睛、发际线、衣领和服装颜色。与包内同角度图比较，区分光照差异与纹理错位。
4. 在时间轴检查首个动作；在 NLA Editor / 动作界面中切换 `idle`、`walk`、`moon_cast`。多个对象受同一个片段影响时，确保相应轨道一起播放，不能只播放其中一个网格的部分轨道。
5. 逐帧检查手肘、肩膀、膝盖、衣摆及头部，确认实际变形；静止网格看起来正常不能证明动画正确。
6. 保存一个新的 `.blend`，保留原 GLB。若再导出 GLB，启用实际需要的骨架和三段动作，并将新文件重新导入检查。

出现贴图翻转、缺材质、模型比例异常或动作消失时，记录 Blender 版本、具体对象与设置，不直接覆写原始资产。导入后的单个骨架或网格数量可能因 glTF primitive 拆分而变化，数量本身不是视觉验收标准。

## 7. 导入 Unreal Engine：验证流程，未在本轮运行

本轮没有运行 UE 编辑器，也没有交付经过实机验证的 `.uasset`、Control Rig、Anim Blueprint 或 MetaHuman 资产。下面是为后续验证切片准备的步骤，不是 UE 兼容性验收结果。

1. 创建独立测试项目，记录 UE 版本。先导入一个角色做验证，不迁移整个游戏。确认该版本的 glTF / Interchange 导入功能可用。
2. 在 Content Browser 使用 `Add → Import` 或将 `.glb` 拖入目录；根据 [Epic 官方 glTF 导入文档](https://dev.epicgames.com/documentation/en-us/unreal-engine/importing-gltf-files-into-unreal-engine)，这会进入 Interchange 导入配置。
3. 检查生成的对象是否包含所需骨架网格、骨架、材质、贴图和三段动画。先使用导入模型自己的骨架，不直接指定 Manny 或 MetaHuman 骨架。若只得到 Static Mesh，不能将该结果标记为角色动画导入成功。
4. 放入中性测试关卡，检查尺度和正面方向。人物 GLB 的源坐标为米、+Y 向上、+Z 正面；由导入器转换，并用标尺与角色身高配置核对，不同时在源文件和 UE 中重复乘缩放。
5. 在骨架/动画预览中逐个播放三段片段，检查静态姿态、关节、脚底、衣摆及面部；核对蒙皮网格确实随动画运动。
6. 检查 Base Color、透明裁切、unlit 眼睛部件及其他材质扩展。Three.js 的自定义头发 shader、技能光效、粒子和后处理需要单独实现；不能用导入成功代替效果一致。
7. 需要现成玩法动画时，另建并验证重定向映射；需要角色碰撞、受击物理或布料时，另做对应配置。模型文件本身未完成这些系统。

若所用 UE 版本对该文件的骨架或动画导入存在限制，可以先在 Blender 中检查，再评估 FBX 转换，但必须复验材质、尺度、绑定姿态和每个动作。本轮未执行这条转换路线。

## 8. 验证状态怎么读

本次最终 `.scratch/final2-studio/08-final-characters.result.json` 记录了真实眉毛、下巴回落修正与标准发丝法线后的 Three.js 检查室 GLB 导出、两个角色的 GLTFLoader 回读、原型动作采样和截图。两个回读结果均含 `idle`、`walk`、`moon_cast`；日志另记录玩家行走片段两个时刻的骨骼采样及方源施法片段采样。捕获使用 Linux Chromium 的 SwiftShader 软件渲染，画面为 1920 × 1080、DPR 1，日志艺术状态仍为 `NOT VERIFIED`。这些证据不等于完整连续动作验收，也不能证明 Windows Electron 发行版或目标 GPU 的帧率。

当前包内角色的 glTF Validator 结果如下；对应 `*.glb.validation.json` 的 `sourceSha256` 与实际 GLB 哈希一致。

| 文件 | Errors | Warnings | Infos |
| --- | --- | --- | --- |
| `02_Characters/player_candidate.glb` | 0 | 3 | 26 |
| `02_Characters/fangyuan_candidate.glb` | 0 | 3 | 26 |

**每个人物的三条警告均为 `NODE_SKINNED_MESH_NON_ROOT`**，分别指向 `/nodes/43`、`/nodes/44`、`/nodes/45`：带蒙皮网格的节点不是根节点，父级变换不会按普通静态网格方式影响该蒙皮网格。该层级警告尚未消除；目标软件必须复核整体尺度、绑定姿态、父级变换和三段动作。26 条信息项包括未使用的切线/UV 和空节点。不能把“0 Errors”写成“0 警告”或跨引擎导入已全部通过。

Blender 导入：`NOT RUN`。UE 导入：`NOT RUN`。Windows Electron 桌面实机启动与操作：`NOT RUN`。目标 GPU 性能：`NOT RUN`。最终艺术审查：待用户或授权审查者决定。

以本次具体的捕获日志、资源哈希、测试报告和未关闭缺陷为准。后续修改人物、贴图、UV、shader、骨架或动作后，应重新导出、回读和捕获，不能把旧截图绑定到新文件。
