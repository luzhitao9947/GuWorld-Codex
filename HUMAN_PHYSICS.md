# 人体动力学试验

2026-12-12。在 GuWorld WebGL2 工程中建立定量验证用的被动人体刚体模型。从 Windows 游戏标题选择「人体动力学试验」，可观察蛊师从 0.35 m 净空释放、接触石板及受 35 N·s 水平冲量后的响应。镜头可旋转和缩放。短打衣裤由游戏骨骼蒙皮驱动，铜环内的小环显示质心的地面投影。

## 模型与假设

- 核心位于 `src/engine/humanPhysics.ts`，运行在 Node 或浏览器，和 Three.js 表现层分离。Rapier WASM 固定为 0.21.0，先按 240 Hz 固定步长求解，再供显示层插值。球髋、耦合膝、完整踝和脊柱暂简化为有角限的矢状面铰链。头颈及上肢并入上身，共 8 个自由刚体和 7 个关节。这里使用的是含冲量关节约束的刚体求解。 [Rapier 求解方式](https://rapier.rs/docs/user_guides/javascript/joint_constraints/) · [Rapier 接触流形接口](https://rapier.rs/javascript3d/classes/TempContactManifold.html)
- 惯性参数依据 OpenSim Gait2392，由 Thelen、Seth、Anderson、Delp 及模型文件所列贡献者提供，许可 CC BY 3.0。适配工作包括将前向从 +X 换成 +Z、与原蛊师中立姿态对齐、按目标质量缩放各段质量、按体型重新缩放惯量和局部质心。足部质量合并距骨、跟骨和趾段，使用平行轴定理近似其对角惯量，交叉项省略。铰链范围、碰撞盒及摩擦是验证工况的工程设定。1.72 m 为体型参数，竖直碰撞盒包围高度约 1.746 m。 [来源模型及署名，固定提交](https://raw.githubusercontent.com/opensim-org/opensim-models/d9b05d470b1a481c222372c85b75772faf8f7792/Models/Gait2392_Simbody/gait2392_thelen2003muscle.osim) · [项目模型说明](https://opensimconfluence.atlassian.net/wiki/spaces/OpenSim/pages/53086215/Gait%2B2392%2Band%2B2354%2BModels) · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)
- 重力取 9.80665 m/s²，质量与惯量独立于碰撞盒。地面接触力是人体各段在平地上最近一个固定步的垂直法向冲量总和除以步长。界面低频刷新该采样，峰值以测试的逐步扫取为准。能量核算把角速度转到求解器实际使用的主惯量轴，再用主惯量计算转动动能。

## 验收与复现

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run verify:e2e -- --human-physics
node scripts/profile_human_physics.mjs
```

默认坠落为 70 kg、名义身高 1.72 m、净空 0.35 m、摩擦 0.65、绕 X 轴初始倾角 0.1 rad。阈值用于当前的工程工况，人体实验标定有独立的数据和验收条件。

| 检查 | 方法与判据 | 本机观测 |
|---|---|---|
| 自由落体 | 空中质心位移与 \(gt^2/2\) 对比，细化步长后误差下降 | 0.5 s 后，120 Hz 误差 2.56 mm，240 Hz 误差 1.28 mm |
| 显式惯性及铰链 | 偏心冲量的线速度和角速度与冲量方程一致，单摆周期误差低于 2% | 偏心冲量通过，单摆 1.16257 s 对解析 1.16210 s，误差 0.040% |
| 地面反力与能量 | 坠落 2 s 内逐步核对垂直动量，单步误差低于 0.02 N·s，机械能峰值低于初始值的 102% | 单步最大误差 0.0000305 N·s，未观测到机械能超过初始值 |
| 关节及碰撞 | 穿透、锚点、角限超调、铰链轴偏离分别低于 20 mm、15 mm、0.15 rad、0.025 rad | 240 Hz 分别为 10.42 mm、2.07 mm、0.0611 rad、0.00771 rad。120 Hz 初测的角限超调达 0.1803 rad，超过同一阈值 |
| 摩擦与支撑 | 35 N·s 水平冲量，零摩擦保留动量，粗糙地面耗散，静止载荷相对误差低于 5% | 1.5 s 后分别为 35.00 和 0.13 kg·m/s。粗糙地面此刻承重 680 N，参考体重 686.47 N |
| 尺寸、时间与稳定性 | 两种身高体重核对股骨长度比例和自由落体动量，60/144 Hz 提交与批量提交状态一致，30 s 后有限静止 | 1.60 m/56 kg 和 1.92 m/84 kg、两类帧间隔与长时测试均通过 |

本机 Ryzen 9 9955HX、Node 26.1.0。每种配置 5 轮，每轮 180 个 60 Hz 预算帧，统计单线程 240 Hz 求解加姿态快照耗时。1 个独立试验世界中位数约 0.24 ms/帧，P95 约 0.31 ms/帧。16 个独立世界约 2.59 和 3.44 ms/帧。该测量排除了渲染、界面采样和角色之间的碰撞。

生产构建通过，Vitest 40/40（32 项首章及原有测试，8 项人体物理测试）。RTX 5060 Laptop 上用 Chrome 以 1920×1080 实测坠落、暂停时读数同步、复位、水平冲量、返回标题及键盘行走 1.44 m。浏览器控制台错误与异常均为 0。常规入口未请求人体试验包，试验入口自身的 WASM 内联包约 4.40 MB，gzip 约 1.66 MB。截图在 `screenshots/human-physics/`，原始数据在 `.scratch/human_physics_browser_report.json`。本轮没有重新采集旧版 14 张首章场景图。

## 当前边界与素材

本轮验证的是被动坠落、外冲量和接触。关节限位已验证于这个平地工况。站立控制、步态、肌腱肌肉、手臂独立动力学、服饰与软组织力学、真实步态标定以及人物物理接入野外与战斗待做。下一阶段先加入有限关节力矩，验收自主站立、扰动后恢复和需要迈步才能恢复的边界。画面使用 GuWorld 现有程序化脸、发和蒙皮，近看仍有程序化轮廓，极端折叠时软组织与衣物仍可能穿插。

- 角色资产候选为官方 CC0 的 MakeHuman/MPFB2 底模、绑定和皮肤资产。用于重做原创角色的面部、交领服饰和山寨人物变体。Quaternius 的 CC0 动作可作为重定向轨迹和控制器目标。两者本轮均只完成来源和许可核对。 [MPFB2 许可](https://raw.githubusercontent.com/makehumancommunity/mpfb2/master/LICENSE.md) · [Quaternius 动作库](https://quaternius.com/packs/universalanimationlibrary.html)
- 独立验证数据优先使用测力台与同步运动捕捉。例如 57 人地面步行数据可用于平步验证，坡道数据可作为后续扩展工况。两者为 CC BY 4.0，当前均未用于调参。 [平地步态及测力数据](https://data.mendeley.com/datasets/svx74xcrjr/1) · [坡道数据 v2](https://doi.org/10.6084/m9.figshare.29300888.v2) · [坡道数据许可记录](https://api.datacite.org/dois/10.6084/m9.figshare.29300888.v2)
