# 学堂场景：可重复的对照检查

这一套只验证候选是否在**完整游戏**里按同一镜头工作，不评定美术是否通过，也不测帧率。人物仍用游戏当前模型；截图不是新人物验收。

在仓库根目录构建后运行（Python 环境需 Pillow 和 Playwright，`--chromium` 指向已有的 Chrome / Chromium；未指定则使用 Playwright 安装的 Chromium）：

```text
npm ci
npm run build
python scripts/review_academy.py --output .scratch/academy-r2 --check-known-regressions
```

软件渲染的隔离容器可显式使用 `--software --no-sandbox --chromium <path>`，在正常桌面不要关沙盒。脚本使用隔离且临时的浏览器存储、随机本地端口和全新输出目录。保留原证据，不截取调色图代替完整画面。

每次记录 15:00 和 21:30 两张同机位画面、相机参数、构建入口指纹、PNG 校验值、WebGL 渲染器和真实模拟位移。自动检查启动/移动是否成功、是否有浏览器/WebGL/HTTP 错误。可选的像素门槛只针对两个已知旧问题：白天山脊发黑、夜晚大片泛黄。白天样区近黑像素超过 20% 或夜间全屏红绿通道均高于 225 的像素超过 6% 时，先看截图定位；改时间、机位、HUD 或主题后不能直接套用。

比较时先看人走向台阶是否自然、前景与门廊是否给出清楚入口、青石与湿土的分界有没有硬切、夜间窗灯和人物是否压成同一黑块。再去 Windows 桌面用原入口复查、复测帧时间；云端截图的 HUD 帧率不是性能证据。
