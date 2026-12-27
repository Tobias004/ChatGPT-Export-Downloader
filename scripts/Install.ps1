[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Der Native Host wird unter Windows installiert.' }

$root = Split-Path $PSScriptRoot -Parent
$sourceExe = Join-Path $root 'dist\ChatGPTExportHost.exe'
if (-not [IO.File]::Exists($sourceExe)) { & (Join-Path $PSScriptRoot 'Build.ps1') -SkipInstaller }
$app = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'ChatGPTExportDownloader'
[IO.Directory]::CreateDirectory($app) | Out-Null

$exe = Join-Path $app 'ChatGPTExportHost.exe'
[IO.File]::Copy($sourceExe, $exe, $true)

$hostName = 'local.chatgpt_export_downloader'
$manifestPath = Join-Path $app ($hostName + '.json')
$extension = Get-Content -LiteralPath (Join-Path $root 'extension\manifest.json') -Raw | ConvertFrom-Json
$manifest = @{
    name = $hostName
    description = 'Windows Native Host for ChatGPT Export Downloader'
    path = $exe
    type = 'stdio'
    allowed_extensions = @($extension.browser_specific_settings.gecko.id)
}
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), [Text.UTF8Encoding]::new($false))

$key = 'Software\Mozilla\NativeMessagingHosts\' + $hostName
# Current-user registry entries are used by both 32-bit and 64-bit Firefox.
$registration = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key)
try {
    $registration.SetValue('', $manifestPath, [Microsoft.Win32.RegistryValueKind]::String)
} finally { $registration.Dispose() }
Write-Output "Native Host installiert unter $app"
