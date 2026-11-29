# Video Summary Assistant

**简体中文 | [English](README.md)**

免费的、本地优先的 Chromium MV3 视频总结扩展。基于 YouTube 和哔哩哔哩已有字幕，使用你自行配置的 AI API 生成结构化总结、可跳转章节和本地知识记录。没有项目账户或云同步。

## 安装

在 [Releases](https://github.com/Aaron-AVC/video-summary-assistant-release/releases) 下载 `Video-Summary-Assistant-v1.1.0-chromium.zip`，不要选择 GitHub 自动生成的 Source code 压缩包。可用 `SHA256SUMS.txt` 校验下载文件。解压至长期保留的目录，在 Chrome 打开 `chrome://extensions`、Edge 打开 `edge://extensions`，开启开发者模式，选择「加载已解压的扩展程序」，指向包含 `manifest.json` 的目录。打开支持的视频与侧边栏，在设置中配置 API Base URL、Model ID 和 API Key。模型列表获取失败时可手动指定模型。当前为手动安装版，非浏览器商店版本。更新前备份重要本地数据，在同一目录替换扩展文件并重新加载已有扩展。

## V1.1 功能及限制

- 视频摘要、要点、章节、时间戳跳转、字幕搜索与当前分析的 Ask Video。
- Standard / Concise / Detailed 分析预设；本地历史、书签、笔记、搜索和 Markdown 导出。
- 多 Provider 配置；密钥目标地址变化时确认，Ask 迁移至不同服务时提示数据发送风险。
- 有效检查点下的长视频最终阶段重试，无需重复已完成的分段分析；重试可能产生 API 费用。
- 简体中文与英文界面。

支持桌面 YouTube watch 页面及受支持的哔哩哔哩 BV 视频（包括部分多 P）。需要可用字幕，哔哩哔哩字幕可用性可能因视频、地区与会话而异。暂不支持 ASR/Whisper、画面理解、Shorts、番剧、跨视频 Ask、历史字幕全文检索、云同步、移动端及 Firefox。长视频可能需要多次顺序 API 调用。仅授权信任的 Provider，聊天请求不自动跟随重定向。扩展免费，API 额度和费用由所选服务决定。

## 源码构建

公开快照包含产品源码、源码测试及构建配置。内部资格工具和历史审查记录另行保留。安装 Bun 1.2.5 后运行：

```sh
bun install --frozen-lockfile
bun run test
bun run typecheck
bun run build
```

在独立开发浏览器配置中加载 `build/chrome-mv3-prod`。正式安装请使用已验收的发行 ZIP。公开快照不是私有发行资格工作树，不包含依赖内部证据的打包门禁和测试。详见[源码来源](SOURCE-PROVENANCE.md)。避免让开发服务器暴露给不受信任的网页。

## 隐私、许可及反馈

[隐私说明](PRIVACY.md) · [英文正式许可](LICENSE) · [中文许可说明](docs/licensing/license-guide.zh-CN.md) · [混合许可范围](licenses/LICENSE-SCOPE.md) · [第三方通知](THIRD_PARTY_NOTICES.md) · [贡献者条款](CONTRIBUTING.md)。项目自有或获授权内容采用 VSA-CL 1.0（源码可获取，非 OSI 认可开源许可），第三方内容保留原许可。

问题反馈和商业授权申请可通过[公开 Issues](https://github.com/Aaron-AVC/video-summary-assistant-release/issues)联系维护者；这是公开联系入口，原始 LICENSE 中保留了旧开发仓库链接。请不要公开提交密钥、私人字幕或未经脱敏的诊断日志。
