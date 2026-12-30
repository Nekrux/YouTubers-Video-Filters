# YouTubers Video Filters

A lightweight userscript that makes browsing a YouTube channel's video and live stream archives easier. Filter the existing video grid by upload period and membership access without leaving the page.

**[Install userscript](https://raw.githubusercontent.com/Nekrux/YouTubers-Video-Filters/main/youtube-video-filters.user.js)** · [View source](youtube-video-filters.user.js)

## Features

- **Upload period:** filter by hours, days, weeks, months or years ago, or switch to estimated calendar years.
- **Access:** show all videos, public videos, or members-only videos.
- **Quick selection:** select all, clear all, invert your selection, or isolate a single period.
- **Live counters:** see how many loaded videos match the current filters.
- **Load more:** request another batch or load the archive progressively, with an option to stop.
- **Saved preferences:** filters are remembered separately for each channel and tab.
- **Catppuccin Mauve:** a collapsible interface that follows YouTube's light or dark theme (Latte or Mocha).
- **Single-page navigation:** designed to work when moving between channel pages without a full browser reload.

## Installation

1. Install [Violentmonkey](https://violentmonkey.github.io/) in your browser (the script was designed with Firefox and Violentmonkey in mind).
2. Open the [raw userscript](https://raw.githubusercontent.com/Nekrux/YouTubers-Video-Filters/main/youtube-video-filters.user.js).
3. Confirm the installation in your userscript manager. If it does not recognize the file automatically, create a new script and paste the source into its editor.
4. Reload any already-open YouTube tab once.

## Usage

Open a channel's **Videos** or **Live** tab (a URL ending in `/videos` or `/streams`). The filter panel appears automatically.

Choose an access category and a period mode, then select the periods you want to see. You can collapse the panel at any time using the close button and reopen it with **Filtri**.

The interface is currently in Italian. Upload-date and membership-label recognition supports both Italian and English.

## How it works

The script reads the metadata and membership badges already present in YouTube's video cards. It hides cards that do not match the selected filters and updates the counters as YouTube loads additional videos.

No API key, external library, or additional service is required. Filter preferences are saved locally in the browser.

The userscript matches all YouTube pages so it can handle YouTube's single-page navigation, but the filter panel is only activated on channel video and stream tabs.

## Limitations

- Calendar years are estimates when YouTube provides only relative dates. A video may match two possible years.
- Filtering hides already-loaded cards; it does not prevent YouTube from downloading or loading them.
- Counts reflect loaded video cards, not necessarily the entire channel archive.
- Members-only detection depends on YouTube's visible badges and page structure; updates to YouTube may require adjustments.

## Changelog

| Version | Changes |
| --- | --- |
| [1.1.0](https://github.com/Nekrux/YouTubers-Video-Filters/commit/c0568a95883d074989fe63b94b6b1210a18e199f) | Catppuccin Mauve redesign with improved controls, selection highlighting, counters and a visible-video progress indicator. |
| [1.0.0](https://github.com/Nekrux/YouTubers-Video-Filters/commit/6224088bc8e6408fecf4abe4dc4360a810c166d0) | Initial release: period and access filtering, saved preferences, and progressive loading. |
