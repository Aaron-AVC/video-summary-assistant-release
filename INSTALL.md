# 安装与升级 / Installation and upgrades

**v1.2.0 · Chromium · 2026.12.16**

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Video-Summary-Assistant-v1.2.0-chromium.zip
```

从[公开发行页](https://github.com/Aaron-AVC/video-summary-assistant-release/releases)选择 v1.2.0 的扩展 ZIP。在下载目录运行上方 PowerShell 命令，与同页 SHA256SUMS.txt 中的 ZIP 校验值逐字比对。若不一致请停止。不要加载源码包或独立审查材料。

1. 解压到固定目录，在 Chrome 或 Edge 扩展管理页启用开发者模式，选择「加载已解压的扩展程序」，指向含 manifest.json 的目录。
2. 升级前导出需要保留的数据并另存密钥。关闭旧任务，更新原目录后重新加载。改变路径或浏览器配置可能导致原记录不可见。
3. 刷新视频页，打开侧栏，或导入有权使用的本地字幕。需要 AI 时配置兼容服务地址、密钥和模型，核对权限并阅读[隐私说明](PRIVACY.md)。同意后重新发起所需操作。

Select the v1.2.0 extension ZIP on the [public release page](https://github.com/Aaron-AVC/video-summary-assistant-release/releases). Run the PowerShell command above in the download folder and compare the ZIP hash with SHA256SUMS.txt. Stop on mismatch. Source archives and private review materials are unsuitable for installation.

1. Extract to a permanent folder. In Chrome or Edge extension management, enable developer mode, choose **Load unpacked** and select the folder containing manifest.json.
2. Back up records and store keys separately before upgrading. Stop active tasks, update the original folder and reload the extension. Paths and browser profiles can affect access to previous records.
3. Refresh the video page and open the side panel, or import an authorized local file. To use AI, configure your service URL, key and model, check permissions, read the [privacy notice](PRIVACY.md) and start a new action after consent.
