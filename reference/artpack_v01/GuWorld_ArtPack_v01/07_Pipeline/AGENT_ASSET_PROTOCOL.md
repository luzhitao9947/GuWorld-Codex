# 智能体增量美术生产协议
每个里程碑开始前：读取实际工程状态 → 列出下一个可玩事件所缺资产 → 绑定稳定ID和源链接 → 依据章节核查形态 → 检查许可 → 下载或制作 → 校验本地文件与哈希 → 导入UE → 实际运行截图 → 回归测试 → 更新清单。

状态：NEEDED / REFERENCE_ONLY / CANDIDATE / LINK_ONLY / LOCAL_CREATED / DOWNLOADED / IMPORTED / VERIFIED / BLOCKED。任何状态跃迁必须有证据。图像生成结果是概念图，不是网格、动画或PBR。不得将未验证的来源列为可商用。

交付目录：References（不打包）、SourceArt（授权源资产）、Content/GuWorld（UE资产）、Evidence（截图日志）、Manifests（CSV与许可）。每个新增事件对应角色、场景、道具、动画、VFX、音频及UI。只有必需资产经过游戏内验证才进入完成里程碑。占位仅允许开发中，必须标记。

命名：SM_静态网格、SK_骨骼网格、T_纹理、MI_材质实例、A_动画、NS_Niagara、SFX_音频、WBP_UI。纹理BaseColor使用sRGB，粗糙度/金属/AO按线性；法线按UE约定检查。保存作者、许可证、日期、原链接、实际路径、版本、sha256、导入证据。
