#!/usr/bin/env python3
"""Checks for mistakes that reading a diff has let through on this site.

Run from anywhere inside the repository:

    python3 .github/scripts/check_site.py

It prints every problem it finds and exits 1 if there are any. It uses only
the Python standard library, so there is nothing to install. It reads the
files git tracks, so an untracked draft cannot fail it.

What it checks, and why:

- Line endings. index.html, main.js and slideshow.js are CRLF and every other
  text file is LF (CLAUDE.md). A scripted edit that flattens one of them turns
  a one-line change into a whole-file diff. Calendar files are CRLF because
  RFC 5545 requires it.
- Notes files stay off the site. TODO.md must never be tracked, and every
  Markdown file must be listed under `exclude` in _config.yml, or Jekyll
  publishes it. The font licence is the one Markdown file published on
  purpose.
- Links inside the site. Every href, src, data-src, srcset, poster and CSS
  url(), in a stylesheet, a <style> block or a style attribute, that points at
  this site must reach a file that is tracked and that Jekyll publishes, and
  every #fragment must match an id on the page it points to. The same goes for
  the sitemap and the web manifest.
- Document links say what they are. A link to a file in /documents/ must give
  the file's type and size in its own text, e.g. "(PDF, 3.3 MB)", and the size
  must match the file.
- The audit of 4 September 2026 found none of these, and this keeps it so:
  an image without alt, an iframe without a title, a duplicate id, a page
  without lang, and target="_blank" without rel="noopener".
- No tracked file is over GitHub's 100 MB limit, which would make every push
  fail.
"""

import os
import re
import subprocess
import sys
from html.parser import HTMLParser
from urllib.parse import unquote, urljoin, urlsplit

SITE = "https://percivalestate.com"
SITE_HOSTS = {"percivalestate.com", "www.percivalestate.com"}
CRLF_FILES = {"index.html", "assets/js/main.js", "assets/js/slideshow.js"}
CRLF_SUFFIXES = (".ics",)
TEXT_SUFFIXES = (
    ".html", ".css", ".js", ".json", ".md", ".txt", ".xml", ".yml", ".yaml",
    ".svg", ".webmanifest", ".ics",
)
TEXT_NAMES = {"CNAME", ".gitignore"}
# Markdown that is meant to be on the site. The font's licence travels with
# the font files it covers.
PUBLISHED_MARKDOWN = {"assets/webfonts/SOURCE-SANS-LICENSE.md"}
GITHUB_FILE_LIMIT = 100 * 1024 * 1024
URL_ATTRS = {"href", "src", "data-src", "poster", "action"}
SRCSET_ATTRS = {"srcset", "data-srcset", "imagesrcset"}
# Fragments a browser handles without an element of that id.
BUILTIN_FRAGMENTS = {"", "top"}
# A time in the meeting video, such as #t=1693. meeting.js opens the turn that
# contains that moment, so the time need not be the start of a turn.
TIME_FRAGMENT = re.compile(r"^t=\d+(\.\d+)?$")
CSS_URL = re.compile(r"url\(\s*['\"]?([^'\")]+?)['\"]?\s*\)")

problems = []


def problem(path, line, message):
    where = f"{path}:{line}" if line else path
    problems.append(f"{where}: {message}")


def read_text(path):
    """A tracked text file's contents, or None after reporting why not."""
    try:
        return open(path, encoding="utf-8").read()
    except UnicodeDecodeError as error:
        problem(path, 0, f"is not valid UTF-8 ({error.reason} at byte "
                f"{error.start})")
        return None


def tracked_files():
    out = subprocess.run(
        ["git", "ls-files", "-z"], capture_output=True, check=True
    ).stdout
    return sorted(p for p in out.decode("utf-8").split("\0") if p)


def is_text(path):
    return path.endswith(TEXT_SUFFIXES) or os.path.basename(path) in TEXT_NAMES


