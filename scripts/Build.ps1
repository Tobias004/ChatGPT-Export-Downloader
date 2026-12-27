[CmdletBinding()]
param([string] $InnoCompiler, [switch] $SkipInstaller)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Dieser Build verwendet den unter Windows enthaltenen .NET-Framework-Compiler.' }

$root = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $root 'dist'
[IO.Directory]::CreateDirectory($dist) | Out-Null
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
if (-not (Test-Path -LiteralPath (Join-Path $framework 'csc.exe'))) {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
}
$compiler = Join-Path $framework 'csc.exe'
$webExtensions = Join-Path $framework 'System.Web.Extensions.dll'
if (-not (Test-Path -LiteralPath $webExtensions)) {
    Add-Type -AssemblyName System.Web.Extensions
    $webExtensions = [System.Web.Script.Serialization.JavaScriptSerializer].Assembly.Location
}
if (-not (Test-Path -LiteralPath $compiler) -or -not (Test-Path -LiteralPath $webExtensions)) {
    throw 'Der .NET-Framework-Compiler oder System.Web.Extensions.dll fehlt.'
}
$hostExe = Join-Path $dist 'ChatGPTExportHost.exe'
Add-Type -AssemblyName System.IO.Compression
$compression = [IO.Compression.ZipArchive].Assembly.Location
$sources = @('NativeHost.cs', 'Installation.cs', 'ExportDownload.cs', 'DownloadSupport.cs', 'WindowsJob.cs') |
    ForEach-Object { Join-Path $root ('native\' + $_) }
& $compiler /nologo /target:exe /platform:anycpu /optimize+ /codepage:65001 "/reference:$webExtensions" "/reference:$compression" "/out:$hostExe" @sources
if ($LASTEXITCODE -ne 0) { throw 'Der Native Host konnte nicht gebaut werden.' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$xpi = Join-Path $dist 'ChatGPT-Export-Downloader.xpi'
if ([IO.File]::Exists($xpi)) { [IO.File]::Delete($xpi) }
$extensionRoot = Join-Path $root 'extension'
$archive = [IO.Compression.ZipFile]::Open($xpi, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in (Get-ChildItem -LiteralPath $extensionRoot -Recurse -File -Force)) {
        $entryName = $file.FullName.Substring($extensionRoot.Length + 1).Replace('\', '/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, $file.FullName, $entryName
        ) | Out-Null
    }

    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $archive, (Join-Path $root 'LICENSE'), 'LICENSE'
    ) | Out-Null
} finally {
    $archive.Dispose()
}
if (-not $SkipInstaller) {
    if (-not $InnoCompiler) {
        $command = Get-Command ISCC.exe -ErrorAction SilentlyContinue
        $InnoCompiler = if ($command) { $command.Source } else {
            Join-Path $env:ProgramFiles 'Inno Setup 7\ISCC.exe'
        }
    }
    if (-not (Test-Path -LiteralPath $InnoCompiler -PathType Leaf)) {
        throw 'Inno Setup 7 fehlt. Installiere Inno Setup oder gib -InnoCompiler an.'
    }
    & $InnoCompiler (Join-Path $root 'installer\ChatGPT-Export-Host.iss')
    if ($LASTEXITCODE -ne 0) { throw 'Der Windows-Installer konnte nicht gebaut werden.' }
    $name = 'ChatGPT-Export-Host-Setup.exe'
    $hash = (Get-FileHash -LiteralPath (Join-Path $dist $name) -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText((Join-Path $dist "$name.sha256"), "$hash  $name" + [Environment]::NewLine)
}
Write-Output "Build erstellt unter $dist"
