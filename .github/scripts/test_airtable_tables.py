"""Offline tests for airtable_tables.py.

    python3 -B -m unittest discover -s .github/scripts -v

Nothing here reaches the network. Airtable is replaced by a stub, or for the
HTTP layer by a server on 127.0.0.1, and every record is made up. The page
is the repository's own index.html, so a change to its embeds that the
script would no longer recognise fails here rather than quietly on the site.
"""

import contextlib
import http.server
import io
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import airtable_tables as at  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(HERE))
with open(os.path.join(ROOT, "index.html"), encoding="utf-8", newline="") as f:
    PAGE = f.read()
with open(at.CONFIG, encoding="utf-8") as f:
    CONFIG = json.load(f)
VIEWS = {view["view"]: view for view in CONFIG["views"]}
TOKEN = "test-token-not-a-real-one"
SETTINGS = ("DEADLINE", "TIMEOUT", "MAX_BYTES", "MAX_PAGES", "PAUSE",
            "LOCKOUT", "API")


def view_of(url):
    query = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
    return VIEWS[query["view"][0]], query


def made_up(view, i):
    """A record with every listed field filled in, none of it real."""
    sample = {
        "url": f"https://example.org/page/{i}",
        "email": f"someone{i}@example.org",
        "date": f"2026-01-{i % 28 + 1:02d}",
        "linked": f'"Place {i}, North Side", Place {i + 1}',
        "longtext": f"First line {i}\nSecond line\n\nSee https://example.org/{i}.",
    }
    return {"id": f"rec{i}", "fields": {
        field["name"]: sample.get(field["type"], f"Value {i}")
        for field in view["fields"]}}


def answer(count=3, offset=None):
    def get(url, token):
        view, query = view_of(url)
        page = {"records": [made_up(view, i) for i in range(count)]}
        if offset:
            page["offset"] = offset(url)
        return page
    return get


def tables_in(page):
    return re.findall(r'<div class="data-table">.*?\r\n</div>', page, re.S)


def embeds_in(page):
    return re.findall(r'id="(iframe\w+)"', page)


class Base(unittest.TestCase):
    def setUp(self):
        self.saved = {name: getattr(at, name) for name in SETTINGS}
        at.PAUSE = 0
        at.LOCKOUT = 0.05
        self.folder = tempfile.mkdtemp(prefix="airtable-tables-test-")
        self.path = os.path.join(self.folder, "index.html")
        with open(self.path, "w", encoding="utf-8", newline="") as f:
            f.write(PAGE)
        self.saved_token = os.environ.pop("AIRTABLE_TOKEN", None)
        self.saved_term = signal.getsignal(signal.SIGTERM)

    def tearDown(self):
        for name, value in self.saved.items():
            setattr(at, name, value)
        shutil.rmtree(self.folder, ignore_errors=True)
        os.environ.pop("AIRTABLE_TOKEN", None)
        if self.saved_token is not None:
            os.environ["AIRTABLE_TOKEN"] = self.saved_token
        signal.signal(signal.SIGTERM, self.saved_term)

    def run_script(self, get, token=TOKEN):
        if token is not None:
            os.environ["AIRTABLE_TOKEN"] = token
        log = io.StringIO()
        with contextlib.redirect_stdout(log):
            code = at.main(["airtable_tables.py", self.path], get=get)
        with open(self.path, encoding="utf-8", newline="") as f:
            return code, f.read(), log.getvalue()


