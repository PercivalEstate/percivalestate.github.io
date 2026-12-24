#!/usr/bin/env python3
"""Writes the home page's read-only Airtable views into the built page as tables.

    AIRTABLE_TOKEN=... python3 .github/scripts/airtable_tables.py _site/index.html

Run by .github/workflows/pages.yml on the copy of index.html that Jekyll has
just built, never on the one in the repository: what Airtable holds -- the
Team and Council contacts views name people -- must not end up in a commit.

Each view listed in airtable_tables.json replaces its <iframe>, the spinner in
front of it and any <noscript> link after it with a plain <table>. A visitor
then never loads Airtable for these panels: no embed bundle, no third-party
cookies, and the table is there with scripting off.

It asks Airtable for the same view the embed shows, so the same filter and
sort, and for the fields named in airtable_tables.json -- nothing else. One
request per view.

What is published is therefore decided here, not by the share settings in
Airtable: hiding a field in the view, or turning its share link off, no
longer takes anything off the site. Take the field out of the config
instead, or the view, whose panel then has its embed back and Airtable's
settings with it. That, like an edit in Airtable, reaches the site at the
next run: within a day, or at once by running the workflow by hand.

Nothing here is allowed to stop the site deploying. With no token, or if
Airtable cannot be reached, the page is left exactly as it was and every
panel keeps its embed; if one view fails -- an error, no answer within the
limits below, or more records than its cap in the config -- only that panel
keeps its embed. Either way the log says so, without repeating Airtable's
answer.

Standard library only, so the workflow has nothing to install.
"""

import contextlib
import csv
import datetime
import html
import json
import os
import re
import signal
import stat
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

CONFIG = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                      "airtable_tables.json")
API = "https://api.airtable.com/v0"

# Limits, so that whatever Airtable does the job finishes and deploys well
# inside the workflow's ten minutes. A view that runs out of any of them
# keeps its embed.
DEADLINE = 120         # seconds for everything this script asks Airtable
TIMEOUT = 30           # seconds for any one answer, start to last byte
MAX_BYTES = 5_000_000  # bytes in any one answer
MAX_PAGES = 10         # pages of records for any one view
# Airtable allows 5 requests a second per base, and answers a sixth with a 429
# and a 30-second lockout.
PAUSE = 0.25
LOCKOUT = 30

# When the time runs out: set by main(), read by get_json().
stop_at = float("inf")


class Failure(Exception):
    """A reason a view keeps its embed, worded for the log."""


def warn(message):
    # ::warning:: shows on the run's summary page as well as in the log.
    prefix = "::warning::" if os.environ.get("GITHUB_ACTIONS") else "warning: "
    print(prefix + message, flush=True)


@contextlib.contextmanager
def time_limit(seconds):
    """Stops whatever runs inside after `seconds`, even part-way through a
    read. The socket timeout alone would not: it starts again with every
    byte, so a server sending its headers a byte at a time could hold a
    request for as long as it liked."""
    main_thread = threading.current_thread() is threading.main_thread()
    if not (hasattr(signal, "setitimer") and main_thread):
        yield  # read_within() still checks the time between reads
        return

    def stop(signum, frame):
        raise Failure("answer too slow")

    previous = signal.signal(signal.SIGALRM, stop)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


def read_within(response, until):
    """The body, refusing one that is too big or still arriving at `until`.

    The socket timeout alone would not do: it is per read, so an answer
    trickling in a byte at a time would never trip it."""
    chunks, size = [], 0
    while True:
        if time.monotonic() > until:
            raise Failure("answer too slow")
        chunk = response.read1(65536)
        if not chunk:
            return b"".join(chunks)
        size += len(chunk)
        if size > MAX_BYTES:
            raise Failure("answer too large")
        chunks.append(chunk)


def error_code(error):
    """Airtable's one-word name for an error, such as UNKNOWN_FIELD_NAME.
    Only that: the rest of the body is not repeated in a public log."""
    try:
        body = json.loads(error.read(10000) or b"{}")
        code = body.get("error")
        code = code.get("type") if isinstance(code, dict) else code
    except (ValueError, AttributeError, OSError):
        return ""
    if isinstance(code, str) and re.fullmatch(r"[A-Z_]{1,50}", code):
        return code
    return ""