def check_line_endings(files):
    for path in files:
        if not is_text(path):
            continue
        data = open(path, "rb").read()
        crlf = data.count(b"\r\n")
        bare_lf = data.count(b"\n") - crlf
        if path in CRLF_FILES or path.endswith(CRLF_SUFFIXES):
            if bare_lf:
                problem(path, 0, f"should be CRLF throughout, but {bare_lf} "
                        f"line(s) end in a bare LF (and {crlf} in CRLF)")
        elif crlf:
            problem(path, 0, f"should be LF throughout, but {crlf} line(s) "
                    "end in CRLF")


def jekyll_excludes():
    """The paths listed under exclude in _config.yml, in block or flow style."""
    try:
        config = open("_config.yml", encoding="utf-8").read()
    except FileNotFoundError:
        return set()
    excluded = set()
    in_exclude = False
    for line in config.splitlines():
        start = re.match(r"^exclude\s*:\s*(.*?)\s*(#.*)?$", line)
        if start:
            flow = start.group(1)
            if flow.startswith("["):
                excluded.update(
                    item.strip().strip("'\"")
                    for item in flow.strip("[]").split(",") if item.strip())
                in_exclude = False
            else:
                in_exclude = True
            continue
        if in_exclude:
            item = re.match(r"^\s*-\s*['\"]?([^'\"#]+?)['\"]?\s*(#.*)?$", line)
            if item:
                excluded.add(item.group(1))
            elif line.strip() and not line.lstrip().startswith("#"):
                in_exclude = False
    return excluded


def is_published(path, excluded):
    """Whether GitHub Pages' Jekyll run puts a tracked file on the site."""
    parts = path.split("/")
    if any(part[:1] in ("_", ".") for part in parts):
        return False
    return not any(path == e.rstrip("/") or path.startswith(e.rstrip("/") + "/")
                   for e in excluded)


def check_notes_stay_off_site(files, excluded):
    if "TODO.md" in files:
        problem("TODO.md", 0, "is tracked; it must stay in the working copy only")
    for path in sorted(files):
        if (path.endswith(".md") and path not in PUBLISHED_MARKDOWN
                and is_published(path, excluded)):
            problem("_config.yml", 0, f"{path} is not under exclude, so "
                    "GitHub Pages would publish it")


def check_file_sizes(files):
    for path in files:
        size = os.path.getsize(path)
        if size > GITHUB_FILE_LIMIT:
            problem(path, 0, f"is {size:,} bytes, over GitHub's 100 MB limit")


def page_url(path):
    """The URL path GitHub Pages serves a tracked HTML file at."""
    if path == "404.html":
        # Served for every missing URL, at any depth, so only links that work
        # from the root work from it. Resolving from a deep URL catches a
        # relative link, which would break on /a/b/missing.
        return "/a/b/missing"
    if path == "index.html":
        return "/"
    if path.endswith("/index.html"):
        return "/" + path[: -len("index.html")]
    return "/" + path


def target_file(url_path, site_files):
    """The published file a URL path is served from, or None."""
    rel = unquote(url_path).lstrip("/")
    if rel == "" or rel.endswith("/"):
        rel += "index.html"
    if rel in site_files:
        return rel
    # GitHub Pages redirects /dir to /dir/ and serves /name from name.html.
    for candidate in (rel + "/index.html", rel + ".html"):
        if candidate in site_files:
            return candidate
    return None


