using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

internal sealed class ExportDownload
{
    const int Attempts = 5;
    const int MaxRedirects = 8;
    static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;
    static readonly Regex ContentRange = new Regex(@"\Abytes ([0-9]{1,19})-([0-9]{1,19})/([0-9]{1,19})\z",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    readonly DownloadOptions options;
    readonly Action<object> send;
    readonly Func<string, bool, string> cookies;
    readonly CancellationToken cancellation;
    readonly string curl;

    internal long Committed { get; private set; }
    internal long Total { get; private set; }

    internal ExportDownload(DownloadOptions options, Action<object> send, Func<string, bool, string> cookies,
        CancellationToken cancellation)
    {
        this.options = options;
        this.send = send;
        this.cookies = cookies;
        this.cancellation = cancellation;
        bool windows = Environment.OSVersion.Platform == PlatformID.Win32NT;
        curl = options.TestPort != 0 ? (windows ? "curl.exe" : "curl") :
            Path.Combine(Environment.SystemDirectory, "curl.exe");
    }

    internal void Run(Message job)
    {
        send(new { type = "diagnostic", code = "version", version = NativeHost.Version });
        if (job.url == null || job.userAgent == null || job.userAgent.Length > 1024 ||
            Regex.IsMatch(job.userAgent, @"[^\x20-\x7e]"))
            throw new DownloadFailure("protocol");
        if (options.TestPort == 0 && !File.Exists(curl)) throw new DownloadFailure("prerequisites");
        SafeUri(job.url, true);
        string target = TargetPath(job);
        string part = target + ".part";
        string meta = part + ".json";
        if (File.Exists(target)) throw new DownloadFailure("target-exists");

        using (LockTarget(part + ".lock"))
        {
            if (File.Exists(target)) throw new DownloadFailure("target-exists");
            Checkpoint checkpoint = File.Exists(meta) ? ReadCheckpoint(meta) : null;
            long actualLength = File.Exists(part) ? new FileInfo(part).Length : 0;
            if (checkpoint != null)
            {
                Committed = checkpoint.offset;
                Total = checkpoint.total;
            }
            if (actualLength < Committed || (checkpoint == null && actualLength > 0))
                throw new DownloadFailure("checkpoint");
            if (Committed > 0 && Committed < Total && !checkpoint.strong)
                throw new DownloadFailure("resume-no-validator");

            Progress();
            int blockSize = options.BlockSize;
            int minimum = Math.Min(blockSize, 1048576);
            FileStream file = null;
            string validator = null;
            try
            {
                while (Total == 0 || Committed < Total)
                {
                    Block block = null;
                    for (int attempt = 1; attempt <= Attempts; attempt++)
                    {
                        cancellation.ThrowIfCancellationRequested();
                        long end = Committed + Math.Min(blockSize - 1L, Int64.MaxValue - Committed);
                        if (checkpoint != null) end = Math.Min(end, checkpoint.total - 1);
                        block = Fetch(job, checkpoint, validator, end, attempt);
                        string retry = Validate(block, checkpoint, end);
                        if (retry == null) break;

                        send(new { type = "diagnostic", code = retry, range = block.Range,
                            attempt = attempt, bytes = block.Response.Received });
                        Progress();
                        if (attempt == Attempts) throw new DownloadFailure(retry);
                        if (attempt >= 2) blockSize = Math.Max(minimum, blockSize / 2);
                        int wait = options.TestPort != 0 ? options.TestDelay : 1000 << (attempt - 1);
                        if (cancellation.WaitHandle.WaitOne(wait)) cancellation.ThrowIfCancellationRequested();
                    }

                    cancellation.ThrowIfCancellationRequested();
                    // Initialize the checkpoint before any bytes are written. A crash before
                    // the next checkpoint update leaves only an uncommitted tail.
                    if (checkpoint == null || Committed == 0) WriteCheckpoint(meta, block.Validated);
                    if (file == null)
                    {
                        file = File.Open(part, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read);
                        if (file.Length < Committed || file.Length != actualLength)
                            throw new DownloadFailure("checkpoint");
                        if (file.Length > Committed) file.SetLength(Committed);
                    }
                    file.Position = Committed;
                    file.Write(block.Response.Body, 0, block.Response.Received);
                    file.Flush(true);

                    checkpoint = block.Validated;
                    checkpoint.offset += block.Response.Received;
                    WriteCheckpoint(meta, checkpoint);
                    Committed = checkpoint.offset;
                    validator = checkpoint.strong ? block.Response.Header("ETag") : checkpoint.modified;
                    send(new { type = "diagnostic", code = "validated", range = block.Range, bytes = block.Response.Received });
                    Progress();
                }
            }
            finally { if (file != null) file.Dispose(); }

            if (new FileInfo(part).Length != Total) throw new DownloadFailure("checkpoint");
            send(new { type = "verifying", bytes = Committed, total = Total });
            try { DownloadSupport.CheckZip(part, cancellation); }
            catch (OperationCanceledException) { throw; }
            catch (IOException) { throw new DownloadFailure("invalid-zip"); }
            catch (InvalidDataException) { throw new DownloadFailure("invalid-zip"); }
            catch (NotSupportedException) { throw new DownloadFailure("invalid-zip"); }
            cancellation.ThrowIfCancellationRequested();
            try { File.Move(part, target); }
            catch (IOException) { throw new DownloadFailure("rename"); }
            catch (UnauthorizedAccessException) { throw new DownloadFailure("rename"); }
            try { File.Delete(meta); }
            catch (IOException) { send(new { type = "diagnostic", code = "metadata-cleanup" }); }
            catch (UnauthorizedAccessException) { send(new { type = "diagnostic", code = "metadata-cleanup" }); }
        }
    }

    void Progress()
    {
        send(new { type = "progress", bytes = Committed, total = Total });
    }

    Block Fetch(Message job, Checkpoint checkpoint, string validator, long end, int attempt)
    {
        string range = Committed.ToString(Invariant) + "-" + end.ToString(Invariant);
        string url = job.url;
        for (int hop = 0; hop <= MaxRedirects; hop++)
        {
            cancellation.ThrowIfCancellationRequested();
            Uri uri = SafeUri(url, hop == 0);
            string resource = ResourceKey(uri);
            string cookie = cookies(url, hop != 0);
            string conditional = checkpoint != null && resource == checkpoint.resource ? validator : null;
            RangeResponse response;
            try
            {
                response = DownloadSupport.Request(curl, url, uri.Scheme, job.userAgent, cookie, range,
                    conditional, (int)(end - Committed + 1), ReportTransfer, cancellation);
            }
            catch (InvalidDataException)
            {
                cancellation.ThrowIfCancellationRequested();
                send(new { type = "diagnostic", code = "response-headers", range = range, attempt = attempt });
                throw new DownloadFailure("response-headers");
            }
            catch (System.ComponentModel.Win32Exception) { throw new DownloadFailure("prerequisites"); }

            send(new { type = "diagnostic", code = "http", status = response.Status, curl = response.CurlExit,
                bytes = response.Received, range = range, attempt = attempt, hop = hop });
            switch (response.Status)
            {
                case 301: case 302: case 303: case 307: case 308:
                    string location = response.Header("Location");
                    Uri redirect;
                    if (hop == MaxRedirects || !IsUrlText(location) || !Uri.TryCreate(uri, location, out redirect))
                        throw new DownloadFailure("redirect-target");
                    url = HasHttpScheme(location) ? location : redirect.AbsoluteUri;
                    break;
                default:
                    return new Block { Range = range, Resource = resource, Response = response };
            }
        }
        throw new DownloadFailure("redirect-target");
    }

    void ReportTransfer(long received)
    {
        send(new { type = "transfer", bytes = Committed + received, committed = Committed, total = Total });
    }

    string Validate(Block block, Checkpoint checkpoint, long end)
    {
        var response = block.Response;
        int status = response.Status;
        if (status == 401 || status == 403 || status == 404 || status == 410) throw new DownloadFailure("link-expired");
        if (status == 200) throw new DownloadFailure("range-ignored");
        if ((status == 412 || status == 416) && checkpoint != null) throw new DownloadFailure("identity");
        if (status == 408 || status == 425 || status == 429 || (status >= 500 && status <= 599)) return "retry-http";
        if (status == 0)
        {
            if (CanRetry(response.CurlExit)) return "retry-network";
            switch (response.CurlExit)
            {
                case 51: case 60: case 77: case 83: case 90: case 91: throw new DownloadFailure("tls");
                default: throw new DownloadFailure("network");
            }
        }
        if (status != 206) throw new DownloadFailure("http-error");

        Match range = ContentRange.Match(response.Header("Content-Range") ?? "");
        long from, to, total;
        if (!range.Success || !ParseNumber(range.Groups[1].Value, out from) ||
            !ParseNumber(range.Groups[2].Value, out to) || !ParseNumber(range.Groups[3].Value, out total) ||
            total <= 0 || from != Committed || to < from || to != Math.Min(end, total - 1))
            throw new DownloadFailure("content-range");
        if (checkpoint == null) Total = total;
        long length = to - from + 1;
        string etag = response.Header("ETag") ?? "";
        if (etag.Length > 0 && !Regex.IsMatch(etag, "\\A(?:W/)?\"[\\x21\\x23-\\x7e]*\"\\z"))
            throw new DownloadFailure("identity");
        bool strong = etag.StartsWith("\"", StringComparison.Ordinal);
        string etagHash = etag.Length == 0 ? "" : Digest(etag);
        string modified = response.Header("Last-Modified") ?? "";
        DateTimeOffset date;
        if (!DateTimeOffset.TryParseExact(modified, "r", Invariant, DateTimeStyles.AssumeUniversal, out date))
            modified = "";

        if (checkpoint != null && (checkpoint.total != total || checkpoint.resource != block.Resource ||
            checkpoint.etag != etagHash || (!strong && checkpoint.modified != modified)))
            throw new DownloadFailure("identity");
        if (to < total - 1 && !strong && modified.Length == 0) throw new DownloadFailure("no-validator");

        string encoding = response.Header("Content-Encoding");
        string contentType = response.Header("Content-Type") ?? "";
        if ((encoding != null && !encoding.Equals("identity", StringComparison.OrdinalIgnoreCase)) ||
            Regex.IsMatch(contentType, @"\A(?:text/|application/(?:json|xml|[^;]+\+(?:json|xml)))",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            throw new DownloadFailure("response-format");

        string contentLength = response.Header("Content-Length");
        long declared;
        if (contentLength != null && (!ParseNumber(contentLength, out declared) || declared != length))
            throw new DownloadFailure("block-length");
        if (response.Oversized || response.Received > length) throw new DownloadFailure("block-length");
        if (CanRetry(response.CurlExit) || (response.CurlExit == 0 && response.Received < length))
            return "retry-short-block";
        if (response.CurlExit != 0) throw new DownloadFailure("network");

        byte[] body = response.Body;
        if (Committed == 0 && (length < 4 || body[0] != 0x50 || body[1] != 0x4b ||
            !((body[2] == 3 && body[3] == 4) || (body[2] == 5 && body[3] == 6))))
            throw new DownloadFailure("response-format");
        block.Validated = new Checkpoint { schema = 1, total = total, offset = Committed,
            resource = block.Resource, etag = etagHash, strong = strong, modified = modified };
        return null;
    }

    static bool ParseNumber(string text, out long value)
    {
        // HTTP range and length grammar only permits decimal digits.
        return Int64.TryParse(text, NumberStyles.None, Invariant, out value);
    }

    static bool CanRetry(int code)
    {
        switch (code)
        {
            case 5: case 6: case 7: case 8: case 16: case 18: case 28: case 35:
            case 52: case 55: case 56: case 92: case 95: return true;
            default: return false;
        }
    }

    Uri SafeUri(string value, bool initial)
    {
        Uri uri;
        if (!IsUrlText(value) || !HasHttpScheme(value) || !Uri.TryCreate(value, UriKind.Absolute, out uri) ||
            uri.UserInfo.Length != 0 || value.Contains("#"))
            throw new DownloadFailure(initial ? "unsupported-link" : "redirect-target");

        if (options.TestPort != 0 && uri.Scheme == "http" && uri.Host == "127.0.0.1" &&
            uri.Port == options.TestPort) return uri;
        if (options.TestPort == 0 && uri.Scheme == "https" && uri.IsDefaultPort)
        {
            string path = uri.AbsolutePath;
            string query = uri.Query;
            if (uri.Host == "chatgpt.com" && path == "/backend-api/estuary/content" &&
                IsExportQuery(query)) return uri;
            if (uri.Host == "chatgpt.com" || uri.Host == "chat.openai.com")
            {
                if (Regex.IsMatch(path, @"\A/(?:backend-api|api)/(?:accounts/)?data_export(?:/[^/]+)*/?\z") &&
                    (query.Length > 1 || Regex.IsMatch(path, @"data_export/.+[A-Za-z0-9_-]{16}"))) return uri;
                if (path == "/backend-api/content" && Regex.IsMatch(query, @"[?&]id=[^&]+") &&
                    Regex.IsMatch(query, @"[?&]sig=[^&]+")) return uri;
            }
            if (IsFileHost(uri.Host) && (!initial ||
                (path.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) && Regex.IsMatch(query,
                    @"[?&](?:sig|signature|x-amz-signature)=[^&]+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))))
                return uri;
        }
        throw new DownloadFailure(initial ? "unsupported-link" : "redirect-target");
    }

    static bool IsUrlText(string value)
    {
        return !String.IsNullOrEmpty(value) && value.Length <= 32768 && !Regex.IsMatch(value, @"[^\x21-\x7e]|\\");
    }

    static bool HasHttpScheme(string value)
    {
        return value.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
            value.StartsWith("http://", StringComparison.OrdinalIgnoreCase);
    }

    static bool IsFileHost(string host)
    {
        return host == "files.oaiusercontent.com" || host == "persistent.oaistatic.com";
    }

    static bool IsExportQuery(string query)
    {
        var parameters = new Dictionary<string, string>(StringComparer.Ordinal);
        if (query.Length < 2) return false;
        foreach (string part in query.Substring(1).Split('&'))
        {
            int equals = part.IndexOf('=');
            if (equals < 1 || equals == part.Length - 1) return false;
            string key = part.Substring(0, equals);
            if (!Regex.IsMatch(key, @"\A(?:id|v|ts|p|cid|sig)\z") || parameters.ContainsKey(key))
                return false;
            parameters.Add(key, part.Substring(equals + 1));
        }
        string partition, timestamp;
        return parameters.ContainsKey("id") &&
            parameters.TryGetValue("p", out partition) && partition == "de" &&
            parameters.TryGetValue("ts", out timestamp) && Regex.IsMatch(timestamp, @"\A[0-9]+\z") &&
            parameters.ContainsKey("cid") && parameters.ContainsKey("sig");
    }

    static string ResourceKey(Uri uri)
    {
        string path = uri.AbsolutePath;
        string volatileNames = null;
        // Only ignore signatures where a separate object identifier stays in the resource key.
        if ((path == "/backend-api/content" ||
            (uri.Host == "chatgpt.com" && path == "/backend-api/estuary/content")) &&
            Regex.IsMatch(uri.Query, @"[?&]id=[^&]+"))
            volatileNames = @"\A(?:sig|ts)\z";
        else if (Regex.IsMatch(path, @"/[A-Za-z0-9_-]{16,}(?:/|\.|$)"))
        {
            if (IsFileHost(uri.Host))
                volatileNames = @"\A(?:sig|sv|se|sp|sr|st|spr|skoid|sktid|skt|ske|sks|skv|rsct|rscc|rscd|signature|expires|policy|key-pair-id|x-amz-.*)\z";
            else if (path.Contains("/data_export/")) volatileNames = @"\A(?:sig|ts|token|expires)\z";
        }

        string key = uri.GetLeftPart(UriPartial.Path);
        if (volatileNames == null) return Digest(key + uri.Query);
        var volatileQuery = new Regex(volatileNames, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        var stable = uri.Query.TrimStart('?').Split('&').Where(part =>
            part.Length != 0 && !volatileQuery.IsMatch(part.Split('=')[0]));
        return Digest(key + "?" + String.Join("&", stable));
    }

    static string Digest(string value)
    {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(NativeHost.Utf8.GetBytes(value))).Replace("-", "").ToLowerInvariant();
    }

    string TargetPath(Message job)
    {
        string folder = job.directory ?? "";
        string name = job.filename ?? "";
        if (!Regex.IsMatch(name, "\\A[^<>:\"/\\\\|?*\\x00-\\x1f]{1,140}\\.zip\\z",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant) ||
            Regex.IsMatch(name, @"[. ]\.zip\z|\A |\A(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\s*\.|$)",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            throw new DownloadFailure("target-name");
        if (options.TestPort == 0 && (!Regex.IsMatch(folder, @"\A[A-Za-z]:[\\/]") ||
            new DriveInfo(folder.Substring(0, 3)).DriveType == DriveType.Network))
            throw new DownloadFailure("target-directory");
        if (!Path.IsPathRooted(folder) || !Directory.Exists(folder)) throw new DownloadFailure("target-directory");
        return Path.GetFullPath(Path.Combine(folder, name));
    }

    static FileStream LockTarget(string path)
    {
        try { return File.Open(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException) { throw new DownloadFailure("target-lock"); }
        catch (UnauthorizedAccessException) { throw new DownloadFailure("target-lock"); }
    }

    static Checkpoint ReadCheckpoint(string path)
    {
        try
        {
            if (new FileInfo(path).Length > 4096) throw new DownloadFailure("checkpoint");
            var saved = NativeHost.Decode<Checkpoint>(File.ReadAllText(path, NativeHost.Utf8));
            if (saved == null || saved.schema != 1 || saved.offset < 0 || saved.total <= 0 || saved.offset > saved.total ||
                !Regex.IsMatch(saved.resource ?? "", @"\A[a-f0-9]{64}\z") || saved.etag == null ||
                (saved.etag.Length != 0 && !Regex.IsMatch(saved.etag, @"\A[a-f0-9]{64}\z")) ||
                (saved.strong && saved.etag.Length == 0) || saved.modified == null)
                throw new DownloadFailure("checkpoint");
            return saved;
        }
        catch { throw new DownloadFailure("checkpoint"); }
    }

    static void WriteCheckpoint(string path, Checkpoint checkpoint)
    {
        byte[] json = NativeHost.Utf8.GetBytes(NativeHost.Encode(checkpoint));
        string temp = path + ".tmp";
        using (var stream = File.Open(temp, FileMode.Create, FileAccess.Write, FileShare.None))
        {
            stream.Write(json, 0, json.Length);
            stream.Flush(true);
        }
        if (File.Exists(path)) File.Replace(temp, path, null);
        else File.Move(temp, path);
    }

    sealed class Block
    {
        internal string Range;
        internal string Resource;
        internal RangeResponse Response;
        internal Checkpoint Validated;
    }
}

internal sealed class DownloadOptions
{
    internal int BlockSize { get; private set; }
    internal int TestPort { get; private set; }
    internal int TestDelay { get; private set; }
    internal DownloadOptions() { BlockSize = 32 * 1024 * 1024; }

#if DOWNLOAD_TEST
    internal void ConfigureFixture(string[] args)
    {
        int port, block;
        if (args.Length != 3 || args[0] != "--loopback-fixture" || !Int32.TryParse(args[1], out port) ||
            !Int32.TryParse(args[2], out block) || port < 1 || port > 65535 ||
            block < 4 || block > 32 * 1024 * 1024) throw new InvalidDataException();
        TestPort = port;
        BlockSize = block;
        TestDelay = 10;
    }
#endif
}

internal sealed class Checkpoint
{
    public int schema { get; set; }
    public long total { get; set; }
    public long offset { get; set; }
    public string resource { get; set; }
    public string etag { get; set; }
    public bool strong { get; set; }
    public string modified { get; set; }
}

internal sealed class DownloadFailure : Exception
{
    internal string Code { get; private set; }
    internal DownloadFailure(string code) { Code = code; }
}
