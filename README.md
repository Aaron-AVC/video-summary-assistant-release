# Video Summary Assistant

[简体中文](README.zh-CN.md)

Use a Chromium side panel to read, search and navigate captions on supported YouTube and Bilibili pages. Preview SRT and WebVTT files, bind them to the current video or part, or open a standalone transcript. Revisit local records and export Markdown or JSON.

Page observation, metadata requests and subtitle availability depend on platform and session conditions. Use only material you may access, keep, process and share. Check the destination before sending data. Analysis, chapters and Ask use a compatible AI service you configure. Model discovery and connection tests also require consent. Withdrawal stops further requests and leaves saved records intact. Review AI output against the original.

See [installation](INSTALL.md), [changes](RELEASE-NOTES.md), [privacy](PRIVACY.md) and [AI usage](docs/ai-usage-notice.md). [Download v1.2.0](https://github.com/Aaron-AVC/video-summary-assistant-release/releases/tag/v1.2.0) · Browser version 2026.12.16

**Public Edition · Feature frozen.** This is an independent project with no official authorization, partnership, certification or endorsement from YouTube, Bilibili or AI providers. Platform interfaces may change. Follow applicable rules and obtain the rights needed for your use.

### Build locally

Use Bun 1.2.5 with the committed lockfile. Run `bun install --frozen-lockfile` and `bun run build`. Load the resulting `build/chrome-mv3-prod` folder in your browser. For the distributed extension, use the Chromium ZIP on the release page.

[Community license](LICENSE) · [Scope](LICENSE-SCOPE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Contributions](CONTRIBUTING.md)
