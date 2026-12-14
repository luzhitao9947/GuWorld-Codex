# 青茅山人物返工 R3g · 桌面复验

**人物 PARTIAL，动作与黄金场景 FAIL，尚未进入艺术审批。** 先对比 [旧正脸](../../ArtQA/baseline/run-Mvc3h0/player/front.png)、[新正脸](../../ArtQA/candidate/run-FVgRF7/player/front.png)、[方源侧前方](../../ArtQA/candidate/run-FVgRF7/fangyuan/threeQuarter.png) 和 [游戏内日景](../../ArtQA/candidate/run-E0ujj7/A04.png)。原画面在复验记录包内，与工程包合并解压后可从本报告直接跳转。

## 复现与身份

- 基于 PR #1 的 `6896e19d4078b5de9585c668cb30bd53e49e9473`，独立工作副本 `codex/desktop-art-r3`，本轮是本地未提交修改。原主库保持在 `ad6ae9a`。核验见 [构建身份](../../ArtQA/recovery-r3g/build-id.json) 和 [源文件 SHA256](../../ArtQA/recovery-r3g/source-sha256.csv)。同名的旧 R1、R2 报告只描述各自的历史版本。
- Windows x64，TypeScript、Three.js r172、Vite、Electron 45.7.0。完整解压桌面包后运行 `GuWorld/GuWorld.exe`，F11 切换全屏。开发候选未签名，UE5 迁移未执行。程序自动化使用独立临时用户目录。普通打开游戏会使用自己的本地存档。
- 此次没有扩张剧情、地图或境界。学堂 NPC 日常与初始位置调整到台阶两侧，镜头会在建筑前收近。开发用人物检查室从同一人物工厂建模，执行 `GuWorld.exe --guworld-art-studio` 可检查人物。棚拍用于诊断，原始场景和真实输入另列。
- [基线棚拍](../../ArtQA/baseline/run-Mvc3h0/studio.json) 和 [基线游戏](../../ArtQA/baseline/run-7pr9Zn/capture.json) 使用本地打包的 PR 画面与 1080p 采集入口。R3g 的 [棚拍与导入](../../ArtQA/candidate/run-FVgRF7/studio.json) 和 [游戏记录](../../ArtQA/candidate/run-E0ujj7/capture.json) 绑定相同的 92 个 dist 文件。16 个基础棚拍机位逐一比较位置、四元数与 FOV，灯光及曝光相同。广场 A01–06 以人物为基准升高 0.40 m。另拍 [A01-fixed](../../ArtQA/candidate/run-E0ujj7/A01-fixed.png) 和 [A02-fixed](../../ArtQA/candidate/run-E0ujj7/A02-fixed.png) 保持旧世界机位，固定机位会切到头顶，专门用来和 [旧 A02](../../ArtQA/baseline/run-7pr9Zn/A02.png) 核对鞋脚。第三人称追随镜头存在动态变化。
- [桌面输入复验](../../ArtQA/recovery-r3g/desktop/desktop_report.json) 从标题进入、切到人体试验场和蛊师模式，W 键行走 2.338 米，实际生成投射物并写入、载入古月墨存档。其余 A01–A17 用受控位置、天气和步进复现，不能替代长时间自由游玩。
- 本轮 61 项 Vitest、6 项验收脚本用例通过。打包存在大分块提示。复验的结论以 [门禁](../../ArtQA/candidate/run-E0ujj7/gate.json) 和 [六项缺陷](../../ART_DEFECTS.json) 为准。

## 逐项观察

