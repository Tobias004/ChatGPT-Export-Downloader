#!/usr/bin/env python3
"""Exercise the Native Messaging host and curl against a synthetic loopback server."""

import argparse
import io
import json
import os
import random
import re
import select
import struct
import subprocess
import tempfile
import threading
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
BLOCK = 16_384
SECRET = "NEVER_STORE_THIS_TEST_SIGNATURE"
COOKIE = "fixture_session=NEVER_LOG_THIS_TEST_COOKIE"
HOST_COMMAND = []
USER_AGENT = "ChatGPTExportDownloaderFixture/1.0"


def make_zip(zip64=False):
    data = io.BytesIO()
    limit = zipfile.ZIP64_LIMIT
    if zip64:
        zipfile.ZIP64_LIMIT = 1024
    try:
        with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("data.json", random.Random(31).randbytes(74_000))
            archive.writestr("empty/", b"")
    finally:
        zipfile.ZIP64_LIMIT = limit
    return data.getvalue()


GOOD = make_zip()
ZIP64 = make_zip(zip64=True)
BROKEN = bytearray(GOOD)
BROKEN[BROKEN.index(b"PK\x01\x02") + 16] ^= 0x80  # Corrupt only the central CRC.


class Fixture(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def do_GET(self):
        path = urlsplit(self.path)
        options = parse_qs(path.query)
        mode = options.get("mode", ["regular"])[0]
        range_header = self.headers.get("Range", "")
        self.server.requests.append({
            "path": path.path,
            "range": range_header,
            "cookie": self.headers.get("Cookie"),
            "if_range": self.headers.get("If-Range"),
            "encoding": self.headers.get("Accept-Encoding"),
            "agent": self.headers.get("User-Agent"),
        })

        if mode in ("redirect", "forbidden-redirect") and path.path != "/objects/export.zip":
            self.send_response(302)
            destination = "/objects/export.zip?mode=redirect" if mode == "redirect" else "https://example.invalid/export.zip"
            self.send_header("Location", destination)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        if mode == "expired" or (mode == "signed" and options.get("sig") == ["expired"]):
            self.reply(403, b"expired")
            return

        match = re.fullmatch(r"bytes=(\d+)-(\d+)", range_header)
        if not match:
            self.reply(400, b"missing range")
            return

        start, end = map(int, match.groups())
        body = {"bad-zip": BROKEN, "zip64": ZIP64}.get(mode, GOOD)
        if self.server.change == "size":
            body = GOOD + b"extra"
        if mode == "html":
            body = b"<html>not a ZIP</html>"
        if mode == "status-200" or self.server.change == "status-200":
            self.reply(200, body)
            return
        if start >= len(body):
            self.reply(416, b"")
            return

        end = min(end, len(body) - 1)
        etag = '"changed-etag"' if self.server.change == "etag" else '"fixture-etag"'
        headers = {}
        if mode == "weak":
            headers.update({"ETag": 'W/"weak"', "Last-Modified": "Mon, 26 Jan 2026 10:00:00 GMT"})
        elif mode != "no-validator":
            headers["ETag"] = etag
        if mode != "missing-range":
            start_header = start + 1 if mode == "wrong-range" else start
            headers["Content-Range"] = f"bytes {start_header}-{end}/{len(body)}"
        if mode == "html":
            headers["Content-Type"] = "text/html"

        chunk = body[start:end + 1]
        if mode == "short" or (mode == "retry-once" and self.server.short_count == 0):
            self.server.short_count += 1
            self.reply(206, chunk[:len(chunk) // 2], headers, length=len(chunk))
            return
        if mode == "extra-chunked":
            headers["Transfer-Encoding"] = "chunked"
            self.reply(206, chunk + b"x", headers, chunked=True)
            return
        if mode == "slow" and start > 0 and not self.server.slow_release.is_set():
            self.send_response(206)
            for key, value in headers.items():
                self.send_header(key, value)
            self.send_header("Content-Length", str(len(chunk)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(chunk[:1024])
            self.wfile.flush()
            self.server.slow_started.set()
            ready, _, _ = select.select([self.connection], [], [], 6)
            try:
                if ready and not self.connection.recv(1):
                    self.server.slow_closed.set()
            except ConnectionResetError:
                self.server.slow_closed.set()
            self.close_connection = True
            return
        self.reply(206, chunk, headers)

    def reply(self, status, body, headers=None, length=None, chunked=False):
        self.send_response(status)
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        if not chunked:
            self.send_header("Content-Length", str(len(body) if length is None else length))
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            if chunked:
                self.wfile.write(f"{len(body):X}\r\n".encode() + body + b"\r\n0\r\n\r\n")
            else:
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
        self.close_connection = True


class DownloadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        cls.server_thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.server_thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.server_thread.join()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.target = self.directory / "fixture.zip"
        self.part = self.directory / "fixture.zip.part"
        self.meta = self.directory / "fixture.zip.part.json"
        self.server.requests = []
        self.server.short_count = 0
        self.server.change = None
        self.server.slow_started = threading.Event()
        self.server.slow_closed = threading.Event()
        self.server.slow_release = threading.Event()

    def run_worker(self, mode="regular", *, stop_after=None, control=None, signature=SECRET,
                   object_id="export-object", block=BLOCK):
        url = (f"http://127.0.0.1:{self.server.server_port}/backend-api/content"
               f"?id={object_id}&mode={mode}&sig={signature}")
        args = [*HOST_COMMAND, "--loopback-fixture", str(self.server.server_port), str(block)]
        messages = []
        with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE) as worker:
            pipe_lock = threading.Lock()

            def send(message):
                body = json.dumps(message).encode()
                with pipe_lock:
                    worker.stdin.write(struct.pack("<I", len(body)) + body)
                    worker.stdin.flush()

            def stop_when_slow():
                if self.server.slow_started.wait(7):
                    send({"type": control})

            deadline = threading.Timer(45, worker.kill)
            deadline.start()
            controller = None
            try:
                send({"type": "start", "url": url, "directory": str(self.directory),
                      "filename": self.target.name, "userAgent": USER_AGENT})
                if control:
                    controller = threading.Thread(target=stop_when_slow, daemon=True)
                    controller.start()
                while True:
                    prefix = worker.stdout.read(4)
                    if not prefix:
                        break
                    length, = struct.unpack("<I", prefix)
                    self.assertLess(length, 256 * 1024)
                    message = json.loads(worker.stdout.read(length))
                    messages.append(message)
                    if message["type"] == "cookies":
                        cookie = COOKIE if not message["redirect"] else "fixture_redirect=1"
                        send({"type": "cookies", "requestId": message["requestId"], "ok": True, "cookie": cookie})
                    if (stop_after is not None and message["type"] == "progress" and
                            message["bytes"] >= stop_after):
                        worker.kill()
                        break
                    if message["type"] in ("done", "error", "paused", "cancelled"):
                        break
                if controller:
                    controller.join()
                worker.stdin.close()
                worker.wait(timeout=10)
                stderr = worker.stderr.read().decode("utf-8", errors="replace")
                self.assertNotIn(SECRET, stderr)
                self.assertNotIn(COOKIE, stderr)
                if self.meta.exists():
                    metadata = self.meta.read_text(encoding="utf-8")
                    for secret in (SECRET, COOKIE, "fixture-etag", "http://"):
                        self.assertNotIn(secret, metadata)
                diagnostics = json.dumps([message for message in messages if message["type"] != "cookies"])
                for secret in (SECRET, COOKIE, "fixture-etag", "http://"):
                    self.assertNotIn(secret, diagnostics)
                self.assertTrue(messages, stderr or "No messages from worker")
                return messages
            finally:
                deadline.cancel()
                if worker.poll() is None:
                    worker.kill()

    def assert_error(self, messages, code):
        self.assertEqual((messages[-1]["type"], messages[-1].get("code")), ("error", code), messages)
        self.assertFalse(self.target.exists())

    def assert_finished(self, messages, expected=GOOD):
        self.assertEqual(messages[-1]["type"], "done", messages)
        self.assertEqual(self.target.read_bytes(), expected)
        self.assertFalse(self.part.exists())
        self.assertFalse(self.meta.exists())

    def test_regular(self):
        self.assert_finished(self.run_worker())
        self.assertEqual([x["range"] for x in self.server.requests],
                         [f"bytes={i}-{min(len(GOOD), i + BLOCK) - 1}" if i else f"bytes=0-{BLOCK-1}"
                          for i in range(0, len(GOOD), BLOCK)])
        self.assertTrue(all(x["encoding"] == "identity" and x["agent"] == USER_AGENT
                            for x in self.server.requests))
        self.assertEqual(self.server.requests[1]["if_range"], '"fixture-etag"')

    def test_short_transfer_retries_the_same_block(self):
        messages = self.run_worker("retry-once")
        self.assert_finished(messages)
        self.assertEqual(self.server.requests[0]["range"], self.server.requests[1]["range"])
        self.assertIn("retry-short-block", [m.get("code") for m in messages])

    def test_resume_after_process_loss_and_uncommitted_tail(self):
        self.run_worker(stop_after=BLOCK)
        self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])
        with self.part.open("ab") as stream:
            stream.write(b"simulated uncommitted tail")
        self.server.requests.clear()
        self.assert_finished(self.run_worker())
        self.assertEqual(self.server.requests[0]["range"], f"bytes={BLOCK}-{2 * BLOCK - 1}")

    def test_pause_stops_active_transfer_and_can_resume(self):
        messages = self.run_worker("slow", control="pause")
        self.assertEqual(messages[-1]["type"], "paused", messages)
        self.assertTrue(self.server.slow_closed.wait(2))
        self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])
        self.server.slow_release.set()
        self.server.requests.clear()
        self.assert_finished(self.run_worker("slow"))
        self.assertEqual(self.server.requests[0]["range"], f"bytes={BLOCK}-{2 * BLOCK - 1}")

    def test_cancel_stops_active_transfer_and_keeps_confirmed_blocks(self):
        messages = self.run_worker("slow", control="cancel")
        self.assertEqual(messages[-1]["type"], "cancelled", messages)
        self.assertTrue(self.server.slow_closed.wait(2))
        self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])
        self.assertFalse(self.target.exists())

    def test_http_200(self):
        self.assert_error(self.run_worker("status-200"), "range-ignored")
        self.assertFalse(self.part.exists())

        self.run_worker(stop_after=BLOCK)
        checkpoint = self.meta.read_bytes()
        self.server.change = "status-200"
        self.assert_error(self.run_worker(), "range-ignored")
        self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])
        self.assertEqual(self.meta.read_bytes(), checkpoint)

    def test_content_range_missing_or_wrong(self):
        for mode in ("missing-range", "wrong-range"):
            with self.subTest(mode=mode):
                self.assert_error(self.run_worker(mode), "content-range")
                self.assertFalse(self.part.exists())

    def test_short_block_never_commits(self):
        self.assert_error(self.run_worker("short"), "retry-short-block")
        self.assertEqual(len(self.server.requests), 5)
        self.assertFalse(self.part.exists())

    def test_overlong_chunked_block_never_commits(self):
        self.assert_error(self.run_worker("extra-chunked"), "block-length")
        self.assertFalse(self.part.exists())

    def test_changed_etag_or_size_keeps_old_data(self):
        for change in ("etag", "size"):
            with self.subTest(change=change):
                self.server.change = None
                self.run_worker(stop_after=BLOCK)
                self.server.change = change
                self.assert_error(self.run_worker(), "identity")
                self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])
                self.part.unlink()
                self.meta.unlink()

    def test_same_etag_cannot_resume_a_different_resource(self):
        self.run_worker(stop_after=BLOCK)
        self.assert_error(self.run_worker(object_id="other-export"), "identity")
        self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])

    def test_replacement_signed_link(self):
        self.run_worker("signed", stop_after=BLOCK)
        self.assert_error(self.run_worker("signed", signature="expired"), "link-expired")
        self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])
        self.assert_finished(self.run_worker("signed", signature="refreshed"))

    def test_weak_etag_cannot_resume_after_restart(self):
        self.run_worker("weak", stop_after=BLOCK)
        self.assert_error(self.run_worker("weak"), "resume-no-validator")
        self.assertEqual(self.part.read_bytes(), GOOD[:BLOCK])

    def test_missing_validator(self):
        self.assert_error(self.run_worker("no-validator"), "no-validator")
        self.assertFalse(self.part.exists())

    def test_no_checkpoint_preserves_existing_part(self):
        self.part.write_bytes(b"existing")
        self.assert_error(self.run_worker(), "checkpoint")
        self.assertEqual(self.part.read_bytes(), b"existing")

    def test_redirect_preserves_range_and_requeries_cookies(self):
        self.assert_finished(self.run_worker("redirect"))
        for initial, redirected in zip(self.server.requests[::2], self.server.requests[1::2]):
            self.assertEqual(initial["range"], redirected["range"])
            self.assertEqual(initial["cookie"], COOKIE)
            self.assertEqual(redirected["cookie"], "fixture_redirect=1")
            self.assertIsNone(initial["if_range"])
        self.assertEqual(self.server.requests[3]["if_range"], '"fixture-etag"')

    def test_unapproved_redirect(self):
        messages = self.run_worker("forbidden-redirect")
        self.assert_error(messages, "redirect-target")
        self.assertEqual(len(self.server.requests), 1)
        self.assertEqual(len([m for m in messages if m["type"] == "cookies"]), 1)

    def test_html(self):
        self.assert_error(self.run_worker("html"), "response-format")
        self.assertFalse(self.part.exists())

    def test_corrupted_zip_retained(self):
        self.assert_error(self.run_worker("bad-zip"), "invalid-zip")
        self.assertEqual(self.part.read_bytes(), BROKEN)

    def test_zip64(self):
        self.assert_finished(self.run_worker("zip64"), ZIP64)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dotnet", default="dotnet", help="Path to the .NET 8 CLI for the fixture build")
    options, remaining = parser.parse_known_args()
    with tempfile.TemporaryDirectory() as output:
        subprocess.run([options.dotnet, "build", str(ROOT / "tests/FixtureHost.csproj"), "--nologo", "--output", output,
                        "-p:BaseIntermediateOutputPath=" + str(Path(output) / "obj") + os.sep],
                       check=True)
        HOST_COMMAND = [options.dotnet, str(Path(output) / "FixtureHost.dll")]
        unittest.main(argv=[__file__, *remaining])
