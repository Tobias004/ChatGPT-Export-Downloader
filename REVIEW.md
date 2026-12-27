# Mozilla Add-ons review guide

This guide describes the Firefox extension and its Windows Native Host as prepared for AMO review.

## Purpose and workflow

ChatGPT Export Downloader is an independent Firefox extension for downloading an archive from an official ChatGPT data export. The Windows companion retrieves the archive in retryable HTTP byte ranges, saves partial progress locally and verifies ZIP integrity before publishing the finished file. The extension provides link selection, setup controls, progress, pause, resume, cancellation and optional local diagnostic export.

The user requests a data export in ChatGPT and then pastes the original export link or selects **Download ChatGPT data export** from an eligible link's context menu. For a link to the ChatGPT export landing page, the extension uses a temporary tab in the matching Firefox cookie store. It intercepts the signed archive navigation in that tab and cancels that browser request so the companion can transfer the file. Eligible direct export links can go straight to the companion.

## Firefox permissions

| Permission | Use in this extension |
| --- | --- |
| `menus` | Adds a context-menu item to eligible export links. The URL is validated again after selection. |
| `cookies` | Gets cookies for each permitted download URL in the selected tab's Firefox cookie store, so the companion can use the existing session. |
| `nativeMessaging` | Connects Firefox to the local download companion and provides host status and download control. |
| `storage` | Remembers the destination folder and filename in `storage.local`. |
| `downloads` | Starts the Windows installer download at the user's request and monitors that specific Firefox download ID for completion or interruption. |
| `webRequest` | Observes the signed GET navigation to `chatgpt.com/backend-api/estuary/content` in the temporary resolver tab. |
| `webRequestBlocking` | Cancels that navigation so the archive is transferred once by the companion. The temporary listener is removed when resolution finishes or fails. |
| `https://chatgpt.com/*` | Supports the current export landing page and signed export endpoints, the scoped request listener and cookie lookup. |
| `https://chat.openai.com/*` | Supports legacy export endpoints and the associated cookie lookup. |
| `https://files.oaiusercontent.com/*` | Supports eligible signed archives and allowed file redirects, with destination-specific cookies. |
| `https://persistent.oaistatic.com/*` | Supports eligible signed archives and allowed file redirects, with destination-specific cookies. |

The extension targets desktop Firefox on Windows. The manifest omits `gecko_android`, which is required to make an extension available on Android. The extension declares no GitHub host permission. There are no content scripts. For implementation details, see `extension/manifest.json`, `extension/policy.js`, `extension/resolve-export.js`, `extension/background.js` and `extension/host-management.js`.

## Windows component, installer and data handling

The companion runs on Windows 11 with .NET Framework 4.8 or later and the Windows-provided `curl.exe`. The current Inno installer targets x64 and also supports Windows 11 ARM64 through x64 emulation as documented by the project. Firefox reads the per-user Native Messaging registration at `HKCU\Software\Mozilla\NativeMessagingHosts\local.chatgpt_export_downloader`. The corresponding native manifest uses `stdio` and authorizes `chatgpt-export-downloader@local-tools.example`. Firefox does not install registered native hosts from the XPI. [MDN Native Messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) · [MDN native manifests](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_manifests)

The host exchanges length-prefixed UTF-8 JSON with Firefox over standard input and output. A version probe reports compatibility and, when available, the default Downloads folder. A download command includes the validated signed URL, chosen folder and filename, and the fixed client identifier `ChatGPTExportDownloader/1.0` in the existing `userAgent` field. The host forwards that identifier to the permitted export servers through curl. It identifies the downloader and carries no Firefox version, operating system or user information. The message format supports existing compatible hosts, including the 1.1.0 legacy probe and protocol 1 hosts. The host asks for cookies separately for the current permitted URL. Progress, diagnostics and the final outcome are returned to Firefox. Commands are handled by a fixed message switch.

When the user selects **Download Windows component** or **Update Windows component**, Firefox downloads the installer from a fixed HTTPS GitHub Releases URL. The extension tracks the resulting download and asks the user to run it separately. The executable is outside the XPI. The current installer is unsigned and can trigger SmartScreen. The URL follows GitHub's latest release and redirect behavior. The extension does not pin or verify a release checksum before download or execution. Release checksums are available for a manual comparison. [Installer URL](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Host-Setup.exe) · [Release files and checksums](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases)

Both the Firefox code and the host validate export targets. The host limits production requests to HTTPS on the supported domains, checks redirect targets, and requests a fresh cookie header for each hop. Cookie filtering uses the chosen Firefox store, domain, path, secure flag and isolation information. It excludes partitioned cookies and does not forward the previous host's cookie header to a new host. The host supplies the URL and headers to `curl.exe` through a private process pipe, outside the process command line, and discards curl's standard error. Signed URLs and cookies are absent from the download checkpoint and diagnostic event schema. The host streams the ZIP from the export server to the selected local destination and reads archive entries to verify their checksums. The export includes chat history. Archive contents stay on the computer and are outside the Native Messaging channel. [Privacy policy](PRIVACY.md)

