# Video Summary Assistant V1.1.0

**简体中文 | English below**

Video Summary Assistant 是一款免费的、本地优先的 Chromium 浏览器扩展。它使用 YouTube 和哔哩哔哩视频已有的字幕，结合你自己配置的 AI API，将视频转化为结构化总结、可跳转的章节和可检索的本地知识记录。

## 主要功能

- 视频摘要、要点、章节及时间戳跳转；支持标准、精简和详细三种分析预设。
- 字幕搜索及 Ask Video：围绕当前视频和选中的分析继续提问。
- 本地分析历史、书签、笔记、搜索与 Markdown 导出。
- 自定义 OpenAI-compatible API 地址、模型和 API Key，支持多个 Provider 配置。
- 长视频最终总结失败时，在有效的侧边栏检查点内可仅重试最终总结阶段，避免重做已经完成的分段分析。重试可能产生额外 API 费用。
- 简体中文和英文界面。

## 安全与隐私改进

更改 API 地址并复用现有密钥时，扩展会提示你确认目标地址；将历史 Ask 对话迁移到其他服务时，会说明相关数据的发送风险。你可以确认继续或取消，已有配置无需强制重新输入密钥。聊天请求不自动跟随 HTTP 重定向，请使用最终 API Base URL。

字幕、分析、历史和笔记保存在本机。使用 AI 功能时，完成请求所需的内容会发送至你配置并授权的第三方 AI 服务。详见本 Release 随附的 `PRIVACY.md`。

## 下载与安装

1. 下载 Assets 中的 `Video-Summary-Assistant-v1.1.0-chromium.zip`（不要选择 GitHub 自动生成的 Source code 压缩包）。
2. 可使用 `SHA256SUMS.txt` 校验下载文件，然后解压到一个长期保留的目录。
3. 在 Chrome 打开 `chrome://extensions`，在 Edge 打开 `edge://extensions`。
4. 开启开发者模式，点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的解压目录。
5. 打开支持的视频页面和扩展侧边栏，在 Settings 或 Options 中配置 API Base URL、Model ID 和 API Key。

模型列表获取失败时可以手动输入 Model ID。扩展本身免费，模型服务的额度及费用由你选择的 Provider 决定。

## 适用范围

支持桌面 YouTube watch 页面和受支持的哔哩哔哩 BV 视频（包括部分多 P 视频）。需要可用字幕；没有自动语音转写、跨视频 Ask、历史字幕全文检索或云同步。字幕可用性可能受视频、地区及浏览器会话影响。本发行包需要手动安装和更新，目前不是 Chrome Web Store 或 Edge Add-ons 商店版本。

## 许可与反馈

项目自有或获授权的部分采用 Video Summary Assistant Community License 1.0（源码可获取许可），允许个人与商业使用，并对收费分发及限制已有功能访问设有条件。第三方内容保留原许可证。这不是 OSI 认可的开源许可。完整条款和第三方通知随安装包提供。

如遇问题，可通过发行仓库的 Issues 反馈。请勿公开提交 API Key、Cookie、私人字幕或完整诊断日志。

---

## English

Video Summary Assistant is a free, local-first Chromium extension that uses available captions on YouTube and Bilibili, together with your chosen AI provider, to create structured summaries, timestamp-linked chapters, and searchable local records.

### Highlights

- Summaries, key points, chapters, timestamp navigation, and Standard / Concise / Detailed analysis presets.
- Transcript search and Ask Video against the selected analysis and current video.
- Local history, bookmarks, notes, search, and Markdown export.
- Configurable OpenAI-compatible API endpoints, models, and API keys with multiple Provider Profiles.
- When the final stage of a long-video analysis fails, an eligible side-panel checkpoint lets you retry that stage without repeating completed chunk analyses. The retry may incur additional provider charges.
- English and Simplified Chinese interfaces.

### Security and privacy

When an API key would be reused at a different provider address, the extension asks you to confirm the destination. Moving an existing Ask conversation to a different provider also prompts you about the data transfer. Existing configurations do not require blanket key re-entry. Chat requests do not automatically follow HTTP redirects; configure the final API Base URL.

Transcripts, analyses, history, and notes are stored locally. AI features send the content needed for each request to the provider you configure and authorize. See the accompanying `PRIVACY.md` for details.

### Installation

1. Download `Video-Summary-Assistant-v1.1.0-chromium.zip` from the release assets, not GitHub's automatically generated source archives.
2. Optionally verify it using `SHA256SUMS.txt`, then extract it to a directory you intend to keep.
3. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
4. Enable Developer mode, choose **Load unpacked**, and select the extracted directory containing `manifest.json`.
5. Open a supported video and the extension's side panel. Configure your API Base URL, Model ID, and API key in Settings or Options.

You may enter a model ID manually if model discovery fails. The extension is free; AI usage and charges depend on your chosen provider.

### Scope and limitations

This release supports desktop YouTube watch pages and supported Bilibili BV video pages, including supported multi-part videos. Usable captions are required. Automatic speech recognition, cross-video Ask, full-history transcript search, and cloud synchronization are not included. Caption availability may vary by video, region, and browser session. Installation and updates are manual; this is not a browser-store release.

### License and feedback

Project-owned or authorized material is source-available under the Video Summary Assistant Community License 1.0, permitting personal and commercial use subject to its distribution and access conditions. Third-party material retains its respective licenses. VSA-CL is not an OSI-approved open-source license. The full terms and third-party notices accompany the package.

Report issues through the release repository's Issues page. Please do not post API keys, cookies, private transcripts, or unredacted diagnostic logs.

---

## Build and integrity / 构建与完整性

- Release version / 对外版本: `v1.1.0`
- Extension version / 扩展内部版本: `2026.8.22`
- Reviewed private engineering commit / 私有工程审查提交: `3e2d19afc61a6dfaae820fd2a901b90d201ab13a` (tree `75283da516246b23ccfb29db703446a0f6d23914`)
- Reviewed private production-build source commit / 私有生产构建源码提交: `d955c5c2392871e4ae8c2d6a209dd8189a6e0066`
- The public source snapshot is an independent initial Git commit. Its exact commit and tree are recorded in the local validation evidence and can be read from this repository with `git rev-parse HEAD` and `git rev-parse HEAD^{tree}`. This document does not contain its own commit hash.
- Official reviewed installation archive / 正式验收安装包: `Video-Summary-Assistant-v1.1.0-chromium.zip`, 1,300,806 bytes. SHA-256: `3051adaef68c47a3602e09698f459a7ba4b7230e8da9dccf25bab016be6113ae`.
- Private candidate verification recorded 1,875 automated tests passing and completed the product and isolated-Chromium smoke checks for that reviewed build. Those results belong to the private candidate.
- Independent public-source validation used Bun 1.2.5. `bun install --frozen-lockfile`, `bun run test`, `bun run typecheck`, and `bun run build` all exited successfully. The public source suite passed 1,657 tests across 120 files.
- The independent build produced all 14 expected production files. Thirteen files, including the extension code and icons, matched the official installation archive byte for byte. The only difference is Manifest `homepage_url`, updated to the public release repository. Manifest permissions, host permissions, and extension version are identical. No binary-identical rebuild is claimed.
- The original installation ZIP is preserved unchanged. The local public-source build is for source validation and does not replace it.
