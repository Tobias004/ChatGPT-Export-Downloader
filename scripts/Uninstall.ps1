[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Der Native Host wird unter Windows deinstalliert.' }
if (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ChatGPTExportDownloader.NativeHost_is1') {
    throw 'Diese Installation wird von Inno Setup verwaltet. Verwende unter Windows „Installierte Apps“.'
}

$app = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ChatGPTExportDownloader'
$exe = Join-Path $app 'ChatGPTExportHost.exe'
if ([IO.File]::Exists($exe)) {
    try {
        $check = [IO.File]::Open($exe, [IO.FileMode]::Open, [IO.FileAccess]::Write, [IO.FileShare]::None)
        $check.Dispose()
    } catch { throw 'Die Windows-Komponente wird noch verwendet. Beende laufende Downloads und versuche es erneut.' }
}
$hostName = 'local.chatgpt_export_downloader'
$manifestName = $hostName + '.json'
$manifestPath = Join-Path $app $manifestName
$key = 'Software\Mozilla\NativeMessagingHosts\' + $hostName
$registration = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($key)
if ($null -ne $registration) {
    try { $installedPath = $registration.GetValue('') } finally { $registration.Dispose() }
    if ($installedPath -eq $manifestPath) {
        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($key, $false)
    }
}
if ([IO.Directory]::Exists($app)) {
    foreach ($file in 'ChatGPTExportHost.exe', $manifestName) {
        [IO.File]::Delete((Join-Path $app $file))
    }
    if ([IO.Directory]::GetFileSystemEntries($app).Length -eq 0) {
        [IO.Directory]::Delete($app)
    }
}
Write-Output 'Native Host deinstalliert.'
