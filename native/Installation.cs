using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

internal static class Installation
{
    internal const string HostMutex = @"Local\ChatGPTExportDownloader.Host";
    internal const string DownloadMutex = @"Local\ChatGPTExportDownloader.Download";
    internal const string MaintenanceMutex = @"Local\ChatGPTExportDownloader.Maintenance";
    const string UninstallKey =
        @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ChatGPTExportDownloader.NativeHost_is1";

    internal static bool IsWindows { get { return Environment.OSVersion.Platform == PlatformID.Win32NT; } }

    internal static bool Exists(string name)
    {
        if (!IsWindows) return false;
        Mutex handle;
        if (!Mutex.TryOpenExisting(name, out handle)) return false;
        handle.Dispose();
        return true;
    }

    internal static string GetUninstaller()
    {
        if (!IsWindows) return null;
        string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "ChatGPTExportDownloader");
        if (!String.Equals(folder, Path.GetDirectoryName(typeof(Installation).Assembly.Location),
            StringComparison.OrdinalIgnoreCase)) return null;

        using (var registry = Registry.CurrentUser.OpenSubKey(UninstallKey))
        {
            string command = registry == null ? null : registry.GetValue("UninstallString") as string;
            if (String.IsNullOrEmpty(command) || command.Length < 3 || command[0] != '"' ||
                command[command.Length - 1] != '"') return null;
            string file = command.Substring(1, command.Length - 2);
            if (!String.Equals(folder, Path.GetDirectoryName(file), StringComparison.OrdinalIgnoreCase) ||
                !Regex.IsMatch(Path.GetFileName(file), @"\Aunins[0-9]{3}\.exe\z", RegexOptions.IgnoreCase) ||
                !File.Exists(file) || !File.Exists(Path.ChangeExtension(file, ".dat"))) return null;
            return file;
        }
    }

    internal static string Uninstall()
    {
        if (Exists(DownloadMutex)) return "busy";
        try
        {
            string file = GetUninstaller();
            if (file == null) return "legacy";
            if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0) return "failed";
            using (Process process = Process.Start(new ProcessStartInfo(file) {
                UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(file)
            }))
                return process == null ? "failed" : "launched";
        }
        catch (System.ComponentModel.Win32Exception) { return "failed"; }
        catch (IOException) { return "failed"; }
        catch (UnauthorizedAccessException) { return "failed"; }
    }
}
