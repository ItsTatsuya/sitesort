<p align="center">
  <img src="icons/icon-128.png" width="96" height="96" alt="SiteSort icon" />
</p>

<h1 align="center">SiteSort</h1>

<p align="center">
  <strong>Your Downloads folder, sorted by website and date — automatically.</strong><br />
  A lightweight extension for Firefox and Zen Browser.
</p>

<p align="center">
  <a href="https://github.com/ItsTatsuya/sitesort/releases/latest/download/sitesort.xpi">
    <img src="https://img.shields.io/badge/Install_for_Firefox_%2F_Zen-2563eb?style=for-the-badge&logo=firefox-browser&logoColor=white" alt="Install for Firefox / Zen" />
  </a>
  <a href="https://github.com/ItsTatsuya/sitesort/releases/latest">
    <img src="https://img.shields.io/github/v/release/ItsTatsuya/sitesort?style=for-the-badge&label=version&color=2b2a33" alt="Latest version" />
  </a>
</p>

<p align="center">
  <img src="docs/screenshots/popup.png" width="344" alt="The SiteSort popup showing the current site, its destination folder and recently sorted downloads" />
</p>

---

Every file you download lands in a folder named after the site it came from, organised by date:

```text
Downloads/
├── arxiv.org/2026/12/21/paper-2612.pdf
├── github.com/2026/12/20/release-v2.4.zip
└── reddit.com/2026/12/19/alpine-sunrise.png
```

No more scrolling through hundreds of `download (7).pdf` files to find the one you got from that one site last week.

## Install

1. Click **[Install for Firefox / Zen](https://github.com/ItsTatsuya/sitesort/releases/latest/download/sitesort.xpi)**.
2. Confirm the prompt. That's it — your next download is sorted.

SiteSort is signed by Mozilla and works in Firefox and Zen Browser 121 or newer.
If the file downloads instead of installing, open `about:addons` and drag `sitesort.xpi` onto the page.

> **Updating:** SiteSort isn't on the add-ons store yet, so it won't update itself. To upgrade, install the [latest release](https://github.com/ItsTatsuya/sitesort/releases/latest) over the old one — your settings are kept.

## What it does

**Sorts by website.** Files go into a folder for the site you downloaded from. Downloads served from a CDN (like `objects.githubusercontent.com`) are filed under the page you were on (`github.com`).

**Sorts by date.** Pick nested folders (`2026/12/21`), a single folder (`2026-12-21`), year and month, or no date at all — with numeric or named months.

**Groups by file type, if you like.** Add an `Images`, `Documents`, `Archives`, `Video`, `Audio` or `Code & Installers` folder. Every category's extensions are editable.

**Lets you choose per site.** From the toolbar popup or the settings page, give any site its own folder layout, stop sorting it, or — in **allowlist mode** — sort *only* the sites you pick. Wildcards like `*.notion.so` cover every subdomain.

**Shows you before it happens.** A live preview shows exactly where a download will go as you change settings.

**Stays out of the way.** Pause for 15 minutes, an hour or until you restart the browser. Skip tiny files below a size you choose. Choose what happens when a file already exists: rename it, overwrite it, or ask.

**Never loses a file.** If a download can't be safely re-saved into its folder — a form submission, a one-time link, or a file created by the page itself — SiteSort leaves it in your Downloads folder exactly as the browser saved it.

**Keeps to itself.** SiteSort collects no data and sends nothing anywhere. The only requests it makes are re-fetching the file you're downloading so it can save it into the right folder. Your settings stay in your browser profile; export them to a file whenever you want a backup.

## Screenshots

| Settings | Site rules |
| --- | --- |
| ![General settings with folder template presets and a live destination preview](docs/screenshots/options-general.png) | ![Site rules with allowlist mode and custom, allow and ignore rules](docs/screenshots/options-rules.png) |

| File types | Toolbar popup |
| --- | --- |
| ![File type categories with a filename tester](docs/screenshots/options-types.png) | ![Toolbar popup](docs/screenshots/popup.png) |

## Customising folders

The folder layout is a template you can edit in **Settings → General**, either by picking a preset or by combining these tokens:

| Token | Example | |
| --- | --- | --- |
| `{site}` | `docs.github.com` | Website the download came from |
| `{domain}` | `github.com` | The site without subdomains |
| `{year}` `{month}` `{day}` | `2026` `12` `21` | Download date |
| `{month_name}` | `December` | Full month name |
| `{type}` | `Archives` | File type category |
| `{ext}` | `zip` | File extension |

For example, `{type}/{site}` gives `Downloads/Archives/github.com/release-v2.4.zip`. You can also put everything under a base folder such as `Sorted`.

## Good to know

- **Files stay inside your Downloads folder.** Browsers only let extensions create subfolders there, so SiteSort can't move files elsewhere on your computer.
- **Private windows** are left alone unless you turn on *Sort Private Browsing downloads* in Settings **and** allow SiteSort to *Run in Private Windows* in `about:addons`.
- **Files made by the page itself** (for example a "Download" button that generates an image) always stay in the Downloads folder: the browser doesn't let extensions re-save them.
- **`localhost` is not sorted** by default. Remove that rule in **Site rules** if you'd like it sorted.

## Feedback

Found a bug or have an idea? [Open an issue](https://github.com/ItsTatsuya/sitesort/issues). Want to build SiteSort yourself or contribute? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
