# Mozilla Add-ons review guide

**Reviewed implementation:** Firefox extension 1.3.1, Windows Native Host 1.2.0, from [main at the audit baseline](https://github.com/Tobias004/ChatGPT-Export-Downloader/tree/b459f67c90939f8e697f40ba2ceaa570ee49ab0f). The notes below describe this implementation and identify work to resolve before submitting it.

## Purpose and workflow

ChatGPT Export Downloader is an independent Firefox extension for downloading an archive from an official ChatGPT data export. The Windows companion retrieves the archive in retryable HTTP byte ranges, saves partial progress locally and verifies ZIP integrity before publishing the finished file. The extension provides link selection, setup controls, progress, pause, resume, cancellation and optional local diagnostic export.

The user requests a data export in ChatGPT and then pastes the original export link or selects **Download ChatGPT data export** from an eligible link's context menu. For a link to the ChatGPT export landing page, the extension uses a temporary tab in the matching Firefox cookie store. It intercepts the signed archive navigation in that tab and cancels that browser request so the companion can transfer the file. Eligible direct export links can go straight to the companion.

## Firefox permissions

| Permission | Use in this extension |
| --- | --- |
| `menus` | Adds a context-menu item to eligible export links. The URL is validated again after selection. |
| `cookies` | Gets cookies for each permitted download URL in the selected tab's Firefox cookie store, so the companion can use the existing session. |
| `nativeMessaging` | Connects Firefox to the local download companion and provides its status and maintenance commands. |
| `storage` | Remembers the destination folder and filename in `storage.local`. |
| `downloads` | Starts the Windows installer download at the user's request and monitors that specific Firefox download ID for completion or interruption. |
| `webRequest` | Observes the signed GET navigation to `chatgpt.com/backend-api/estuary/content` in the temporary resolver tab. |
| `webRequestBlocking` | Cancels that navigation so the archive is transferred once by the companion. The temporary listener is removed when resolution finishes or fails. |
| `https://chatgpt.com/*` | Supports the current export landing page and signed export endpoints, the scoped request listener and cookie lookup. |
| `https://chat.openai.com/*` | Supports legacy export endpoints and the associated cookie lookup. |
| `https://files.oaiusercontent.com/*` | Supports eligible signed archives and allowed file redirects, with destination-specific cookies. |
| `https://persistent.oaistatic.com/*` | Supports eligible signed archives and allowed file redirects, with destination-specific cookies. |

The extension declares no GitHub host permission. There are no content scripts. For implementation details, see `extension/manifest.json`, `extension/policy.js`, `extension/resolve-export.js`, `extension/background.js` and `extension/host-management.js`.

## Windows component, installer and data handling

The companion runs on Windows 11 with .NET Framework 4.8 or later and the Windows-provided `curl.exe`. The current Inno installer targets x64 and also supports Windows 11 ARM64 through x64 emulation as documented by the project. Firefox reads the per-user Native Messaging registration at `HKCU\Software\Mozilla\NativeMessagingHosts\local.chatgpt_export_downloader`. The corresponding native manifest uses `stdio` and authorizes `chatgpt-export-downloader@local-tools.example`. Firefox does not install registered native hosts from the XPI. [MDN Native Messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) · [MDN native manifests](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_manifests)

The host exchanges length-prefixed UTF-8 JSON with Firefox over standard input and output. A version probe reports compatibility and, when available, the default Downloads folder and uninstall capability. A download command includes the validated signed URL, chosen folder and filename, and Firefox user agent. The host asks for cookies separately for the current permitted URL. Progress, diagnostics and the final outcome are returned to Firefox. Commands are handled by a fixed message switch. The uninstall command uses the recorded Inno uninstaller in the expected installation directory, validates the path, and accepts no command-line string from Firefox. The UI confirms before sending it, and the host checks for an active download.

When the user selects **Download Windows component** or **Update Windows component**, Firefox downloads the installer from a fixed HTTPS GitHub Releases URL. The extension tracks the resulting download and asks the user to run it separately. The executable is outside the XPI. The current installer is unsigned and can trigger SmartScreen. The URL follows GitHub's latest release and redirect behavior. The extension does not pin or verify a release checksum before download or execution. Release checksums are available for a manual comparison. [Installer URL](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Host-Setup.exe) · [Release files and checksums](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases)

Both the Firefox code and the host validate export targets. The host limits production requests to HTTPS on the supported domains, checks redirect targets, and requests a fresh cookie header for each hop. Cookie filtering uses the chosen Firefox store, domain, path, secure flag and isolation information. It excludes partitioned cookies and does not forward the previous host's cookie header to a new host. The host supplies the URL and headers to `curl.exe` through a private process pipe, outside the process command line, and discards curl's standard error. Signed URLs and cookies are absent from the download checkpoint and diagnostic event schema. The ZIP is streamed from the export server to the selected local destination, outside the Native Messaging channel. [Privacy policy](PRIVACY.md)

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
4. Verify that progress advances and the ZIP is produced. Where the server provides enough data to test interruption, pause or interrupt the transfer, then resume with the same destination filename. After a Firefox restart, reload a temporary installation and provide a valid link for the same export. Safe resumption across runs requires a matching resource, total size and strong ETag. Check that the ZIP opens after completion and that the optional diagnostic export omits credentials and URLs.
5. Stop active downloads and remove the extension in `about:addons` or `about:debugging` for a temporary install. Remove the companion through the confirmed uninstall control in the popup before removing the extension, or through **Windows Settings → Apps → Installed apps**. Use `.\scripts\Uninstall.ps1` for a matching script-based installation. Export archives and partial files are left in the destination folder.

For tests without a ChatGPT account, use the existing fixtures from the repository root

```text
node tests/test_extension.js
python tests/test_download.py -v
```

- The JavaScript test runs on Node.js. Use a supported release such as Node.js 22 LTS. It provides simulated Firefox APIs, test cookies and URLs. It covers German, English and the English fallback for a French UI, allowed URLs, cookie scoping, temporary-tab interception, native host states, installer and uninstall responses, and diagnostic redaction.
- The Python suite uses Python 3.9 or newer, the .NET 8 SDK and curl. It builds `tests/FixtureHost.csproj` and runs it against a synthetic ZIP and HTTP server bound to `127.0.0.1`. The fixture build enables a test-only loopback path. It exercises real range transfers, retry and resume, malformed responses, redirects, cancel, pause and ZIP integrity. On Linux, use `python3 tests/test_download.py -v`. Use `--dotnet PATH` if needed.

These tests need no ChatGPT account, real cookies or valid export links. They do not establish that the user's account can retrieve an export, that the companion starts correctly from Firefox on Windows, or that its uninstall dialog survives Firefox closing the native connection.

## AMO policy check and items to resolve

### Binding requirements

- **Listing and user consent.** Explain up front that this is a Windows-only download workflow with a separately installed executable, that it uses existing Firefox session cookies and signed links, and that data passes to the local companion. Provide the privacy policy in the listing. Mozilla applies its data rules to Native Messaging and requires accurate taxonomy declarations for Firefox's built-in consent. A click to start the export does not qualify as implicit consent for transmitting cookies. The current Firefox desktop minimum of 140 supports the built-in system. [Add-on Policies §§1, 4 and 6](https://extensionworkshop.com/documentation/publish/add-on-policies/) · [Firefox data consent and taxonomy](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) · [Firefox Add-on Distribution Agreement](https://extensionworkshop.com/documentation/publish/firefox-add-on-distribution-agreement/)
- **Required by the policy assessment before submission — private browsing.** The current manifest can be granted private-window access. Popup state and destination settings are shared, and starting a job writes `storage.local` and can create permanent files or checkpoints from that job. Section 6.3 prohibits storing private browsing data. The simplest proposed change is `"incognito": "not_allowed"`. Keeping private-window support would first require a design that keeps data from those sessions out of shared state and persistent storage and a review of how that design treats explicit export files. [Add-on Policies §6.3](https://extensionworkshop.com/documentation/publish/add-on-policies/#additional-privacy-protocols) · [MDN incognito manifest key](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/incognito)
- **Resolve before submission — data declarations and minimization.** The manifest contains required `authenticationInfo` and `websiteContent`. These cover the authentication use of session cookies and the handling of page links, cookies and request data. Treat the observed signed navigation URL sent to the host conservatively as `browsingActivity` as well, or get Mozilla's confirmation that `websiteContent` alone covers this export URL. The current implementation also sends `navigator.userAgent` to the host, which forwards it to the server. Mozilla's taxonomy lists browser information under `technicalAndInteraction` and permits that category only as optional. Establish whether the workflow works with a fixed, non-user-specific client user agent and prefer removing the Firefox user-agent handoff if confirmed. If retaining the current handoff, resolve the treatment with Mozilla before submission and make any technical-data transmission consent genuinely optional. The destination path and filename go to the local host to save the file. They can incidentally contain identifiers, so disclose them and confirm the categorization if Mozilla considers them identifying data. The host directly receives and locally verifies an opaque archive that can contain personal communications. The extension does not send its chat payload through Native Messaging or to another recipient. Confirm with Mozilla whether this local native handling warrants `personalCommunications` or another category in its taxonomy. The declarations are therefore syntactically valid but completeness cannot yet be certified. [Mozilla data taxonomy](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/#taxonomy) · [MDN manifest fields](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings#data_collection_permissions)
- **Reviewability and test access.** Mozilla requires test information and test credentials where an account is needed for reviewer testing. Arrange a compliant reviewer-access plan with AMO before submission, using its nonpublic review channel and a dedicated account with a valid test export if permitted. Keep secrets out of the repository, listing and public issues. If credentials or an export cannot be supplied safely, agree on a reviewer-approved alternative. The account-free fixtures supplement this step. The XPI ships readable source, so the extra source-upload rule for generated or unreadable extension code is not triggered by its packaging alone. The Windows companion is external and compiled, so supply matching native and installer sources and reproducible build instructions through the review process and respond to requests for further evidence. [Add-on Policies §3](https://extensionworkshop.com/documentation/publish/add-on-policies/#submission-guidelines) · [Mozilla source submission](https://extensionworkshop.com/documentation/publish/source-code-submission/)
- **External software.** The add-on itself must remain self-contained, use necessary permissions and secure remote transport, and keep the companion's behavior within Mozilla's policy scope. Mozilla disallows listings whose sole purpose is launching or installing an external application. This extension also performs the browser-side export-link resolution, session integration and download control. Disclose the companion and user-initiated GitHub download, and let Mozilla assess this arrangement. The reviewed documentation requires Mozilla signing for the Firefox extension. It does not specify a blanket Windows Authenticode requirement for a separate companion installer. [Add-on Policies §§2, 4, 6 and 8](https://extensionworkshop.com/documentation/publish/add-on-policies/) · [Mozilla signing and distribution](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)

### Recommendations and compatibility checks

- Give reviewers the exact release, asset and matching source revision, with the SHA-256 checksum. A version-specific installer link in reviewer notes helps because the in-product `latest` URL is mutable. Make the Windows-only dependency clear before users install.
- Test the full setup and uninstall flows on actual Windows 11 with Firefox. MDN documents that on Windows Firefox may terminate the native host's job and its children when cleaning up the connection. The current host starts the Inno uninstaller via `Process.Start`, with no explicit `CREATE_BREAKAWAY_FROM_JOB`, and the popup disconnects after the reply. Verify that the uninstall UI remains available long enough for confirmation, completion and cancellation. If it is terminated early, fix and retest that lifecycle before submission. Keep **Installed apps** as a separate user-accessible uninstall path. [MDN native process lifetime](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging#closing_the_native_app)
- Submit for Mozilla signing only after these points are resolved. Neither documentation nor local validation constitutes Mozilla approval.
