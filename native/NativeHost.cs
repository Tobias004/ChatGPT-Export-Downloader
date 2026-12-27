using System;
using System.Collections.Concurrent;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;
#if NETCOREAPP
using System.Text.Json;
#else
using System.Web.Script.Serialization;
#endif

internal static class NativeHost
{
    const int MaxIncoming = 256 * 1024;
    internal const string Version = "1.2.0";
    internal static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Stream Input = Console.OpenStandardInput();
    static readonly Stream Output = Console.OpenStandardOutput();
    static readonly object OutputLock = new object();
    static readonly CancellationTokenSource Cancellation = new CancellationTokenSource();
    static readonly BlockingCollection<Message> Cookies = new BlockingCollection<Message>(4);

    static Thread worker;
    static string stopPhase;
    static bool terminal;
    static int requestId;

    static int Main(string[] args)
    {
        Mutex host = null;
        Mutex download = null;
        try
        {
            if (Installation.IsWindows) host = new Mutex(false, Installation.HostMutex);
            var options = new DownloadOptions();
#if DOWNLOAD_TEST
            options.ConfigureFixture(args);
#endif
            for (;;)
            {
                Message message = ReadMessage();
                if (message == null) break;

                if (worker == null && Installation.Exists(Installation.MaintenanceMutex))
                {
                    Send(new { type = "maintenance" });
                    return 0;
                }

                switch (message.type)
                {
                    case "hello":
                        Send(new { type = "hello", version = Version, protocol = 1, directory = DownloadsFolder(),
                            canUninstall = Installation.GetUninstaller() != null });
                        break;
                    case "uninstall":
                        Send(new { type = "uninstall", result = worker == null ? Installation.Uninstall() : "busy" });
                        if (worker == null) return 0;
                        break;
                    case "start":
                        if (worker != null) throw new InvalidDataException();
                        if (Installation.IsWindows) download = new Mutex(false, Installation.DownloadMutex);
                        worker = new Thread(() => RunDownload(message, options)) { IsBackground = true };
                        worker.Start();
                        break;
                    case "cookies":
                        if (worker != null) Cookies.TryAdd(message);
                        break;
                    case "pause":
                    case "cancel":
                        if (worker == null) throw new InvalidDataException();
                        lock (OutputLock) { stopPhase = message.type == "pause" ? "paused" : "cancelled"; }
                        Cancellation.Cancel();
                        worker.Join();
                        return 0;
                    default:
                        throw new InvalidDataException();
                }
            }
            return 0;
        }
        catch (InvalidDataException)
        {
            TrySendTerminal(new { type = "error", code = "protocol" });
            return 1;
        }
        catch
        {
            TrySendTerminal(new { type = "error", code = "native-host" });
            return 1;
        }
        finally
        {
            Cancellation.Cancel();
            if (worker != null) worker.Join();
            if (download != null) download.Dispose();
            if (host != null) host.Dispose();
        }
    }

    static void RunDownload(Message start, DownloadOptions options)
    {
        var downloader = new ExportDownload(options, Send, GetCookies, Cancellation.Token);
        try
        {
            downloader.Run(start);
            TrySendTerminal(new { type = "done", bytes = downloader.Committed, total = downloader.Total });
        }
        catch (Exception failure)
        {
            if (Cancellation.IsCancellationRequested)
            {
                string phase;
                lock (OutputLock) { phase = stopPhase; }
                if (phase != null)
                    TrySendTerminal(new { type = phase, bytes = downloader.Committed, total = downloader.Total });
                return;
            }

            var known = failure as DownloadFailure;
            TrySendTerminal(new { type = "error", code = known == null ? "local-error" : known.Code,
                bytes = downloader.Committed, total = downloader.Total });
        }
    }

    static string GetCookies(string url, bool redirect)
    {
        int id = ++requestId;
        Send(new { type = "cookies", requestId = id, url = url, redirect = redirect });
        Message message;
        if (!Cookies.TryTake(out message, 30000, Cancellation.Token) || message.requestId != id ||
            !message.ok || message.cookie == null || message.cookie.Length > 32768 ||
            Regex.IsMatch(message.cookie, @"[^\x20-\x7e]"))
            throw new DownloadFailure("cookies");
        return message.cookie;
    }

    static Message ReadMessage()
    {
        int first = Input.ReadByte();
        if (first < 0) return null;
        var prefix = new byte[4];
        prefix[0] = (byte)first;
        ReadExactly(Input, prefix, 1, 3);
        int size = BitConverter.ToInt32(prefix, 0);
        if (size <= 0 || size > MaxIncoming) throw new InvalidDataException();
        var body = new byte[size];
        ReadExactly(Input, body, 0, size);
        try
        {
            var message = Decode<Message>(Utf8.GetString(body));
            if (message == null || message.type == null) throw new InvalidDataException();
            return message;
        }
        catch { throw new InvalidDataException(); }
    }

    static void ReadExactly(Stream stream, byte[] buffer, int offset, int size)
    {
        while (size > 0)
        {
            int read = stream.Read(buffer, offset, size);
            if (read == 0) throw new InvalidDataException();
            offset += read;
            size -= read;
        }
    }

    internal static T Decode<T>(string json)
    {
#if NETCOREAPP
        return JsonSerializer.Deserialize<T>(json);
#else
        return new JavaScriptSerializer { RecursionLimit = 12 }.Deserialize<T>(json);
#endif
    }

    internal static string Encode(object value)
    {
#if NETCOREAPP
        return JsonSerializer.Serialize(value);
#else
        return new JavaScriptSerializer().Serialize(value);
#endif
    }

    static void TrySendTerminal(object message)
    {
        lock (OutputLock)
        {
            if (terminal) return;
            terminal = true;
            try { Write(message); }
            catch (IOException) { }
        }
    }

    static void Send(object message)
    {
        lock (OutputLock) { if (!terminal) Write(message); }
    }

    static void Write(object message)
    {
        byte[] body = Utf8.GetBytes(Encode(message));
        byte[] prefix = BitConverter.GetBytes(body.Length);
        Output.Write(prefix, 0, prefix.Length);
        Output.Write(body, 0, body.Length);
        Output.Flush();
    }

    static string DownloadsFolder()
    {
        if (Environment.OSVersion.Platform != PlatformID.Win32NT)
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");

        using (var key = Registry.CurrentUser.OpenSubKey(
            @"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"))
        {
            string path = key == null ? null : key.GetValue("{374DE290-123F-4565-9164-39C4925E467B}") as string;
            if (!String.IsNullOrEmpty(path)) return Environment.ExpandEnvironmentVariables(path);
        }
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
    }
}

internal sealed class Message
{
    public string type { get; set; }
    public string url { get; set; }
    public string directory { get; set; }
    public string filename { get; set; }
    public string userAgent { get; set; }
    public int requestId { get; set; }
    public bool ok { get; set; }
    public string cookie { get; set; }
}
