# Video Summary Assistant v1.2.0

[简体中文](#简体中文) · [English](#english)

## 简体中文

**可以直接打开字幕文件了。** 在侧栏选择独立文稿，预览并保存 SRT 或 WebVTT，无需打开视频即可搜索、定位到原文和查看历史。也可以将本地字幕绑定到当前视频或 Bilibili 分 P，点击时间戳跳转播放。

- **平台字幕**　支持读取 YouTube 和 Bilibili 的可用字幕。切换视频或分 P 时会隔离过期结果。Bilibili 页面失活时会取消相关请求，收到明确拒绝或限流信号后停止继续尝试。缓存复用仍可能触发访问检查。
- **Analysis、Chapters 和 Ask**　可用自己配置的兼容 AI 服务生成总结、要点与章节，结合字幕和已有分析继续提问。请对照原文核实回答和时间戳。
- **AI 授权**　首次使用需明确同意，包括查询模型和测试连接。同意后请重新发起操作。可从设置撤回，停止正在进行的 AI 任务和后续请求。已经发送给第三方的数据无法收回。
- **Records 与导出**　字幕、缓存、历史、书签和笔记保存在本机。关闭 AI 后仍可阅读、搜索和导出已有记录。支持 Markdown 和 JSON，请妥善保管导出的内容。

### 安装与升级

下载发行附件 `Video-Summary-Assistant-v1.2.0-chromium.zip`，核对 `SHA256SUMS.txt`，解压后在扩展管理页选择「加载已解压的扩展程序」。升级前备份记录，单独保存密钥。更新原目录、重新加载扩展并刷新视频页。扩展管理页显示的内部版本为 `2026.12.16`。

### 使用边界

这是独立开发的工具，与 YouTube、Bilibili 或 AI 服务商没有官方合作关系，未获其官方授权、认证或背书。本版本未进行真实平台认证。平台接口可能变化，字幕可用性受视频、地区、账号及登录状态影响。没有可用字幕时可导入本地文件，本版不提供语音转写。

请遵守适用的平台规则，确认有权读取、保存、导出内容和向第三方发送数据。页面观察可能自动请求视频元数据。AI 服务由你选择，字幕、问题和部分历史可能发送至配置地址。请核对服务及其上游的费用、留存、训练复用和处理地区。

[安装说明](INSTALL.md) · [隐私说明](PRIVACY.md) · [AI 使用须知](docs/ai-usage-notice.md)

## English

**Open a transcript without a video.** Preview and save an SRT or WebVTT file as a standalone document in the side panel. Search it, jump to a passage and revisit it later. You can also attach the file to a video or a specific Bilibili part and select timestamps to seek in the player.

- **Platform captions** — Read available YouTube and Bilibili captions. Changing videos or parts isolates stale results. Bilibili requests are cancelled when the page becomes inactive. Explicit denials and rate limits stop further attempts in the request chain. Cached captions may still require access checks.
- **Analysis, Chapters and Ask** — Choose a compatible AI provider to generate summaries, key points and chapters, then ask follow-up questions using the transcript and previous analysis. Check answers and timestamps against the original.
- **AI consent** — Explicit consent is required before first use, including model discovery and connection tests. Start a new action after accepting. Withdrawal in settings cancels active AI tasks and blocks further requests. Data already sent to a third party cannot be recalled.
- **Records and export** — Captions, caches, history, bookmarks and notes stay in local storage. Read, search and export existing records even with AI disabled. Protect your Markdown and JSON exports.

### Install or upgrade

Download `Video-Summary-Assistant-v1.2.0-chromium.zip` from the release assets, verify it against `SHA256SUMS.txt`, extract it and choose **Load unpacked** in extension management. Before upgrading, back up your records and store keys separately. Replace the files in the same folder, reload the extension and refresh video tabs. The browser displays internal version `2026.12.16`.

### Limits and third parties

This independently developed tool has no official partnership, authorization, certification or endorsement from YouTube, Bilibili or AI providers. This version has not undergone live platform certification. Interfaces may change. Availability depends on the video, region, account and session. When captions are missing, import a local file. Speech transcription is not included.

Follow applicable platform rules and check your rights to access, store, export and send content to third parties. Page observation may fetch video metadata automatically. You select the AI service. Requests may include transcripts, questions and conversation history. Review costs, retention, training reuse and processing regions with the service and its upstream providers.

[Installation](INSTALL.md) · [Privacy](PRIVACY.md) · [AI usage notice](docs/ai-usage-notice.md)