| 检查 | 实际修改和复验结论 |
|---|---|
| 人物与眼部 | 旧裁切只按高度延长了下巴和颈部，改为按喉颈深度限制延伸。重拟合眉、颊、鼻、唇和下颌，让上眼睑在静止时自然盖住一部分虹膜。双眼分别转动，角膜区使用更陡的法线响应灯光。眨眼和抿嘴使用相对变形，修复合批丢失相对标记造成的脸部收缩。五角度及日夜近景中旧尖颏和瞪视缓解，仍能认出共享的底网与皮肤。眼球只有少量注视变化，尚无完整表情绑定或真实皮肤散射。|
| 发际线与衣体 | 校正头皮覆盖耳轮，加入贴合头皮的发片、碎发与耳后短束。古月墨束发、方源长鬓发。交领、压边、袖窿与下摆重新布置，手掌使用原始 UV 和关节权重。近处仍有密实的发帽轮廓、偏直的发束、领口硬边。袍料缺少成衣张力，手指结构和关节活动仍有限。|
| 接地与动作 | 广场原来按地形高度放置人物，双脚和小腿陷入石台。修复台面高度、鞋长与脚踝支撑，收近闪避镜头，修正受击时肩部外展方向。对照 [旧受击](../../ArtQA/candidate/run-6cbYPX/player/reimport_reaction.png)、[旧闪避](../../ArtQA/candidate/run-EDxktQ/player/motion_dodge_05.png)。R3f 中鞋底倒地穿地最大 28.57 / 27.25 mm，R3g 依据变换后的鞋底四角修正。平面测试未再检出毫米级鞋底下穿。仍有动作循环接缝、疾跑时前摆和膝盖的关系不自然、发尾与腰带偏硬、倒地时髋部和上身近似整体翻转。|
| 实机动作 | A08 为行走、加速、停步，A09 为转向、停步和闪避，A10 与 fall 为攻击和受击补拍。失败面板遮挡了落地阶段。单独检查 GLB 的 motion_fall、motion_dodge 等连续帧，导入序列采用 15 帧/秒，不能据此判断地形坡度、衣发自碰撞或实机自由移动全程达标。|
| 蛊与场景 | 月刃沿实际投射物绘制，第三人称适当偏肩，玉皮以外露皮肤、方向和受击状态驱动材质。A15 月刃和 A16 玉皮状态见下。学堂结构与站位调整后，近处 NPC 和栏杆仍会挡住部分动作。背光下人物过暗，建筑、草傀、远景材质和蛊虫细节仍未达到同一质量水平。|

## 资产及许可

每份 GLB 用 glTF 2.0 导入，朝向 +Z、上方 +Y，人物单位为米。可用 Blender 的 glTF 导入器打开。项目不包含独立手雕的 .blend 工程。当前重新导入使用本项目的 Three.js GLTFLoader。游戏运行时从 TS 人物工厂及原资产构建，GLB 是相同工厂的可移植快照，纯 PBR 导出无法携带运行时光照扩展、玉皮着色逻辑和屏幕特效。

| 文件 | 内容与范围 |
|---|---|
| [玩家](../../ArtQA/candidate/run-FVgRF7/player/player.glb) 与 [方源](../../ArtQA/candidate/run-FVgRF7/fangyuan/fangyuan.glb) | 每人 40 个关节、眼睑与嘴部两个变形、9 个 30 Hz 采样动作。idle、walk、run、turn_stop、dodge、moon_cast、jade_cast、reaction、fall。程序驱动原地动作，不含动作捕捉、完整根运动或 LOD。导出时将蒙皮网格移到场景根级，角色缩放保留在关节层级。|
| [月光蛊](../../ArtQA/candidate/run-FVgRF7/gu/moonlight_gu.glb) 与 [玉皮蛊](../../ArtQA/candidate/run-FVgRF7/gu/jade_skin_gu.glb) | 既有展示原型，尺寸为展示单位，无骨骼与独立虫体动作。技能的网格和材质见 `src/render/vfx.ts`、`rigidSkin.ts`、`humanoid.ts`。|
| [提取贴图](../../ArtQA/recovery-r3g/extracted) 和 [源资产](../../ArtQA/references/characters) | 各角色从 GLB 按字节提取 9 张 PNG。MPFB2 底网和 15 个形变目标在 `mpfb2`，MakeHuman 官方眉毛和 2048² 全身漫反射图在另两个子目录，按随附 CC0 许可及 SOURCE.json 或 sources.json 追溯。微表面、粗糙度、虹膜、发丝和织纹由程序生成。整身图中的脸部只占一部分。|
| [场景与材质](../../ASSET_MANIFEST.csv) | 环境贴图来自原工程内 Poly Haven CC0 资产。学堂、地表、植被、光照、蛊虫与特效分别见 `src/render/` 中 architecture、terrainMesh、vegetation、sky、guModels 与 vfx。未把参考图作为可玩场景。不将项目角色、文字、美术及工程整体声明为 CC0。|

## 检查范围