class TestPage(Base):
    def test_every_view_becomes_a_table_and_register_stays(self):
        code, page, log = self.run_script(answer())
        self.assertEqual(code, 0)
        self.assertEqual(len(tables_in(page)), 6, log)
        self.assertEqual(embeds_in(page), ["iframeRegister"])
        self.assertIn('id="loadingRegister"', page)
        self.assertEqual(page.count("<noscript>"),
                         PAGE.count("<noscript>") - 6)
        self.assertNotRegex(page, r"(?<!\r)\n", "a bare LF in a CRLF page")
        self.assertIn("6 of 6 views written as tables.", log)

    def test_only_the_listed_fields_are_asked_for(self):
        urls = []

        def get(url, token):
            urls.append(url)
            self.assertEqual(token, TOKEN)
            return answer()(url, token)

        self.run_script(get)
        self.assertEqual(len(urls), 6)
        allowed = {"view", "maxRecords", "pageSize", "fields[]", "cellFormat",
                   "timeZone", "userLocale"}
        for url in urls:
            view, query = view_of(url)
            self.assertTrue(url.startswith(
                f"{at.API}/{CONFIG['base']}/{view['table']}?"))
            self.assertEqual(query["fields[]"],
                             [field["name"] for field in view["fields"]])
            self.assertLessEqual(set(query), allowed)
            self.assertEqual(query["maxRecords"], [str(view["maxRecords"] + 1)])
            self.assertNotIn(TOKEN, url)

    def test_hostile_values_are_escaped(self):
        hostile = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>',
                   "javascript:alert(1)", "https://x.example/\"><b>x</b>",
                   '"><svg onload=alert(1)>@x.example', "bell\x07 esc\x1b nul\x00",
                   '"<b>quoted, name</b>", <i>other</i>', "\u202eright to left"]

        def get(url, token):
            view, _ = view_of(url)
            return {"records": [
                {"id": f"r{i}", "fields": {f["name"]: value
                                           for f in view["fields"]}}
                for i, value in enumerate(hostile)]}

        _, page, _ = self.run_script(get)
        tables = "".join(tables_in(page))
        self.assertEqual(len(tables_in(page)), 6)
        allowed = {"div", "table", "caption", "thead", "tbody", "tr", "th",
                   "td", "a", "br", "wbr", "ul", "li", "time", "p"}
        attribute = r'\s+(class|scope|data-label|href|target|rel|datetime)="[^"]*"'
        for tag in re.finditer(r"<(/?)([a-z]+)([^>]*)>", tables):
            self.assertIn(tag.group(2), allowed, tag.group(0))
            self.assertRegex(tag.group(3), rf"^({attribute})*$", tag.group(0))
        for href in re.findall(r'href="([^"]*)"', tables):
            self.assertRegex(href, r"^(https?://|mailto:|tel:)", href)
        self.assertNotRegex(tables, r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
        self.assertNotIn("<script", tables)

    def test_the_news_link_goes_to_its_view(self):
        _, page, _ = self.run_script(answer())
        news = next(v for v in CONFIG["views"] if v["panel"] == "news")
        links = re.findall(
            r'<p><a href="([^"]*)"[^>]*>' + re.escape(news["more"][:20]), page)
        self.assertEqual(
            links, [f"https://airtable.com/{CONFIG['base']}/{news['share']}"])
        self.assertNotIn('href=""', page)

    def test_a_row_link_stays_on_its_own_row(self):
        contact = next(v for v in CONFIG["views"] if v["panel"] == "contact")
        heading = contact["fields"][0]["name"]
        link = next(f["name"] for f in contact["fields"] if f.get("linksFirst"))

        def get(url, token):
            view, _ = view_of(url)
            if view is not contact:
                return {"records": []}
            return {"records": [
                {"id": "a", "fields": {heading: "Linked", link: "https://a.example/"}},
                {"id": "b", "fields": {heading: "Plain"}}]}

        _, page, _ = self.run_script(get)
        self.assertIn('<th scope="row"><a href="https://a.example/"', page)
        self.assertIn('<th scope="row">Plain</th>', page)

    def test_without_a_token_nothing_changes(self):
        calls = []
        for token in (None, "  "):
            code, page, log = self.run_script(
                lambda url, t: calls.append(url), token=token)
            self.assertEqual((code, page), (0, PAGE))
            self.assertIn("AIRTABLE_TOKEN is not set", log)
        self.assertEqual(calls, [])

    def test_when_every_view_fails_nothing_changes(self):
        def get(url, token):
            raise at.Failure("HTTP 503")

        code, page, log = self.run_script(get)
        self.assertEqual((code, page), (0, PAGE))
        self.assertEqual(log.count("keeps its embed"), 6)

    def test_a_view_that_fails_keeps_only_its_own_embed(self):
        def get(url, token):
            view, _ = view_of(url)
            if view["panel"] == "team":
                raise RuntimeError("anything at all")
            return answer()(url, token)

        _, page, log = self.run_script(get)
        self.assertEqual(sorted(embeds_in(page)),
                         ["iframeRegister", "iframeTeam"])
        self.assertIn('id="loadingTeam"', page)
        self.assertIn("team: RuntimeError;", log)
        self.assertNotIn("anything at all", log)

    def test_malformed_answers_keep_the_embeds(self):
        for bad in ([], {"records": "x"}, {"records": [None]},
                    {"records": [{"fields": None}]}, {"records": ["x"]}, "x"):
            with self.subTest(bad=bad):
                code, page, _ = self.run_script(lambda url, token: bad)
                self.assertEqual((code, page), (0, PAGE))

    def test_a_view_over_its_cap_keeps_its_embed(self):
        urls = []

        def get(url, token):
            urls.append(url)
            _, query = view_of(url)
            # Airtable returns at most maxRecords, and here always that many.
            return answer(int(query["maxRecords"][0]))(url, token)

        code, page, log = self.run_script(get)
        self.assertEqual((code, page), (0, PAGE))
        self.assertEqual(len(urls), 6, "one request per view")
        self.assertIn("more than 20 records", log)

    def test_a_view_exactly_at_its_cap_is_published(self):
        def get(url, token):
            _, query = view_of(url)
            return answer(int(query["maxRecords"][0]) - 1)(url, token)

        _, page, _ = self.run_script(get)
        self.assertEqual(len(tables_in(page)), 6)

    def test_pages_are_followed(self):
        def get(url, token):
            _, query = view_of(url)
            first = "offset" not in query
            return answer(1, offset=(lambda u: "next") if first else None)(
                url, token)

        _, page, _ = self.run_script(get)
        self.assertEqual(len(tables_in(page)), 6)
        self.assertEqual(tables_in(page)[0].count("<tr>"), 3)  # head + 2

    def test_a_repeated_page_stops_at_once(self):
        calls = []

        def get(url, token):
            calls.append(url)
            return {"records": [], "offset": "same"}

        _, page, log = self.run_script(get)
        self.assertEqual(page, PAGE)
        self.assertEqual(len(calls), 12)
        self.assertIn("repeated a page", log)

    def test_endless_pages_stop(self):
        calls = []

        def get(url, token):
            calls.append(url)
            return {"records": [], "offset": f"o{len(calls)}"}

        _, page, log = self.run_script(get)
        self.assertEqual(page, PAGE)
        self.assertEqual(len(calls), 6 * at.MAX_PAGES)

    def test_the_deadline_leaves_the_rest_as_embeds(self):
        at.DEADLINE = 0.6

        def get(url, token):
            time.sleep(0.25)
            return answer()(url, token)

        started = time.monotonic()
        code, page, log = self.run_script(get)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(code, 0)
        self.assertLess(len(tables_in(page)), 6)
        self.assertIn("out of time", log)


class TestCells(unittest.TestCase):
    def test_long_runs_get_somewhere_to_wrap(self):
        out = at.show("&" * 70 + " ok " + "y" * 65, "text")
        self.assertEqual(out.count("<wbr>"), 4)
        self.assertIn("&amp;" * 30, out)
        self.assertNotIn("&am<wbr>", out)

    def test_a_run_joined_by_no_break_spaces_gets_somewhere_to_wrap(self):
        out = at.show("\u00a0".join(["word"] * 360), "text")
        self.assertGreater(out.count("<wbr>"), 50)

    def test_a_date_that_is_not_a_date_gets_somewhere_to_wrap(self):
        out = at.show("9" * 5000, "date")
        self.assertGreater(out.count("<wbr>"), 100)
        self.assertEqual(at.show("2026-03-04", "date"),
                         '<time datetime="2026-03-04">4 March 2026</time>')

    def test_linkify_is_linear_and_leaves_punctuation_out(self):
        for text in ("https://a" + "." * 100000 + "x",
                     "see https://a.example/b" + ")" * 100000):
            started = time.monotonic()
            at.linkify(text)
            self.assertLess(time.monotonic() - started, 2)
        out = at.linkify("Go to https://x.example/a. Then (https://y.example/b).")
        self.assertEqual(re.findall(r'href="([^"]*)"', out),
                         ["https://x.example/a", "https://y.example/b"])

    def test_linked_names_are_read_as_csv(self):
        self.assertEqual(at.show('"a, b", c', "linked"),
                         "<ul><li>a, b</li><li>c</li></ul>")
        self.assertEqual(at.show("only", "linked"), "only")
        self.assertEqual(at.show("", "linked"), "")

    def test_only_real_web_and_email_addresses_become_links(self):
        for value in ("javascript:alert(1)", "//example.org", "ftp://x"):
            self.assertNotIn("<a ", at.show(value, "url"))
        self.assertNotIn("<a ", at.show("a@b.example?bcc=c@d.example", "email"))
        self.assertIn('href="mailto:a@b.example"', at.show("a@b.example", "email"))


class Airtable(http.server.BaseHTTPRequestHandler):
    """Answers as the test in progress tells it to."""
    mode = "ok"
    seen = []

    def log_message(self, *args):
        pass

    def reply(self, status, body, length=None):
        body = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(length or len(body)))
        self.end_headers()
        self.wfile.write(body)

    def trickle(self, data):
        try:
            for byte in data:
                self.wfile.write(bytes([byte]))
                self.wfile.flush()
                time.sleep(0.2)
        except OSError:
            pass

    def do_GET(self):
        Airtable.seen.append((self.path, self.headers.get("Authorization")))
        records = json.dumps({"records": [{"id": "r", "fields": {}}]})
        mode = Airtable.mode
        if mode == "ok":
            self.reply(200, records)
        elif mode == "401":
            self.reply(401, json.dumps({"error": {
                "type": "AUTHENTICATION_REQUIRED",
                "message": "Token " + TOKEN + " was refused"}}))
        elif mode == "422":
            self.reply(422, json.dumps({"error": {
                "type": "UNKNOWN_FIELD_NAME",
                "message": 'Unknown field name: "Made-up field"'}}))
        elif mode == "429 then ok":
            Airtable.mode = "ok"
            self.reply(429, '{"errors": [{"error": "RATE_LIMIT_REACHED"}]}')
        elif mode == "not json":
            self.reply(200, "<html>Made-up field</html>")
        elif mode == "too large":
            self.reply(200, "[" + "1," * 20000 + "1]")
        elif mode == "slow headers":
            self.trickle(b"HTTP/1.1 200 OK\r\nContent-Type: application/json"
                         b"\r\nX-Padding: " + b"x" * 200 + b"\r\n\r\n{}")
        elif mode == "slow error":
            self.send_response(401)
            self.send_header("Content-Length", "40")
            self.end_headers()
            self.trickle(b" " * 40)
        elif mode == "slow body":
            self.send_response(200)
            self.send_header("Content-Length", "500")
            self.end_headers()
            self.trickle(b" " * 500)


