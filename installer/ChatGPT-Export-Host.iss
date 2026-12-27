#define HostVersion "1.2.1"
#define HostName "local.chatgpt_export_downloader"
#define AddonId "chatgpt-export-downloader@local-tools.example"

[Setup]
AppId=ChatGPTExportDownloader.NativeHost
AppName={cm:HostAppName}
VersionInfoDescription=ChatGPT Export Downloader - Windows component Setup
VersionInfoProductName=ChatGPT Export Downloader - Windows component
AppVersion={#HostVersion}
AppPublisher=Tobias004
DefaultDirName={localappdata}\ChatGPTExportDownloader
DisableDirPage=yes
UsePreviousAppDir=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
SetupArchitecture=x64
OutputDir=..\dist
OutputBaseFilename=ChatGPT-Export-Host-Setup
UninstallDisplayIcon={app}\ChatGPTExportHost.exe
CloseApplications=no
RestartApplications=no
SetupMutex=Local\ChatGPTExportDownloader.Maintenance
WizardStyle=modern
LanguageDetectionMethod=uilanguage
ShowLanguageDialog=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "german"; MessagesFile: "compiler:Languages\German.isl"

[CustomMessages]
english.HostAppName=ChatGPT Export Downloader - Windows component
german.HostAppName=ChatGPT Export Downloader - Windows-Komponente
english.HostBusy=The Windows component is still in use. Stop any running downloads and try again.
german.HostBusy=Die Windows-Komponente wird noch verwendet. Beende laufende Downloads und versuche es erneut.
english.MaintenanceBusy=Another installation or uninstallation is already in progress.
german.MaintenanceBusy=Ein anderer Installationsvorgang läuft bereits.
english.ManifestWriteFailed=The Firefox manifest could not be written.
german.ManifestWriteFailed=Das Firefox-Manifest konnte nicht geschrieben werden.

[Files]
Source: "..\dist\ChatGPTExportHost.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion

[Registry]
Root: HKCU; Subkey: "Software\Mozilla\NativeMessagingHosts\{#HostName}"; ValueType: string; ValueData: "{app}\{#HostName}.json"; Flags: uninsdeletevalue uninsdeletekeyifempty

[UninstallDelete]
Type: files; Name: "{app}\{#HostName}.json"

[Code]
const
  HostMutex = 'Local\ChatGPTExportDownloader.Host';
  MaintenanceMutex = 'Local\ChatGPTExportDownloader.Maintenance';

function OpenFileForWrite(FileName: String; Access, Share, Security, Disposition,
    Flags, Template: LongWord): THandle;
  external 'CreateFileW@kernel32.dll stdcall';
function CreateMaintenanceMutex(Security: LongWord; InitialOwner: Boolean; Name: String): THandle;
  external 'CreateMutexW@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';

var
  UninstallMutex: THandle;

function HostIsBusy(): Boolean;
var
  Path: String;
  Handle: THandle;
begin
  Result := True;
  if CheckForMutexes(HostMutex) then exit;
  Path := ExpandConstant('{localappdata}\ChatGPTExportDownloader\ChatGPTExportHost.exe');
  if FileExists(Path) then
  begin
    { Covers older hosts that did not publish the mutex. }
    Handle := OpenFileForWrite(Path, $40000000, 0, 0, 3, 0, 0);
    if Handle = THandle(-1) then exit;
    CloseHandle(Handle);
  end;
  Result := False;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if HostIsBusy() then Result := CustomMessage('HostBusy');
end;

function InitializeUninstall(): Boolean;
var
  Attempt: Integer;
begin
  Result := False;
  if CheckForMutexes(MaintenanceMutex) then
  begin
    SuppressibleMsgBox(CustomMessage('MaintenanceBusy'), mbInformation, MB_OK, IDOK);
    exit;
  end;
  UninstallMutex := CreateMaintenanceMutex(0, False, MaintenanceMutex);
  if UninstallMutex = 0 then exit;
  for Attempt := 1 to 25 do
  begin
    if not HostIsBusy() then
    begin
      Result := True;
      exit;
    end;
    Sleep(200);
  end;
  SuppressibleMsgBox(CustomMessage('HostBusy'), mbInformation, MB_OK, IDOK);
end;

procedure DeinitializeUninstall();
begin
  if UninstallMutex <> 0 then CloseHandle(UninstallMutex);
end;

procedure CurStepChanged(Step: TSetupStep);
var
  Path, Manifest: String;
  Lines: TArrayOfString;
begin
  if Step <> ssPostInstall then exit;
  Path := ExpandConstant('{app}');
  Manifest := '{"name":"{#HostName}","description":"Windows Native Host for ChatGPT Export Downloader",' +
    '"path":"' + Path + '\ChatGPTExportHost.exe","type":"stdio","allowed_extensions":["{#AddonId}"]}';
  StringChangeEx(Manifest, '\', '\\', True);
  { UTF-8 keeps non-ASCII Windows user profile names intact. }
  SetArrayLength(Lines, 1);
  Lines[0] := Manifest;
  if not SaveStringsToUTF8FileWithoutBOM(Path + '\{#HostName}.json', Lines, False) then
    RaiseException(CustomMessage('ManifestWriteFailed'));
end;