在 [GLB 动作采样表](../../ArtQA/recovery-r3g/extracted) 中，玩家与方源各有 399 个时间点。平面以角色局部坐标 y=0 为基准，按 glTF 的父子矩阵、反向绑定矩阵和脚踝权重计算整只靴子的最低顶点。记录的是 30 Hz 离散采样，不能证明采样点之间或全部坡地始终无穿插。玩家、方源在倒地片段 0.30 秒时的最低点分别为 +2.18、+2.08 mm，整个片段的最大离地分别为 11.88、11.34 mm。手腕横向间距用于检查左右顺序，无法证明袖子和手臂完全不相交。四个 GLB 的校验结果均为 0 错误、0 警告。

- 中性光下，两人各 5 个脸部角度和全身 3 面。眨眼序列 04–15 在首个 0.8 秒窗口内，分别看到眼睑闭合与恢复。另对照了重导入正脸和跑动、受击、倒地姿态。动作连续帧检查重点为 0.13–0.80 秒的跑动、蹬地、受击与退步，倒地延伸至约 0.93 秒。两人共 218 张检查室图像，未逐像素检查每帧。
- Windows 桌面版 482 张原图，含 19 张 PNG 和 463 张 JPG。查看了广场、学堂、第三人称与日夜近景。走跑 A08 侧重 011–016 和停步段，A09 侧重 013–020，fall 侧重 003、005、014、016、020。A09 近墙仍会裁掉下半身。实机攻击后失败窗口覆盖人物。另有 4 张由真实桌面输入路径获得的截图。
- A15 每张间隔 4/60 秒，检查准备至命中 000–008，003–005 出现投射物，006 草傀累计受伤升至 22。A16 每张间隔 8/60 秒，002–226 有防御状态，009 生命值降至 89.86，227 防御状态消失。整段保存至 31.2 秒，状态由记录逐帧检查，画面只看关键段。另查夜间月刃 004–008 和日夜玉皮近景 009、012–015。月刃侧视仍薄，玉皮在暗处有大块泛绿。旧图、未挑选的连续画面与检测日志单独置于复验包，供独立复核。

## 性能

实际硬件为 Ryzen 9 9955HX、32 逻辑线程、15.19 GiB 可见系统内存和 RTX 5060 Laptop（8151 MiB，驱动 591.86）。电源计划为平衡，nvidia-smi 的即时功耗上限为 N/A。50 W 和 115 W 是驱动报告的默认及最大上限。实测功率按整块显卡统计。

下表列出各次运行指标的中位数，超过 50 ms 的帧数取合计。帧率按相邻渲染回调的真实时间计算，不能证明屏幕实际呈现了每帧。1% Low 取最慢 1% 间隔的平均值后换算。CPU 为主回调开始至 UI 与渲染提交结束，GPU 为主画布计时查询，队列含启动和传输。内存为按进程汇总的游戏阶段私有字节峰值。图像设为 1920×1080、DPR 1、4× MSAA、AO 和阴影开启。详见 [每次原始统计](../../ArtQA/recovery-r3g/timings.csv)。

| 版本 | 路线 | Worker | 次数 × 秒 | 回调/s | 1% Low | CPU P95 ms | GPU P95 ms | 队列 P95 ms | 内存 MiB | >50 ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| R3c | academy | 4 | 3 × 120 | 115.0 | 56.4 | 5.80 | 8.89 | 615.3 | 2256 | 6 |
| R3c | academy | 6 | 3 × 120 | 114.9 | 56.0 | 6.00 | 8.88 | 578.3 | 2475 | 6 |
| R3c | academy | 8 | 3 × 120 | 114.7 | 56.0 | 5.90 | 8.90 | 639.7 | 2355 | 6 |
| R3f | academy | 8 | 3 × 120 | 113.6 | 55.6 | 6.00 | 8.97 | 614.7 | 2541 | 6 |
| R3f | bamboo | 8 | 3 × 120 | 108.1 | 92.9 | 3.80 | 9.43 | 614.7 | 2533 | 0 |
| R3f | panels | 8 | 3 × 120 | 155.7 | 29.1 | 5.30 | 7.51 | 614.7 | 3211 | 92 |
| R3f | portrait | 8 | 3 × 120 | 121.1 | 92.7 | 5.40 | 8.52 | 614.7 | 2425 | 0 |
| R3f | wolves | 8 | 3 × 120 | 169.7 | 95.5 | 6.70 | 7.16 | 614.7 | 2886 | 3 |
| R3g 短测 | academy | 4 | 1 × 6 | 119.9 | 38.8 | 7.10 | 8.51 | 570.0 | 2677 | 1 |
| R3g 短测 | academy | 6 | 1 × 6 | 120.0 | 41.0 | 6.50 | 8.49 | 682.3 | 2614 | 1 |
| R3g 短测 | academy | 8 | 1 × 6 | 120.0 | 40.1 | 6.40 | 8.40 | 483.0 | 2717 | 1 |
| R3g 长测 | academy | 8 | 3 × 120 | 114.4 | 57.0 | 6.00 | 8.93 | 630.0 | 2529 | 3 |