def get_json(url, token):
    request = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + token,
        "User-Agent": "percivalestate-site-build",
    })
    for attempt in (1, 2):
        left = stop_at - time.monotonic()
        if left < 1:
            raise Failure("out of time")
        wait = min(TIMEOUT, left)
        until = time.monotonic() + wait
        try:
            with time_limit(wait), \
                    urllib.request.urlopen(request, timeout=wait) as response:
                body = read_within(response, until)
        except urllib.error.HTTPError as error:
            # An error is also the open answer; close it once read. Its body
            # is read under the same limit: one trickling in would otherwise
            # hold the step as long as a slow success could.
            code = ""
            with error:
                try:
                    with time_limit(max(0.5, until - time.monotonic())):
                        code = error_code(error)
                except Failure:
                    pass
            busy = error.code == 429 or error.code >= 500
            time_left = stop_at - time.monotonic()
            if attempt == 1 and busy and time_left > LOCKOUT + TIMEOUT:
                time.sleep(LOCKOUT)
                continue
            raise Failure(f"HTTP {error.code} {code}".strip())
        except (urllib.error.URLError, OSError) as error:
            reason = getattr(error, "reason", error)
            raise Failure(f"no answer ({type(reason).__name__})")
        try:
            return json.loads(body)
        except ValueError:
            raise Failure("answer was not JSON")


def fetch_records(base, view, token, get=get_json):
    """Every record in the view, in its order, with only the listed fields.

    Asks for one more record than the view's cap allows, so a view that has
    grown past it -- a filter changed in Airtable, say -- costs one request
    to notice and is refused rather than published."""
    cap = view["maxRecords"]
    records, offset, seen = [], None, set()
    for _ in range(MAX_PAGES):
        params = [("view", view["view"]), ("maxRecords", str(cap + 1)),
                  ("pageSize", str(min(100, cap + 1)))]
        params += [("fields[]", field["name"]) for field in view["fields"]]
        if any(field["type"] == "linked" for field in view["fields"]):
            # Linked records come back as record ids in JSON. As strings they
            # come back as the names Airtable shows, in the same request,
            # rather than costing a second request to look the names up.
            params += [("cellFormat", "string"), ("timeZone", "Europe/London"),
                       ("userLocale", "en-gb")]
        if offset:
            params.append(("offset", offset))
        url = (f"{API}/{base}/{view['table']}?"
               + urllib.parse.urlencode(params))
        page = get(url, token)
        if not (isinstance(page, dict)
                and isinstance(page.get("records", []), list)):
            raise Failure("answer was not a list of records")
        records += page.get("records", [])
        if len(records) > cap:
            raise Failure(f"more than {cap} records, the cap set for it in "
                          "airtable_tables.json")
        offset = page.get("offset")
        if not offset:
            return records
        if offset in seen:
            raise Failure("Airtable repeated a page")
        seen.add(offset)
        time.sleep(PAUSE)
    raise Failure(f"more than {MAX_PAGES} pages")


# Cells. Each field in the config has a type saying how its value is shown.
# Anything Airtable hands back as a list (a lookup, a multiple select) is
# shown item by item, comma-separated; linked records arrive as one string of
# names (see fetch_records) and are shown as a list.

def esc(text):
    return html.escape(str(text), quote=True)


# Not \S: a no-break space is whitespace to Python but nowhere to wrap to a
# browser, so a run joined by them counts as one long word.
LONG_RUN = re.compile(r"[^ \t\n]{30,}")


def soft(text):
    """Escaped text, with a place to wrap every 30 characters of any longer
    run without a space -- so no single word, however it got into Airtable,
    can make a table wider than its panel."""
    out, last = [], 0
    for match in LONG_RUN.finditer(text):
        run = match.group(0)
        out.append(esc(text[last:match.start()]))
        out.append("<wbr>".join(esc(run[i:i + 30])
                                for i in range(0, len(run), 30)))
        last = match.end()
    out.append(esc(text[last:]))
    return "".join(out)


def link(href, text, external=True):
    extra = ' target="_blank" rel="noopener"' if external else ""
    return f'<a href="{esc(href)}"{extra}>{breakable(text)}</a>'


def breakable(address):
    """An address, free to wrap where it divides: before an @ or a dot, after
    a slash. Without these a table sizes the column to the whole address, and
    a narrow panel either overflows or splits it mid-word."""
    pieces = re.split(r"(?<=/)(?=[^/])|(?=[@.][^.\s])", str(address))
    return "<wbr>".join(soft(piece) for piece in pieces)


def show_date(value):
    try:
        day = datetime.date.fromisoformat(str(value)[:10])
    except ValueError:
        return soft(value)
    return (f'<time datetime="{day.isoformat()}">'
            f'{day.day} {day:%B} {day.year}</time>')


