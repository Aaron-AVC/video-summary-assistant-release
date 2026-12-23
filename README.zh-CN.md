# Video Summary Assistant

[English](README.md)

在 Chromium 侧栏阅读、搜索和定位受支持的 YouTube 与 Bilibili 字幕。可预览 SRT 和 WebVTT，绑定当前视频或分 P，也可独立打开文稿。记录保存在本地，可回看并导出 Markdown 或 JSON。

扩展会观察页面并可能请求元数据，字幕可用性取决于平台和当前会话。请确认有权访问、保存、处理和分享内容，发送前核对目标。Analysis、章节生成及 Ask 使用你配置的兼容 AI 服务，模型列表和连接测试也需要同意。撤回会阻止后续请求并保留本地历史。请对照原文核实 AI 输出。

参阅[安装](INSTALL.md)、[版本说明](RELEASE-NOTES.md)、[隐私说明](PRIVACY.md)及 [AI 使用须知](docs/ai-usage-notice.md)。[下载 v1.2.0](https://github.com/Aaron-AVC/video-summary-assistant-release/releases/tag/v1.2.0) · 扩展内部版本 2026.12.16

**公开版功能已冻结。** 本项目独立开发，与 YouTube、Bilibili 或 AI 服务商没有官方合作关系，未获其官方授权、认证或背书。平台接口可能变化。请遵守适用规则并确认内容使用权限。

### 本地构建

使用 Bun 1.2.5 和仓库中的锁文件，依次运行 `bun install --frozen-lockfile`、`bun run build`，然后加载 `build/chrome-mv3-prod` 目录。直接安装请使用发行页的 Chromium ZIP。

[社区许可](LICENSE) · [许可范围](LICENSE-SCOPE.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [贡献条款](CONTRIBUTING.md)