def srcset_urls(value):
    """The URLs in a srcset, split the way the HTML standard splits them.

    A URL runs to the next whitespace, so a comma inside one (as in a data:
    URL) does not end it; a comma straight after one does.
    """
    urls = []
    i, n = 0, len(value)
    while i < n:
        while i < n and (value[i].isspace() or value[i] == ","):
            i += 1
        start = i
        while i < n and not value[i].isspace():
            i += 1
        url = value[start:i]
        if url.endswith(","):
            url = url.rstrip(",")
        elif url:
            while i < n and value[i] != ",":
                i += 1  # the descriptor, e.g. "800w" or "2x"
        if url:
            urls.append(url)
    return urls


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = {}
        self.duplicate_ids = []
        self.urls = []  # (line, url)
        self.has_html = False
        self.has_lang = False
        self.issues = []  # (line, message)
        self.links = []  # (line, href, text) for every <a href>
        self._link = None
        self._style = None  # (line, text) while inside <style>

    def handle_starttag(self, tag, attrs):
        line = self.getpos()[0]
        a = {k: (v if v is not None else "") for k, v in attrs}
        for key in ("id", "name") if tag == "a" else ("id",):
            value = a.get(key)
            if value is None:
                continue
            if key == "id" and value in self.ids:
                self.duplicate_ids.append((line, value))
            self.ids.setdefault(value, line)
        if tag == "html":
            self.has_html = True
            self.has_lang = bool(a.get("lang", "").strip())
        if tag == "img" and "alt" not in a:
            self.issues.append((line, "<img> has no alt attribute"))
        if tag == "iframe" and not a.get("title", "").strip():
            self.issues.append((line, "<iframe> has no title"))
        if a.get("target") == "_blank":
            rel = a.get("rel", "").lower().split()
            if "noopener" not in rel and "noreferrer" not in rel:
                self.issues.append(
                    (line, 'target="_blank" without rel="noopener"'))
        for key in URL_ATTRS:
            if key in a and not (tag == "link" and "preconnect" in
                                 a.get("rel", "").split()):
                self.urls.append((line, a[key].strip()))
        for key in SRCSET_ATTRS:
            if key in a:
                for url in srcset_urls(a[key]):
                    self.urls.append((line, url))
        if tag == "a" and "href" in a:
            self._link = [line, a["href"].strip(), ""]
        for m in CSS_URL.finditer(a.get("style", "")):
            self.urls.append((line, m.group(1).strip()))
        if tag == "style":
            self._style = (line, [])

    def handle_data(self, data):
        if self._link is not None:
            self._link[2] += data
        if self._style is not None:
            self._style[1].append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self._link is not None:
            self.links.append(tuple(self._link))
            self._link = None
        if tag == "style" and self._style is not None:
            start, chunks = self._style
            css = "".join(chunks)
            for m in CSS_URL.finditer(css):
                line = start + css.count("\n", 0, m.start())
                self.urls.append((line, m.group(1).strip()))
            self._style = None


def is_external(url):
    """Whether a URL points somewhere other than this site."""
    parts = urlsplit(url)
    if parts.scheme in ("http", "https") or url.startswith("//"):
        return parts.hostname not in SITE_HOSTS
    # mailto:, tel:, data:, about:blank, geo: and the rest are not files here.
    return bool(parts.scheme)


def resolve(path, url):
    """The site URL a link on a page points at. A link that is only a
    fragment or a query string stays on the page, whatever URL served it."""
    if url.startswith(("#", "?")):
        return urlsplit(SITE + page_url_of_self(path) + url)
    return urlsplit(urljoin(SITE + page_url(path), url))


def page_url_of_self(path):
    """The URL a page answers to when it links to itself."""
    if path == "404.html":
        return "/404.html"
    return page_url(path)


def human_size(size, unit):
    if unit == "MB":
        return f"{size / 1048576:.1f}"
    return f"{round(size / 1024)}"


def check_document_link(path, line, href, text, site_files):
    if is_external(href):
        return
    parts = resolve(path, href)
    if not parts.path.startswith("/documents/"):
        return
    target = target_file(parts.path, site_files)
    if not target:
        return  # reported as a broken link already
    text = " ".join(text.split())
    m = re.search(r"\(([A-Z]+), ([\d.]+) (KB|MB)\)", text)
    if not m:
        problem(path, line, f"link to {href} should give its type and size, "
                'like "(PDF, 3.3 MB)", in its text; it reads '
                f'"{text}"')
        return
    kind, shown, unit = m.groups()
    ext = os.path.splitext(target)[1].lstrip(".").upper()
    if kind != ext:
        problem(path, line, f"link to {href} says {kind} but the file is {ext}")
    actual = human_size(os.path.getsize(target), unit)
    if shown != actual:
        problem(path, line, f"link to {href} says {shown} {unit} but the file "
                f"is {actual} {unit}")