# Control characters have no business in a page; a line break means
# something only in long text, and anywhere else becomes a space.
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean(text, kind=""):
    text = CONTROL.sub("", str(text)).replace("\r\n", "\n").replace("\r", "\n")
    return text if kind == "longtext" else re.sub(r"\s*\n\s*", " ", text)


def show_one(value, kind):
    if isinstance(value, dict):
        # A collaborator, a button or a barcode: whatever it calls itself.
        value = (value.get("name") or value.get("label")
                 or value.get("text") or "")
    if value is None or value == "":
        return ""
    if isinstance(value, bool):
        return "Yes" if value else ""
    text = clean(value, kind).strip()
    if kind == "url":
        if re.match(r"https?://", text, re.I):
            # Shown without the scheme, as the embed does not wrap a long one.
            label = re.sub(r"^https?://(www\.)?", "", text, flags=re.I)
            return link(text, label.rstrip("/"))
        return soft(text)
    if kind == "email":
        if re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", text):
            return link("mailto:" + text, text, external=False)
        return soft(text)
    if kind == "phone":
        digits = re.sub(r"[^\d+]", "", text)
        if digits:
            return link("tel:" + digits, text, external=False)
        return soft(text)
    if kind == "date":
        return show_date(text)
    if kind == "longtext":
        paragraphs = re.split(r"\n\s*\n", text)
        return "<br><br>".join(
            "<br>".join(linkify(line) for line in p.split("\n"))
            for p in paragraphs if p.strip())
    return soft(text)


# A web address in running text, as Airtable links it. The match is greedy
# and the full stop, comma or bracket that ends the sentence around it is
# taken off afterwards, which keeps this linear however the text is made.
URL_IN_TEXT = re.compile(r"https?://[^\s<>\"]+", re.I)
TRAILING = ".,;:!?)]"


def linkify(line):
    out, last = [], 0
    for match in URL_IN_TEXT.finditer(line):
        url = match.group(0).rstrip(TRAILING)
        if len(url) < len("https://x"):
            continue
        out.append(soft(line[last:match.start()]))
        out.append(link(url, url))
        last = match.start() + len(url)
    out.append(soft(line[last:]))
    return "".join(out)


def show(value, kind):
    if kind == "checkbox":
        return "Yes" if value is True else ""
    if kind == "linked" and isinstance(value, str):
        # Airtable joins the names with commas and quotes any name that has
        # a comma of its own ("Food Waste Bin - Flats 1-16, Percival St"),
        # as in a CSV file. Several names are a list, so that a long one
        # wrapping on a phone is not mistaken for the start of the next.
        names = [n.strip() for n in
                 next(csv.reader([clean(value)], skipinitialspace=True), [])
                 if n.strip()]
        if len(names) > 1:
            items = "".join(f"<li>{soft(n)}</li>" for n in names)
            return f"<ul>{items}</ul>"
        return soft(names[0]) if names else ""
    if isinstance(value, list):
        parts = [show_one(item, kind) for item in value]
        return ", ".join(part for part in parts if part)
    return show_one(value, kind)


def render(view, records, caption, href, newline):
    """The view as a table. The first field heads each row, as in Airtable.

    The caption is the title the iframe had, so a screen reader announces
    the table as it announced the embed.

    A url field marked "linksFirst" is not given a column of its own: it
    becomes the link on the row's heading instead, which says where it goes
    better than a long address does, and keeps the table narrow.
    """
    heading_link = next((f["name"] for f in view["fields"]
                         if f.get("linksFirst")), None)
    fields = [f for f in view["fields"] if not f.get("linksFirst")]
    lines = [
        '<div class="data-table">',
        "<table>",
        f"<caption>{esc(caption)}</caption>",
        "<thead><tr>" + "".join(
            f'<th scope="col">{esc(f.get("label", f["name"]))}</th>'
            for f in fields) + "</tr></thead>",
        "<tbody>",
    ]
    for record in records:
        cells = record.get("fields") if isinstance(record, dict) else None
        if not isinstance(cells, dict):
            raise Failure("a record had no fields")
        row = []
        for i, field in enumerate(fields):
            content = show(cells.get(field["name"]), field["type"])
            if i == 0:
                row_link = str(cells.get(heading_link) or "").strip()
                if content and re.match(r"https?://", row_link, re.I):
                    content = (f'<a href="{esc(row_link)}" target="_blank" '
                               f'rel="noopener">{content}</a>')
                row.append(f'<th scope="row">{content}</th>')
            elif content:
                label = esc(field.get("label", field["name"]))
                row.append(f'<td data-label="{label}">{content}</td>')
            else:
                # Kept so the columns line up; hidden when the table is
                # stacked on a phone, where an empty label would be noise.
                row.append("<td></td>")
        lines.append("<tr>" + "".join(row) + "</tr>")
    lines += ["</tbody>", "</table>"]
    if view.get("more"):
        # For what the table leaves out -- attachments, whose Airtable
        # addresses stop working within hours -- the view itself, one tap
        # away for whoever wants it.
        lines.append(f"<p>{link(href, view['more'])}</p>")
    lines.append("</div>")
    return newline.join(lines)