class TestHTTP(Base):
    @classmethod
    def setUpClass(cls):
        # Port 0: whatever port is free, so this never collides with anything.
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Airtable)
        cls.server.daemon_threads = True
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        super().setUp()
        at.API = f"http://127.0.0.1:{self.server.server_port}/v0"
        at.TIMEOUT = 1.5
        at.MAX_BYTES = 10000
        Airtable.seen = []

    def run_mode(self, mode):
        Airtable.mode = mode
        started = time.monotonic()
        code, page, log = self.run_script(at.get_json)
        self.assertEqual(code, 0)
        self.assertNotIn(TOKEN, log)
        return page, log, time.monotonic() - started

    def test_a_good_answer(self):
        page, log, _ = self.run_mode("ok")
        self.assertEqual(len(tables_in(page)), 6, log)
        self.assertEqual({auth for _, auth in Airtable.seen}, {"Bearer " + TOKEN})
        self.assertFalse(any(TOKEN in path for path, _ in Airtable.seen))

    def test_errors_are_logged_by_status_and_code_only(self):
        for mode, line in (("401", "HTTP 401 AUTHENTICATION_REQUIRED"),
                           ("422", "HTTP 422 UNKNOWN_FIELD_NAME")):
            with self.subTest(mode=mode):
                page, log, _ = self.run_mode(mode)
                self.assertEqual(page, PAGE)
                self.assertIn(f"about: {line}; the panel keeps its embed.", log)
                self.assertNotIn("Made-up field", log)
                self.assertNotIn("refused", log)

    def test_a_rate_limit_is_waited_out_once(self):
        page, _, _ = self.run_mode("429 then ok")
        self.assertEqual(len(tables_in(page)), 6)

    def test_an_answer_that_is_not_json(self):
        page, log, _ = self.run_mode("not json")
        self.assertEqual(page, PAGE)
        self.assertIn("answer was not JSON", log)
        self.assertNotIn("Made-up field", log)

    def test_an_answer_that_is_too_large(self):
        page, log, _ = self.run_mode("too large")
        self.assertEqual(page, PAGE)
        self.assertIn("answer too large", log)

    def test_headers_sent_a_byte_at_a_time_are_cut_off(self):
        at.DEADLINE = 2.5
        page, log, took = self.run_mode("slow headers")
        self.assertEqual(page, PAGE)
        self.assertIn("about: answer too slow", log)
        self.assertLess(took, 4, "TIMEOUT 1.5 s, DEADLINE 2.5 s")

    def test_an_error_body_sent_a_byte_at_a_time_is_cut_off(self):
        at.DEADLINE = 2.5
        page, log, took = self.run_mode("slow error")
        self.assertEqual(page, PAGE)
        self.assertIn("about: HTTP 401", log)
        self.assertLess(took, 4)

    def test_a_body_sent_a_byte_at_a_time_is_cut_off(self):
        at.DEADLINE = 2.5
        page, log, took = self.run_mode("slow body")
        self.assertEqual(page, PAGE)
        self.assertIn("about: answer too slow", log)
        self.assertLess(took, 4)