## Reproduce the build

Use the exact source revision corresponding to the XPI and companion under review, including the repository's `LICENSE`. Production requirements are Windows 11, Windows PowerShell 5.1, the Windows .NET Framework 4.8 or later C# compiler, and Inno Setup 7. The release installer was built using Inno Setup 7.1.1. The host uses the Windows-provided `curl.exe` at runtime. There is no npm restore, generated JavaScript or third-party JavaScript dependency. [Inno Setup downloads](https://jrsoftware.org/isdl.php) · [Microsoft .NET Framework installation guidance](https://learn.microsoft.com/en-us/dotnet/framework/install/)

From the repository root in Windows PowerShell, run

```powershell
.\scripts\Build.ps1
```

If `ISCC.exe` is outside the usual install path and the command search path, use

```powershell
.\scripts\Build.ps1 -InnoCompiler 'C:\Program Files\Inno Setup 7\ISCC.exe'
```

The build produces `dist/ChatGPTExportHost.exe`, `dist/ChatGPT-Export-Downloader.xpi`, `dist/ChatGPT-Export-Host-Setup.exe` and an installer checksum file. The XPI contains the readable files under `extension/` at the archive root and the root `LICENSE`. The installer is built from `installer/ChatGPT-Export-Host.iss` and contains the host binary and license. Use `-SkipInstaller` to build the host and XPI without Inno Setup.

A reviewer on Linux or macOS can inspect or temporarily load `extension/manifest.json` directly, or package an unsigned review XPI with Python 3, for example

```sh
python3 - <<'PY'
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

output = Path("dist")
output.mkdir(exist_ok=True)
root = Path("extension")
with ZipFile(output / "ChatGPT-Export-Downloader.xpi", "w", ZIP_DEFLATED) as archive:
    for path in sorted(root.rglob("*")):
        if path.is_file():
            archive.write(path, path.relative_to(root).as_posix())
    archive.write("LICENSE", "LICENSE")
PY
```

This reproduces the XPI file contents. ZIP container metadata can differ. The app code remains readable and the Windows host integration still requires Windows. Provide reviewers with the matching repository revision and relevant installer and native sources when submitting.

## Install, test and remove

