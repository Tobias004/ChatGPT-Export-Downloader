# ChatGPT Export Downloader

Large ChatGPT data exports can fail when internet providers or unstable connections interrupt long, unsegmented downloads. Instead of starting from scratch, this Firefox extension downloads the archive in smaller blocks, automatically retries failed transfers and resumes interrupted downloads.

- Resume downloads even after restarting Firefox or Windows.
- Verify ZIP integrity before completing the download.
- Use your existing Firefox session. No telemetry.

[Privacy policy / Datenschutzerklärung](PRIVACY.md) · [Mozilla reviewer guide](REVIEW.md)

## Installation

Requires Windows 11 and Firefox 140 or later. Use a regular Firefox window for exports.

**The extension is currently unsigned. Mozilla signing is pending.**

1. Download the XPI from [GitHub Releases](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases).
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on** and select the downloaded XPI.
4. Open the extension using the puzzle-piece icon in the Firefox toolbar.
5. Download and run the Windows component offered by the extension, then recheck the installation. No administrator rights are required.

Temporary add-ons must be loaded again after restarting Firefox. Installed extensions can generally be managed under **Menu → Add-ons and themes → Extensions** (`about:addons`, Ctrl+Shift+A).

The Windows installer is currently unsigned and may trigger a SmartScreen warning.

## Usage

Sign in to ChatGPT in Firefox, copy the download link from your official ChatGPT export email and paste it into the extension. Select a destination and start the download.

To resume after a restart, use a valid link for the same export and the same destination filename.

## Uninstallation

Remove the Firefox extension in `about:addons`. Uninstall the Windows component through **Windows Settings → Apps → Installed apps**. For a legacy installation made with PowerShell, use the matching `scripts/Uninstall.ps1`.

## Build from source

Run `.\scripts\Build.ps1` on Windows with .NET Framework 4.8, Windows PowerShell 5.1 and Inno Setup 7.

This is an independent project, not affiliated with OpenAI.
