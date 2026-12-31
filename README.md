# yuzono-hoshi-extensions

Anime extensions for [Hoshi](https://github.com/Abenezer-Fekadu/Hoshi), ported by
hand from [Yuzono's](https://github.com/yuzono/anime-repo) Aniyomi Kotlin sources.

Aniyomi extensions are compiled Android APKs written in Kotlin, so nothing can be
converted automatically — each one has to be read and rewritten as a Hoshi
JavaScript source.

## Using in Hoshi

1. In Hoshi, go to **Extensions → Add repository**
2. Enter:
   ```text
   https://raw.githubusercontent.com/kaizokuDono/yuzono-hoshi-extensions/main/extensions/index.json
   ```
3. Install the extensions you want

## What is in here

| Extension | Site | Label |
| --- | --- | --- |
| `en_animeheaven` | animeheaven.me |  |
| `en_animesuge` | 4gmkc.mysubsplay.com |  |
| `en_hahomoe` | haho.moe |  |
| `en_hstream` | hstream.moe |  |
| `en_kickassanime` | bl.krussdomi.com |  |
| `en_reanime` | image.tmdb.org | Not working |

## How each one was checked

Nothing goes in here on the strength of its code reading correctly. Every
extension is run against the live site and has to pass each of these:

| Stage | What has to happen |
| --- | --- |
| browse | both the popular and the latest listing return titles |
| search | a title the site just listed can be found again by name |
| filters | the filters are well formed, and a filtered search returns titles |
| details | a title gives its name and its episodes, first episode first |
| content | the first, middle and last episode each return a stream list |
| play | the stream of each of those three really answers |
| locate | a pasted address resolves to the id the details use |

**ReAnime** passes everything up to `play`. Its video sits behind FlixCloud's
WebAssembly + AES encryption, which needs a runtime Hoshi's sandbox does not
have, so the catalogue works and nothing plays. It is labelled for that, and
`streams()` says the same thing if it is called anyway.

**AnimeSuge** decrypts MegaPlay's source list with an AES-256-CBC implementation
written out in the extension itself, for the same reason: no crypto in the sandbox.

**haho.moe** is the plainest player here: an episode page holds an iframe, and
the iframe holds one `<source>` per quality pointing straight at the video file.

**hstream.moe** needs two steps. Opening an episode sets a session and an
XSRF-TOKEN cookie, and the page carries the episode's id in a hidden input;
posting both to `/player/api` gives the hosts the video sits on and the path to
it, after which the file is a plain address. The token has to travel as a header
*and* the session cookie has to go with it, or the site answers "CSRF token
mismatch".

Hoshi only lets an extension reach the hosts its manifest lists, so each one was
also run past a check that resolves its covers and streams and compares where
they came from against what it declared. These players hand out a different
subdomain per request, which is why the manifests list wildcards.

## Labels

An extension can say how well it works, and Hoshi 0.19.1 and newer show that as
a label in the list, on the extension's page and next to the titles that use it:

```json
"status": "broken",
"statusNote": "You can look up titles and episodes, but no video plays."
```

`outdated` means the site changed and some things fail; `broken` means what
people install it for does not work; `obsolete` means it will not be fixed.
Leave both out when everything works. The label is read from this repository,
so changing it reaches everybody without an update — `version` only goes up when
the code does.

## Repository structure

```text
.
├── README.md
├── tools/
│   ├── convert_yuzono.py      # generates metadata stubs for the whole index
│   └── validate_index.py      # schema, parity and SHA-256 validator
└── extensions/
    ├── hoshi.d.ts             # Hoshi JS runtime type definitions
    ├── repository.json        # repository display name
    ├── index.json             # the index Hoshi reads
    ├── schema/
    │   └── manifest.schema.json
    ├── built/
    │   └── <id>.js            # the script index.json points at
    └── sources/
        └── <id>/
            ├── manifest.json
            ├── icon.png       # square, 128 px, under 30 kB
            └── main.js
```

`built/<id>.js` has to be byte-identical to `sources/<id>/main.js`, and
`index.json` records its SHA-256 — `tools/validate_index.py` checks both.

## Validating

```bash
python3 tools/validate_index.py
```

`tools/convert_yuzono.py` is kept for reference only. It generates a stub for
every extension in the Yuzono index — running it would add back around 250
entries that throw "not implemented" as soon as the app calls them.