def check_pages(files, site_files):
    pages = {}
    for path in sorted(files):
        if path.endswith(".html"):
            text = read_text(path)
            if text is None:
                continue
            parser = Page()
            parser.feed(text)
            parser.close()
            pages[path] = parser

    for path, page in pages.items():
        # A Search Console verification file is one line of text, not a page.
        if page.has_html and not page.has_lang:
            problem(path, 0, "<html> has no lang attribute")
        for line, value in page.duplicate_ids:
            problem(path, line, f'id "{value}" is used more than once')
        for line, message in page.issues:
            problem(path, line, message)
        for line, url in page.urls:
            check_url(path, line, url, site_files, pages)
        for line, href, text in page.links:
            check_document_link(path, line, href, text, site_files)


def check_url(path, line, url, site_files, pages):
    if not url or is_external(url) or "{" in url:
        return
    parts = resolve(path, url)
    target = target_file(parts.path, site_files)
    if target is None:
        problem(path, line, f"{url} does not reach a file on the site")
        return
    fragment = unquote(parts.fragment)
    if fragment in BUILTIN_FRAGMENTS or fragment.startswith(":~:"):
        return
    if TIME_FRAGMENT.match(fragment) and target.endswith("meeting/index.html"):
        return
    if target in pages and fragment not in pages[target].ids:
        problem(path, line, f"{url}: no element with id \"{fragment}\" on "
                f"{target}")


def check_css(files, site_files):
    for path in sorted(files):
        if not path.endswith(".css"):
            continue
        base = SITE + "/" + path
        text = read_text(path)
        if text is None:
            continue
        text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group().count("\n"),
                      text, flags=re.S)
        for m in CSS_URL.finditer(text):
            url = m.group(1).strip()
            if is_external(url) or url.startswith("#"):
                continue
            line = text.count("\n", 0, m.start()) + 1
            if target_file(urlsplit(urljoin(base, url)).path,
                           site_files) is None:
                problem(path, line, f"url({url}) does not reach a file on the "
                        "site")


def check_sitemap_and_manifest(files, site_files):
    if "sitemap.xml" in files:
        text = read_text("sitemap.xml") or ""
        for m in re.finditer(r"<loc>\s*([^<]+?)\s*</loc>", text):
            loc = m.group(1)
            line = text.count("\n", 0, m.start()) + 1
            if not loc.startswith(SITE + "/"):
                problem("sitemap.xml", line, f"{loc} is not on {SITE}")
            elif target_file(urlsplit(loc).path, site_files) is None:
                problem("sitemap.xml", line, f"{loc} does not reach a file on "
                        "the site")
    if "site.webmanifest" in files:
        text = read_text("site.webmanifest") or ""
        for m in re.finditer(r'"src"\s*:\s*"([^"]+)"', text):
            line = text.count("\n", 0, m.start()) + 1
            url = urlsplit(urljoin(SITE + "/site.webmanifest", m.group(1)))
            if target_file(url.path, site_files) is None:
                problem("site.webmanifest", line,
                        f"{m.group(1)} does not reach a file on the site")


def main():
    root = subprocess.run(
        ["git", "rev-parse", "--show-toplevel"], capture_output=True,
        check=True, text=True,
    ).stdout.strip()
    os.chdir(root)
    files = []
    for path in tracked_files():
        if os.path.isfile(path):
            files.append(path)
        else:
            problem(path, 0, "is tracked but missing from disk (git rm it, or "
                    "restore it)")
    tracked = set(files)
    excluded = jekyll_excludes()
    site_files = {p for p in tracked if is_published(p, excluded)}
    check_line_endings(files)
    check_notes_stay_off_site(tracked, excluded)
    check_file_sizes(files)
    check_pages(tracked, site_files)
    check_css(tracked, site_files)
    check_sitemap_and_manifest(tracked, site_files)
    if problems:
        print(f"{len(problems)} problem(s) found:\n")
        for p in problems:
            print("  " + p)
        return 1
    print(f"No problems found in {len(files)} tracked files.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
