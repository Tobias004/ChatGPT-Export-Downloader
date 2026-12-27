# ChatGPT Export Downloader

Eine Firefox-Erweiterung für offizielle ChatGPT-Datenexporte unter Windows 11. Sie hilft insbesondere, wenn große unsegmentierte Downloads von Browsern, Netzwerkverbindungen oder Internetprovidern unterbrochen werden: Bereits bestätigte Blöcke bleiben erhalten und der Download kann fortgesetzt werden. Firefox übergibt den ausgewählten Exportlink und die zum jeweiligen Ziel passenden Cookies an einen lokalen C#-Host. Der Host lädt die ZIP-Datei mit dem Windows-Programm curl.exe blockweise herunter und prüft das fertige Archiv. Der normale Windows-Installationsablauf verwendet den mitgelieferten Inno-Setup-Installer.

Ab Version 1.1.0 kannst du den Exportlink aus einem Mailprogramm wie Thunderbird direkt in das Firefox-Popup einfügen. Dafür genügen die bestehenden Erweiterungsberechtigungen. Die Zwischenablage wird nicht überwacht.

Version 1.2.0 unterstützt die offiziellen Links mit `/data-export/download#…`. Die Erweiterung öffnet den Originallink in einem inaktiven Firefox-Tab im selben Cookie-Container. Sobald die ChatGPT-Seite den tatsächlichen Download startet, fängt die Erweiterung diese Anfrage im betreffenden Tab ab und übergibt die vollständige signierte URL an den Native Host. Die beiden Firefox-Webanfrageberechtigungen ermöglichen das Abfangen und Stoppen dieser Anfrage.

## Download

- [Firefox-Erweiterung (.xpi)](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Downloader.xpi)
- [Windows-Installer (.exe)](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Host-Setup.exe)
- [SHA-256-Prüfsumme des Installers](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Host-Setup.exe.sha256)
- [Alle Releases](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases)

**Hinweis:** Das XPI und der Windows-Installer sind derzeit nicht signiert. Die Signierung wird nachgereicht. Bis dahin lässt sich das XPI nur temporär in Firefox laden; Windows kann eine SmartScreen-Warnung anzeigen.

## Voraussetzungen

- Windows 11 mit Firefox 140 oder neuer.
- .NET Framework 4.8 oder neuer und das mit Windows bereitgestellte curl.exe. Für die Skripte zur Installation, Deinstallation und zum Build wird Windows PowerShell 5.1 benötigt.
- Ein vorhandener Ordner auf einem lokalen Laufwerk mit Schreibrechten und ausreichend Speicherplatz für die ZIP-Datei.
- Ein direkter, gültiger ChatGPT-Exportlink sowie die Firefox-Sitzung, die Zugriff auf den Export hat.

## Installation unter Windows