- R3c 在学堂轮换 4、6、8 个 Worker，各跑 3 次。R3f 使用 8 个 Worker 复测人物、学堂、竹林、狼群与卷宗，每条路线 3 次。R3g 新构建用 4、6、8 做同任务短测，8 个 Worker 额外完成学堂长测。短测仅作逻辑一致性及首次施法诊断。没有把不同构建拼成一份全图成绩。可分别查 [R3c](../../ArtQA/performance/full-boek2C/summary.json)、[R3f](../../ArtQA/performance/full-fGVUaz/summary.json)、[R3g 短测](../../ArtQA/performance/quick-GH8g21/summary.json)、[R3g 长测](../../ArtQA/performance/full-kaWVay/summary.json)。
- 世界和地图初始化共有 24 个逻辑任务，种子为 20261208。逐项比对任务参数与返回缓冲区 SHA256。构建池关闭后不承担每帧仿真，常驻粒子线程单列。没有改默认线程数或降低物理频率。狼群路线为固定压力场景，测试夹具防止角色死亡中止采样。此前旧版窗口失焦中断、狼群死亡以及切换构建主动中止的记录均留在工作目录，未计入本表。
- R3f 采集时另有离线编译和软件渲染诊断，热降频会影响同机结果。R3f 三轮 1929 个温度状态样本中有 425 个热降频样本。卷宗路线分别有 31、30、31 帧超过 50 ms，开关卷宗仍有明显停顿。R3g 正式采集前显卡回落至 48°C。两版对照不支持把全部差异归因于单一代码修改。R3g 全五路线、冷启动与热启动拆分、独立十分钟往返与资源泄漏验证仍未全部复验，稳定 60 FPS 尚未证实。
- R3g 学堂 3 轮，整卡最高 115.42 W、87°C，共 397 次热状态读取，其中 4 次显示热降频。以测量开始后 2.0–2.8 秒作为首次月刃观察窗口，R3f 的最大帧间隔分别为 64.3、62.3、67.5 ms，R3g 分别为 25.9、25.6、25.9 ms。R3g 仍在约 76.9 秒出现 81.9、77.8、77.2 ms 慢帧。全部 4/6/8 对照的任务及输出指纹均为 `42bc091c9d9c66ab80ae9cd4fcca641f128c153fac47ecf1a0f48b44b532f558`。

## 复验命令

在含已安装依赖的工程根目录运行。分发的源码包不含 node_modules。当前构建使用本机已有的同版本 Electron 发行目录。本次正式复验不经过浏览器。

```powershell
npm.cmd test
node --test tests/art_gate.node.mjs
npm.cmd run build:windows -- --config.directories.output=release/GuWorld-recheck
$exe=(Resolve-Path 'release/GuWorld-recheck/win-unpacked/GuWorld.exe').Path
$env:GUWORLD_ART_QA_GOLDEN='1'
$env:GUWORLD_ART_QA_EXPORT='1'
node scripts/capture_art_qa.mjs candidate $exe --studio
node scripts/capture_art_qa.mjs candidate $exe
node scripts/verify_desktop.mjs $exe
node scripts/measure_art.mjs $exe
node scripts/measure_art.mjs $exe --full --route=academy --workers=8
```

把上述两次采集打印的目录分别设为 `$studio`、`$game`，保留原始目录。测量期间保持游戏窗口可见。导出文件离线检查依赖 NumPy。
```powershell
$files=Get-ChildItem -LiteralPath $studio -Recurse -Filter '*.glb' | Select-Object -ExpandProperty FullName
node scripts/validate_glb.mjs @files
python -I -X utf8 scripts/inspect_character_glb.py $studio .scratch/contact-check
node scripts/verify_art_gate.mjs $game ./dist
```

每次新构建都需要自己的 dist、原图和报告。未关闭项会让最后一条命令以失败状态退出。
