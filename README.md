# yuzono-hoshi-extensions

Anime extensions for [Hoshi](https://github.com/Abenezer-Fekadu/Hoshi), ported by
hand from [Yuzono's](https://github.com/yuzono/anime-repo) Aniyomi Kotlin sources.

Aniyomi extensions are compiled Android APKs written in Kotlin, so nothing can be
converted automatically — each one has to be read and rewritten as a Hoshi
JavaScript source. Everything in this repository was checked against the live
site: browse, search, details and the episode list all return real data, and the
stream URLs were resolved to confirm they come back.

## Using in Hoshi

1. In Hoshi, go to **Extensions → Add repository**
2. Enter:
   ```text
   https://raw.githubusercontent.com/kaizokuDono/yuzono-hoshi-extensions/main/extensions/index.json
   ```
3. Install the extensions you want

## What is in here

| Extension | Site | Ported from |
| --- | --- | --- |
| `en_animeheaven` | animeheaven.me | `src/en/animeheaven/AnimeHeaven.kt`, `Filters.kt` |
| `en_animesuge` | animesuge.cz | `lib-multisrc/anikototheme` + `src/en/animesuge` |
| `en_kickassanime` | kaa.al | `src/en/kickassanime/KickAssAnime.kt`, `Dto.kt` |
| `en_reanime` | reanime.cz | `src/en/reanime/ReAnime.kt`, `Dto.kt` |

Each `main.js` opens with a comment mapping the Kotlin methods onto Hoshi's, and
marks the places where the port deliberately differs.

Two limits worth knowing:

- **ReAnime** browses, searches and lists episodes, but cannot play them. The
  video sits behind FlixCloud's WebAssembly + AES encryption, which needs a WASM
  runtime Hoshi's sandbox does not have, so `streams()` explains that instead of
  failing silently.
- **AnimeSuge** decrypts its MegaPlay source list with an AES-256-CBC
  implementation written out in the extension itself, since the sandbox has no
  crypto of its own.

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