# Run in a separate process, which the test then stops while the new page is
# written: os.fsync is held up, so the temporary file is complete but has not
# yet replaced index.html.
CHILD = r"""
import os, signal, sys, time
# As in any ordinary run, whatever this process happened to inherit.
signal.signal(signal.SIGINT, signal.default_int_handler)
sys.path.insert(0, sys.argv[1])
import airtable_tables as at
import test_airtable_tables as t
at.PAUSE = 0
ready = sys.argv[3]
def held(fd):
    open(ready, "w").close()
    time.sleep(60)
os.fsync = held
os.environ["AIRTABLE_TOKEN"] = "x"
at.main(["airtable_tables.py", sys.argv[2]], get=t.answer())
"""


class TestStopped(Base):
    def stop_while_writing(self, signum):
        ready = os.path.join(self.folder, "ready")
        child = subprocess.Popen(
            [sys.executable, "-B", "-c", CHILD, HERE, self.path, ready],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(200):
                if os.path.exists(ready):
                    break
                time.sleep(0.05)
            self.assertTrue(os.path.exists(ready), "never reached the write")
            os.remove(ready)
            child.send_signal(signum)
            child.wait(10)
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
        with open(self.path, encoding="utf-8", newline="") as f:
            self.assertEqual(f.read(), PAGE, "index.html is not as Jekyll left it")
        return sorted(os.listdir(self.folder))

    def test_killed_while_writing(self):
        left = self.stop_while_writing(signal.SIGKILL)
        # Nothing can tidy up after SIGKILL, but what is left is a dotfile,
        # which upload-pages-artifact does not publish.
        self.assertEqual(len(left), 2, left)
        self.assertRegex(left[0], r"^\.index\.html\..+\.tmp$")

    def test_stopped_while_writing(self):
        for signum in (signal.SIGINT, signal.SIGTERM):
            with self.subTest(signal=signum.name):
                self.assertEqual(self.stop_while_writing(signum), ["index.html"])


if __name__ == "__main__":
    unittest.main()
