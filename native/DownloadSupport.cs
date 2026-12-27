using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;

public sealed class RangeResponse
{
    public int Status;
    public int CurlExit;
    public byte[] Body;
    public int Received;
    public bool Oversized;
    public readonly Dictionary<string, string> Headers =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

    public string Header(string name)
    {
        string value;
        return Headers.TryGetValue(name, out value) ? value : null;
    }
}

public static class DownloadSupport
{
    // curl receives URLs and headers via stdin. The config must contain one quoted value per line.
    static string Quote(string value)
    {
        foreach (char character in value)
            if (character < 32 || character > 126)
                throw new InvalidDataException();
        return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
    }

    public static RangeResponse Request(string curl, string url, string protocol, string userAgent,
        string cookies, string range, string ifRange, int limit, Action<long> progress, CancellationToken cancellation)
    {
        var config = new StringBuilder();
        config.AppendLine("silent");
        config.AppendLine("globoff");
        config.AppendLine("path-as-is");
        config.AppendLine("include");
        config.AppendLine("suppress-connect-headers");
        config.AppendLine("connect-timeout = 20");
        config.AppendLine("max-time = 600");
        config.AppendLine("speed-limit = 1024");
        config.AppendLine("speed-time = 30");
        config.AppendLine("proto = " + Quote("=" + protocol));
        config.AppendLine("url = " + Quote(url));
        config.AppendLine("user-agent = " + Quote(userAgent));
        config.AppendLine("header = " + Quote("Accept: application/zip, application/octet-stream, */*;q=0.1"));
        config.AppendLine("header = " + Quote("Accept-Encoding: identity"));
        config.AppendLine("header = " + Quote("Range: bytes=" + range));
        if (!String.IsNullOrEmpty(cookies))
            config.AppendLine("header = " + Quote("Cookie: " + cookies));
        if (!String.IsNullOrEmpty(ifRange))
            config.AppendLine("header = " + Quote("If-Range: " + ifRange));

        var start = new ProcessStartInfo(curl, "-q --config -") {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        start.EnvironmentVariables.Remove("SSLKEYLOGFILE");
        start.EnvironmentVariables.Remove("QLOGDIR");
        var result = new RangeResponse();
        cancellation.ThrowIfCancellationRequested();
        using (var job = Environment.OSVersion.Platform == PlatformID.Win32NT ? new WindowsJob() : null)
        using (var process = Process.Start(start))
        using (cancellation.Register(() => Stop(process)))
        {
            // Drain error output without storing or reporting it.
            var discard = process.StandardError.BaseStream.CopyToAsync(Stream.Null);
            try
            {
                if (job != null) job.Attach(process);
                cancellation.ThrowIfCancellationRequested();
                process.StandardInput.Write(config.ToString());
                process.StandardInput.Close();
                using (var output = new BufferedStream(process.StandardOutput.BaseStream, 65536))
                {
                    ReadHeaders(output, result);
                    if (result.Status == 206)
                    {
                        result.Body = new byte[limit];
                        var timer = Stopwatch.StartNew();
                        while (result.Received < limit)
                        {
                            int count = output.Read(result.Body, result.Received, limit - result.Received);
                            cancellation.ThrowIfCancellationRequested();
                            if (count == 0) break;
                            result.Received += count;
                            if (timer.ElapsedMilliseconds >= 350)
                            {
                                progress(result.Received);
                                timer.Restart();
                            }
                        }
                        result.Oversized = result.Received == limit && output.ReadByte() != -1;
                        if (result.Oversized) Stop(process);
                    }
                    else if (result.Status != 0)
                    {
                        // Only the headers are relevant. In particular, never accept a full HTTP 200 body.
                        Stop(process);
                    }
                    process.WaitForExit();
                    cancellation.ThrowIfCancellationRequested();
                    result.CurlExit = result.Status != 0 && result.Status != 206 ? 0 : process.ExitCode;
                }
            }
            finally
            {
                Stop(process);
                process.WaitForExit();
                discard.GetAwaiter().GetResult();
            }
        }
        return result;
    }

    static void Stop(Process process)
    {
        try { if (!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { }
        catch (System.ComponentModel.Win32Exception) { if (!process.HasExited) throw; }
    }

    static string ReadLine(Stream stream, ref int remaining)
    {
        var line = new StringBuilder();
        while (remaining-- > 0)
        {
            int value = stream.ReadByte();
            if (value == -1)
            {
                if (line.Length == 0) return null;
                throw new InvalidDataException();
            }
            if (value == '\n') return line.ToString().TrimEnd('\r');
            line.Append((char)value);
        }
        throw new InvalidDataException();
    }

    static void ReadHeaders(Stream stream, RangeResponse result)
    {
        int remaining = 65536;
        for (;;)
        {
            string statusLine = ReadLine(stream, ref remaining);
            if (statusLine == null) return;
            var parts = statusLine.Split(' ');
            if (parts.Length < 2 || !parts[0].StartsWith("HTTP/", StringComparison.Ordinal) ||
                !Int32.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out result.Status))
                throw new InvalidDataException();

            result.Headers.Clear();
            for (;;)
            {
                string line = ReadLine(stream, ref remaining);
                if (line == null) throw new InvalidDataException();
                if (line.Length == 0) break;
                int separator = line.IndexOf(':');
                if (separator <= 0 || Char.IsWhiteSpace(line[0])) throw new InvalidDataException();
                string key = line.Substring(0, separator);
                // Cookies and unrelated response headers are never returned to the worker.
                switch (key.ToLowerInvariant())
                {
                    case "content-range": case "etag": case "last-modified": case "location":
                    case "content-length": case "content-type": case "content-encoding":
                        if (result.Headers.ContainsKey(key)) throw new InvalidDataException();
                        result.Headers.Add(key, line.Substring(separator + 1).Trim());
                        break;
                }
            }
            if (result.Status < 100 || result.Status == 101 || result.Status >= 200) return;
            result.Status = 0;
        }
    }

    static readonly uint[] CrcTable = CreateCrcTable();

    static uint[] CreateCrcTable()
    {
        var table = new uint[256];
        for (uint index = 0; index < table.Length; index++)
        {
            uint value = index;
            for (int bit = 0; bit < 8; bit++)
                value = (value & 1) != 0 ? (value >> 1) ^ 0xedb88320u : value >> 1;
            table[index] = value;
        }
        return table;
    }

    // ZipArchive decompresses the data on .NET Framework but exposes no CRC API there.
    // Read the expected CRCs from the central directory, in the same order as ZipArchive.
    public static void CheckZip(string path, CancellationToken cancellation)
    {
        using (var file = File.OpenRead(path))
        using (var reader = new BinaryReader(file, Encoding.UTF8, true))
        {
            long end = FindZipEnd(file, reader);
            file.Position = end + 4;
            if (reader.ReadUInt16() != 0 || reader.ReadUInt16() != 0) throw new InvalidDataException();
            ushort diskEntries = reader.ReadUInt16();
            long entries = reader.ReadUInt16();
            if (diskEntries != entries) throw new InvalidDataException();
            long directorySize = reader.ReadUInt32();
            long directoryStart = reader.ReadUInt32();
            long directoryLimit = end;
            if (end >= 20)
            {
                file.Position = end - 20;
                if (reader.ReadUInt32() == 0x07064b50u)
                {
                    if (reader.ReadUInt32() != 0) throw new InvalidDataException();
                    long zip64End = reader.ReadInt64();
                    if (reader.ReadUInt32() != 1 || zip64End < 0 || zip64End > end - 76)
                        throw new InvalidDataException();
                    file.Position = zip64End;
                    if (reader.ReadUInt32() != 0x06064b50u) throw new InvalidDataException();
                    long recordSize = reader.ReadInt64();
                    if (recordSize < 44 || recordSize != end - 32 - zip64End)
                        throw new InvalidDataException();
                    file.Position += 4;
                    if (reader.ReadUInt32() != 0 || reader.ReadUInt32() != 0)
                        throw new InvalidDataException();
                    long zip64DiskEntries = reader.ReadInt64();
                    entries = reader.ReadInt64();
                    if (entries != zip64DiskEntries) throw new InvalidDataException();
                    directorySize = reader.ReadInt64();
                    directoryStart = reader.ReadInt64();
                    directoryLimit = zip64End;
                }
            }

            if (directoryStart < 0 || directoryStart > directoryLimit ||
                directorySize < 0 || directorySize > directoryLimit - directoryStart ||
                entries < 0 || entries > directorySize / 46)
                throw new InvalidDataException();

            using (var zip = new ZipArchive(file, ZipArchiveMode.Read, true))
            {
                if (zip.Entries.Count != entries) throw new InvalidDataException();
                long next = directoryStart;
                long directoryEnd = directoryStart + directorySize;
                var buffer = new byte[65536];
                foreach (var entry in zip.Entries)
                {
                    cancellation.ThrowIfCancellationRequested();
                    file.Position = next;
                    if (directoryEnd - next < 46 || reader.ReadUInt32() != 0x02014b50u)
                        throw new InvalidDataException();
                    file.Position = next + 16;
                    uint expectedCrc = reader.ReadUInt32();
                    file.Position = next + 28;
                    int variableSize = reader.ReadUInt16() + reader.ReadUInt16() + reader.ReadUInt16();
                    next += 46 + variableSize;
                    if (next > directoryEnd) throw new InvalidDataException();

                    long length = 0;
                    uint crc = UInt32.MaxValue;
                    using (var data = entry.Open())
                    {
                        int count;
                        while ((count = data.Read(buffer, 0, buffer.Length)) != 0)
                        {
                            cancellation.ThrowIfCancellationRequested();
                            length += count;
                            if (length > entry.Length) throw new InvalidDataException();
                            for (int index = 0; index < count; index++)
                                crc = CrcTable[(crc ^ buffer[index]) & 255] ^ (crc >> 8);
                        }
                    }
                    if (length != entry.Length || (crc ^ UInt32.MaxValue) != expectedCrc)
                        throw new InvalidDataException();
                }
                if (next != directoryEnd) throw new InvalidDataException();
            }
        }
    }

    static long FindZipEnd(FileStream file, BinaryReader reader)
    {
        int length = (int)Math.Min(file.Length, 22 + UInt16.MaxValue);
        file.Position = file.Length - length;
        byte[] end = reader.ReadBytes(length);
        for (int index = length - 22; index >= 0; index--)
        {
            int comment = end[index + 20] + (end[index + 21] << 8);
            if (index + 22 + comment == length && end[index] == 0x50 && end[index + 1] == 0x4b &&
                end[index + 2] == 0x05 && end[index + 3] == 0x06)
                return file.Length - length + index;
        }
        throw new InvalidDataException();
    }
}
