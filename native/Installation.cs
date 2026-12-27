using System;
using System.Threading;

internal static class Installation
{
    internal const string HostMutex = @"Local\ChatGPTExportDownloader.Host";
    internal const string MaintenanceMutex = @"Local\ChatGPTExportDownloader.Maintenance";

    internal static bool IsWindows { get { return Environment.OSVersion.Platform == PlatformID.Win32NT; } }

    internal static bool Exists(string name)
    {
        if (!IsWindows) return false;
        Mutex handle;
        if (!Mutex.TryOpenExisting(name, out handle)) return false;
        handle.Dispose();
        return true;
    }
}