1. Use Firefox desktop 140 or newer on Windows 11. For the current unsigned XPI, visit `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the XPI or `extension/manifest.json`. Temporary installation is for development and review. A regular Firefox release-channel distribution requires Mozilla signing. [Mozilla signing and distribution](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)
2. Open the toolbar popup. Choose **Download Windows component** and manually run the downloaded installer, or run the installer built from the same revision. Then choose **Recheck installation**. For a local developer install, build the host and run `.\scripts\Install.ps1`. The installer uses the current user's local application data and registry, without administrator rights.
3. For an end-to-end test, sign into a regular ChatGPT account in Firefox and request an official export under **Settings → Data Controls → Export Data**. Use the complete link from the export email in the Firefox profile and container with the matching signed-in session. Paste it in the extension and save to a writable local folder. A genuine end-to-end test requires a valid, unexpired export link. Do not copy tokens or account details into review documentation. [OpenAI data-export instructions](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)
4. Verify that the resolver hands off the signed URL and that authenticated range requests and any redirects succeed with `ChatGPTExportDownloader/1.0`. Verify that progress advances and the ZIP is produced. Repeat a download with an already installed compatible Native Host to check the upgrade path. Where the server provides enough data to test interruption, pause or interrupt the transfer, then resume with the same destination filename. After a Firefox restart, reload a temporary installation and provide a valid link for the same export. Safe resumption across runs requires a matching resource, total size and strong ETag. Check that the ZIP opens after completion and that the optional diagnostic export omits credentials and URLs.
5. Stop active downloads and remove the extension in `about:addons` or `about:debugging` for a temporary install. Remove the companion through **Windows Settings → Apps → Installed apps**. Use `.\scripts\Uninstall.ps1` for a matching script-based installation. Export archives and partial files are left in the destination folder.

For tests without a ChatGPT account, use the existing fixtures from the repository root

```text
node tests/test_extension.js
python tests/test_download.py -v
```

- The JavaScript test runs on Node.js. Use a supported release such as Node.js 22 LTS. It provides simulated Firefox APIs, test cookies and URLs. It covers German, English and the English fallback for a French UI, allowed URLs, cookie scoping, temporary-tab interception, native host states, installer download responses, the fixed user agent with older hosts, rejection of private context-menu events and diagnostic redaction.
- The Python suite uses Python 3.9 or newer, the .NET 8 SDK and curl. It builds `tests/FixtureHost.csproj` and runs it against a synthetic ZIP and HTTP server bound to `127.0.0.1`. The fixture build enables a test-only loopback path. It exercises real range transfers with the fixed user agent, retry and resume, malformed responses, redirects, cancel, pause and ZIP integrity. On Linux, use `python3 tests/test_download.py -v`. Use `--dotnet PATH` if needed.

The fixtures run without credentials or valid export links. On Windows, test the real workflow with a signed-in Firefox session and a valid ChatGPT export link. This verifies account access, the export server's acceptance of the fixed user agent through Windows curl, signed URL interception, cookies and redirects, ZIP completion, and resume where the server supports it. Exercise the same path with an existing Native Host and a host built from the matching source. Windows checks that can use a test profile without an export include installer registration and removal, launching the host from Firefox, and Firefox's private-window restriction.

## AMO preparation

### Implemented in the source

- **Private browsing.** The manifest sets `"incognito": "not_allowed"`, so Firefox disables private-window access. The context-menu handler also rejects private tab events before changing download state. [Add-on Policies §6.3](https://extensionworkshop.com/documentation/publish/add-on-policies/#additional-privacy-protocols) · [MDN incognito manifest key](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/incognito)
- **Data minimization.** The start message uses a fixed client identifier. Firefox may still send its ordinary browser headers when loading the ChatGPT landing page as normal navigation. The fixed identifier contains no browser or device data. Download diagnostics stay local and users can save them as a file. [Add-on Policies §6](https://extensionworkshop.com/documentation/publish/add-on-policies/)
- **Required data categories.** Firefox desktop 140 or later provides the built-in consent flow. `authenticationInfo` covers the session credentials and signed authorization used for the requested download. `websiteContent` covers export links, scoped cookies, and request information. `browsingActivity` covers the specific signed navigation URL observed in the temporary Firefox tab and passed to the companion as part of the primary function. [Add-on Policies §6](https://extensionworkshop.com/documentation/publish/add-on-policies/#data-collection-and-transmission-disclosure-and-control) · [Firefox data taxonomy](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/#taxonomy)

### Before submission

- Describe the Windows-only workflow, the separately installed executable, the use of signed export links and existing Firefox session cookies, and the local Native Messaging transfer in the listing. Link the privacy policy and verify that Firefox presents the required categories on a clean profile. Acceptance in the built-in consent prompt covers these data flows. A click to start the export does not supply implicit consent for transmitting cookies. [Add-on Policies §§1, 4 and 6](https://extensionworkshop.com/documentation/publish/add-on-policies/) · [Firefox data consent testing](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/#testing)
- Complete the Windows checks above. Give reviewers the exact release files, checksums and matching source revision, including native and installer sources. Use a version-specific installer link in the reviewer notes because the in-product `latest` URL is mutable. Provide review instructions and arrange a way for AMO to test a real export through its nonpublic review channel. Keep account credentials and signed URLs out of public materials. [Add-on Policies §3](https://extensionworkshop.com/documentation/publish/add-on-policies/#submission-guidelines) · [Mozilla source submission](https://extensionworkshop.com/documentation/publish/source-code-submission/)

### Mozilla review questions

- Does the companion's local integrity check of a user-requested export require `personalCommunications`? The host receives the archive directly from the export server, reads its entries locally to verify checksums, and writes the file to the selected destination. The Firefox extension passes the signed URL and session data to the host. Chat history does not pass through Firefox Native Messaging or go to a third party. The manifest omits this category pending Mozilla's interpretation of §6 for this data path. [Add-on Policies §6](https://extensionworkshop.com/documentation/publish/add-on-policies/#data-collection-and-transmission-disclosure-and-control) · [Firefox data taxonomy](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/#taxonomy) · [ChatGPT export contents](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)

- Confirm whether the taxonomy requires another category for incidental identifiers in the user-selected local destination or for account metadata embedded in the archive. The destination goes to the local companion for saving, and the companion verifies archive bytes without interpreting the account metadata. The manifest declares categories tied to the implemented workflow. [Firefox data taxonomy](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/#taxonomy)
- Confirm that the companion distribution and reviewer-access plan meet AMO's requirements. The extension resolves export links, scopes session cookies and controls downloads. It also offers a user-initiated download of the separate companion from GitHub. If a real test export or account cannot be shared safely, agree with Mozilla on a reviewer-approved alternative. Mozilla determines listing and signing eligibility. [Add-on Policies §§2, 3, 4 and 8](https://extensionworkshop.com/documentation/publish/add-on-policies/) · [Mozilla signing and distribution](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)