1. Lade das XPI in Firefox. Für dieses unsignierte Entwicklungs-XPI öffne `about:debugging#/runtime/this-firefox` und wähle **Temporäres Add-on laden**. Wähle die XPI-Datei. Ein später signiertes XPI lässt sich regulär installieren.
2. Öffne die Erweiterung über das Firefox-Symbol.
3. Wähle **Windows-Komponente herunterladen**. Firefox lädt den Installer über die [feste GitHub-Release-Adresse](https://github.com/Tobias004/ChatGPT-Export-Downloader/releases/latest/download/ChatGPT-Export-Host-Setup.exe). Alternativ kannst du die EXE über den direkten Downloadlink oben herunterladen.
4. Führe die EXE aus dem Firefox-Downloadmenü einmal selbst aus. Windows kann für den unsignierten Installer eine SmartScreen-Warnung anzeigen.
5. Öffne das Popup erneut und wähle bei Bedarf **Installation erneut prüfen**. Ein Firefox-Neustart ist für diesen Ablauf nicht vorgesehen.
6. Starte deinen Datenexport.

Der Installer benötigt keine Administratorrechte. Er installiert unter `%LOCALAPPDATA%\ChatGPTExportDownloader` und registriert den Host für den aktuellen Nutzer. Wenn du das temporäre XPI verwendest, musst du es nach jedem Firefox-Neustart erneut laden.

Der Status **fehlt oder ist für Firefox nicht erreichbar** fasst die Fehler zusammen, die Firefox nicht zuverlässig unterscheiden kann. Ein kompatibler Host aus Version 1.2.0 der Erweiterung kann weiterhin herunterladen. Die neue Deinstallation aus dem Popup setzt eine Inno-Setup-Installation voraus.

### Aktualisieren und deinstallieren

Bei einem inkompatiblen Host bietet die Erweiterung **Windows-Komponente aktualisieren** an. Der Installer aktualisiert auch eine vorhandene PowerShell-Installation. Beende vorher alle laufenden Downloads. Der Installer meldet, wenn eine Host-Instanz noch läuft.

Unter **Windows-Komponente** kannst du **Windows-Komponente deinstallieren** wählen und die Aktion bestätigen. Das Windows-Deinstallationsprogramm öffnet seine eigene Oberfläche. Nach Abschluss oder Abbruch prüft die Erweiterung den Status erneut. Alternativ öffne in Windows **Einstellungen → Apps → Installierte Apps** und wähle den Eintrag **ChatGPT Export Downloader - Windows-Komponente**.

Bei einer reinen PowerShell-Installation verwende das bisherige `.\scripts\Uninstall.ps1`. Die Exportarchive, Teildateien und Wiederaufnahmemetadaten bleiben bei Aktualisierung und Deinstallation erhalten.

## Download starten und fortsetzen

1. Kopiere den direkten Downloadlink aus der Exportmail. Öffne in Firefox über das Erweiterungssymbol das Popup und füge ihn in das Feld **Export-Link** ein. Beim Start über das Eingabefeld nutzt die Erweiterung den Cookie-Container des aktiven Firefox-Tabs. Verwende das Firefox-Profil und gegebenenfalls den Container, in dem deine ChatGPT-Sitzung geöffnet ist. Falls dein Maildienst den Link umschreibt, verwende den direkten ChatGPT-Link. Wenn die Exportmail in Firefox geöffnet ist, kannst du weiterhin im Kontextmenü des Links **ChatGPT-Datenexport herunterladen** wählen.
2. Prüfe Zielverzeichnis und ZIP-Dateinamen und wähle **Starten**. Die Ansicht zeigt die übertragene Datenmenge, den Prozentsatz, die Geschwindigkeit und die voraussichtliche Restzeit. Über das Erweiterungssymbol lässt sich die Ansicht erneut öffnen.
3. **Pause** hält den Prozess an. **Fortsetzen** verwendet den aktuellen Link aus dem Arbeitsspeicher. **Abbrechen** verwirft den ausgewählten Link und behält die bestätigten Blöcke.
4. Füge nach einem Firefox- oder Windows-Neustart oder bei abgelaufenem Link einen gültigen Exportlink ein oder wähle ihn im Kontextmenü. Verwende dasselbe Zielverzeichnis und denselben Dateinamen. Das Programm fordert den nächsten Block erst ab dem letzten gespeicherten Byte an.

Die Wiederaufnahme einer unvollständigen Datei verlangt übereinstimmende Gesamtgröße, Ressourcenkennung und ein starkes ETag. Bei erneuerten Links können sich bekannte Signaturparameter ändern, wenn die URL weiterhin eine stabile Objektkennung enthält. Falls der neue Link die Identität nicht bestätigt, bleiben die vorhandenen Dateien erhalten. Wähle für einen neuen Download einen anderen Dateinamen. Ein gültiger `Last-Modified`-Header kann bei fehlendem starkem ETag innerhalb eines laufenden Prozesses verwendet werden.

## Dateien und Diagnose

Neben der gewünschten `.zip` liegen während des Downloads die `.zip.part` und die zugehörige `.zip.part.json`. Die Metadaten enthalten Byte-Zähler und Prüfinformationen. Die leere `.zip.part.lock` ist der Sperrpunkt für das Ziel und kann nach Ende aller Downloads bei Bedarf entfernt werden. Ein kurzzeitig vorhandenes `.zip.part.json.tmp` gehört zum atomaren Austausch des Prüfpunkts. Nach vollständigem Download werden alle ZIP-Einträge gelesen und ihre CRC-32-Prüfsummen geprüft. Erst danach wird die Datei in `.zip` umbenannt.

Die Erweiterung erlaubt direkte Links auf Exportpfaden von `chatgpt.com` und `chat.openai.com` sowie signierte ZIP-Links auf `files.oaiusercontent.com` und `persistent.oaistatic.com`. Sie erkennt auch den signierten ChatGPT-Pfad `/backend-api/content`, den ChatGPT für verschiedene Dateien verwenden kann. Verwende dort den Link aus der Exportmail. HTTPS-Weiterleitungen werden einzeln geprüft. Die Anwendung verwendet bestehende Firefox-Cookies des jeweiligen Ziels und übernimmt keine vom Downloadserver neu gesetzten Cookies. Falls ein echter Export an einen weiteren Downloadhost weiterleitet, wird der Download mit einer verständlichen Fehlermeldung unterbrochen.

**Diagnose speichern** exportiert ein JSON-Protokoll des aktuellen Auftrags mit Programmversion, HTTP-Status, Byte-Bereichen, empfangenen Bytes, Wiederholungen und Fehlercodes. Es enthält keine Cookies, Headerwerte, lokalen Pfade oder URLs. Die Firefox-Angaben zur Datennutzung weisen den ausgewählten Link und die Sitzungsdaten aus, weil sie an den lokalen Host und im Downloadauftrag an das jeweils zugelassene Ziel weitergegeben werden. Die lokale Übergabe erfolgt über Prozess-Pipes und im Arbeitsspeicher. Die Anwendung sendet keine Telemetrie.

Bei HTTP 200 wird die Antwort bereits nach den Headern verworfen. Die Ursache des beschriebenen früheren Fehlers wurde mit dem lokalen Test nicht ermittelt.

## Build und Veröffentlichung

Für den vollständigen Build sind Windows PowerShell 5.1, der .NET-Framework-Compiler und Inno Setup 7 erforderlich. Der Installer verwendet die x64-Variante für Windows 11 auf x64 und unter x64-Emulation auf ARM64.

~~~powershell
.\scripts\Build.ps1
~~~

Falls `ISCC.exe` weder im Suchpfad noch im üblichen Installationsverzeichnis liegt, gib `-InnoCompiler` mit dem Pfad zu `ISCC.exe` an. `-SkipInstaller` baut nur Native Host und XPI. Die Inno-Quelldatei liegt unter `installer\ChatGPT-Export-Host.iss`.

Der Build legt das XPI, den Native Host, `ChatGPT-Export-Host-Setup.exe` und dessen SHA-256-Datei in `dist` ab. Für künftige Releases lade die EXE immer unter genau diesem Namen als Asset des neuesten veröffentlichten Releases von `Tobias004/ChatGPT-Export-Downloader` hoch. Die SHA-256-Datei kann als weiteres Asset veröffentlicht werden. Der Installer lädt beim Setup keine weiteren Komponenten. Für dieses Paket wurde Inno Setup 7.1.1 im nichtkommerziellen Modus verwendet.

Für die Entwicklerinstallation stehen `.\scripts\Install.ps1` und `.\scripts\Uninstall.ps1` zur Verfügung. Beim Laden der Quellversion in `about:debugging` wähle `extension\manifest.json`. Für die dauerhafte reguläre Firefox-Installation muss Mozilla das XPI signieren. Die bestehende Add-on-ID und Schnittstellenkompatibilität sind bei Updates zu erhalten.

## Tests

Der lokale Testserver benötigt Python 3.9 oder neuer, das .NET 8 SDK und curl. Er baut aus demselben C#-Quellcode einen auf die lokale Testadresse begrenzten Host und sendet kontrollierte HTTP-Antworten ohne echte Zugangsdaten. Das Windows-Paket benötigt dieses SDK nicht.

~~~powershell
python .\tests\test_download.py -v
~~~

Auf Linux kann derselbe Test mit dem .NET 8 SDK und curl ausgeführt werden.

~~~sh
python3 tests/test_download.py -v
~~~

Die 20 Tests prüfen den regulären Range-Download, Wiederholungen, Absturz und Fortsetzen, Pause und Abbruch während der Übertragung, HTTP 200, ungültige Content-Range-Header, zu kurze und zu lange Blöcke, Änderungen von Ressource, Gesamtgröße und ETag, erneuerte Links, Weiterleitungen, HTML-Antworten sowie beschädigte ZIP- und gültige ZIP64-Dateien. Sie wurden unter Linux mit .NET 8 und curl ausgeführt.

Der optionale Test `node tests/test_extension.js` verwendet simulierte Firefox-Schnittstellen für eingefügte Links, das Kontextmenü, die Cookie-Zuordnung, die Fortschrittsanzeige und Pause, Fortsetzen und Abbrechen. Der Host wurde gegen .NET Framework 4.8 kompiliert. Der Windows-Test der Registry-Installation und der Prozesssteuerung, ein durchgängiger Firefox-Test mit registriertem Host sowie der echte ChatGPT-Download stehen noch aus.

Die Verwaltungstests mit simulierten Firefox-Schnittstellen prüfen einen fehlenden oder unerreichbaren Host, ältere und inkompatible Versionen, Downloadfehler, Abschluss des Installer-Downloads, Deinstallation und Abbruch, eine busy-Antwort sowie erneute Installation. Dabei wird die Release-Adresse nicht kontaktiert. Die 20 Range- und ZIP-Tests wurden erneut erfolgreich ausgeführt.

Die konkrete Setup-EXE wurde in Wine getestet. Sie übernimmt eine bestehende Skript-Registrierung, aktualisiert den Host, schreibt das Firefox-Manifest, legt den regulären Windows-Deinstallationseintrag an und lässt sich deinstallieren und erneut installieren. Die geprüften Beispieldateien mit den Endungen `.zip`, `.zip.part` und `.zip.part.json` blieben erhalten. Ein separater Testprozess mit derselben Windows-Mutex wie der Host blockierte das Update und die Deinstallation.

Unter Windows mit Firefox sind die interaktive Installation und Aktualisierung, das Verhalten mit mehreren gleichzeitig laufenden Host-Prozessen, die SmartScreen-Anzeige, der Deinstallationsdialog und die Erkennung beim erneuten Öffnen des Popups zu prüfen. Der Release-Download kann erst nach Veröffentlichung getestet werden.