def find_embed(page, base, view):
    """The span of index.html the table replaces and the iframe's title.

    From the spinner in front of the iframe to the end of the iframe, or of
    the <noscript> link straight after it if there is one. Without the
    spinner the replacement is refused: main.js only takes a spinner down
    when its iframe loads, so it would be left turning for good.
    """
    src = re.escape(f"https://airtable.com/embed/{base}/{view['share']}")
    iframe = re.search(
        r'<iframe\b[^>]*\bdata-src="' + src + r'"[^>]*>\s*</iframe>', page)
    if not iframe:
        return None
    spinner_id = re.search(r'\bdata-spinner="([^"]+)"', iframe.group(0))
    if not spinner_id:
        return None
    spinner = re.search(
        r'<div id="' + re.escape(spinner_id.group(1)) + r'" class="embed-'
        r'loading">\s*<div class="spinner"></div>\s*<p>[^<]*</p>\s*</div>\s*',
        page)
    title = re.search(r'\btitle="([^"]*)"', iframe.group(0))
    if not spinner or spinner.end() != iframe.start() or not title:
        return None
    end = iframe.end()
    noscript = re.match(r"\s*<noscript>.*?</noscript>", page[end:], re.S)
    if noscript:
        end += noscript.end()
    return spinner.start(), end, html.unescape(title.group(1))


def write_atomically(path, text):
    """Replaces the file in one step, so that whatever stops this script
    part-way -- the workflow step's time limit, a crash -- leaves the page
    Jekyll built whole, and the site deploys with its embeds.

    The temporary file sits beside the page so that the replacement is a
    rename, and its name starts with a dot because upload-pages-artifact
    leaves dotfiles out: even one left behind by a kill is never published.
    """
    folder, name = os.path.split(os.path.abspath(path))
    handle, temp = tempfile.mkstemp(prefix=f".{name}.", suffix=".tmp",
                                    dir=folder)
    try:
        with os.fdopen(handle, "w", encoding="utf-8", newline="") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(temp, stat.S_IMODE(os.stat(path).st_mode))
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def main(argv, get=get_json):
    global stop_at
    if len(argv) != 2:
        sys.exit("usage: airtable_tables.py PATH/TO/index.html")
    path = argv[1]
    with open(CONFIG, encoding="utf-8") as f:
        config = json.load(f)
    token = os.environ.get("AIRTABLE_TOKEN", "").strip()
    if not token:
        warn("AIRTABLE_TOKEN is not set, so every panel keeps its Airtable "
             "embed.")
        return 0

    # A step that runs out of time is sent SIGINT, then SIGTERM. Either way,
    # unwind rather than vanish, so that write_atomically() can tidy up.
    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, lambda signum, frame: sys.exit(1))

    # newline="" keeps index.html's CRLF line endings as they are.
    with open(path, encoding="utf-8", newline="") as f:
        page = f.read()
    newline = "\r\n" if "\r\n" in page else "\n"

    stop_at = time.monotonic() + DEADLINE
    done = 0
    for n, view in enumerate(config["views"]):
        name = view["panel"]
        found = find_embed(page, config["base"], view)
        if not found:
            warn(f"{name}: could not find its embed and spinner in {path}; "
                 "left as it is.")
            continue
        if time.monotonic() > stop_at:
            warn(f"{name}: out of time before asking Airtable; the panel "
                 "keeps its embed.")
            continue
        if n:
            time.sleep(PAUSE)
        try:
            records = fetch_records(config["base"], view, token, get)
            start, end, caption = found
            share = f"https://airtable.com/{config['base']}/{view['share']}"
            table = render(view, records, caption, share, newline)
        except Failure as error:
            warn(f"{name}: {error}; the panel keeps its embed.")
            continue
        except Exception as error:  # noqa: BLE001 -- any failure keeps the embed
            # Only the kind of error: its text could quote Airtable's answer.
            warn(f"{name}: {type(error).__name__}; the panel keeps its embed.")
            continue
        page = page[:start] + table + page[end:]
        print(f"{name}: {len(records)} records", flush=True)
        done += 1

    if done:
        write_atomically(path, page)
    print(f"{done} of {len(config['views'])} views written as tables.",
          flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
