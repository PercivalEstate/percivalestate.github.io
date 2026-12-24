# percivalestate.github.io

The Percival Estate Community website, live at https://percivalestate.com/.

## Previewing it

Serve the repository root with any static server, for example:

```
python3 -m http.server 8765 --bind 127.0.0.1
```

and open http://127.0.0.1:8765/. Opening the files straight from disk is not
enough: some paths are root-relative, such as the icons and everything under
`/save-our-community-hall/`.

## Build

There is no build step. The files in this repository are what GitHub Pages
serves, so `assets/css/main.css` is edited directly rather than compiled from
anything. `_config.yml` only tells GitHub Pages' Jekyll run which notes files
to leave off the site.

## Checks

```
python3 .github/scripts/check_site.py
```

checks line endings, links and anchors inside the site, the size given for
each file in `documents/`, and that notes files stay off the site. It needs
only Python 3 and runs on every pull request and every push to `main`. The
script's opening comment lists everything it checks.

## Dependencies

- No JavaScript libraries. `assets/js/` is all first-party.
- Source Sans Pro, self-hosted in `assets/webfonts/` (SIL OFL 1.1)
- Font Awesome Free 6.7.2 brand glyphs, inlined as SVG in `index.html`
  (CC BY 4.0) -- the kit is deliberately not loaded
- Airtable embeds, loaded only when a panel is opened
- Google Analytics, which sets no cookie until the consent banner is accepted

## Tools

- The favicons were made with https://realfavicongenerator.net/.
- `google93c5e2cbbca9d79c.html` proves to Google Search Console who owns the
  site. Deleting it ends that access.

## Open work

The backlog is kept outside the repository. See [CLAUDE.md](CLAUDE.md) for
how the repository is put together and how to verify a change.

## Known issues

- Pushing a commit with large files can fail with `RPC failed; HTTP 400 curl 22`.
  Raising Git's HTTP buffer fixes it: `git config http.postBuffer 524288000`
  ([Stack Overflow](https://stackoverflow.com/questions/62753648/rpc-failed-http-400-curl-22-the-requested-url-returned-error-400-bad-request)).
