#!/usr/bin/env python3
"""Convert Yuzono's Aniyomi index.min.json into a Hoshi extension repo.

Zero third-party dependencies: uses only Python's standard library.

NOTE: Yuzono/Aniyomi extensions are compiled Android APKs (Kotlin/JVM). Their
scraping logic does NOT live in index.min.json, so generated entries are valid
Hoshi anime metadata stubs that load cleanly and report an informative error
when invoked, unless an actual Hoshi JS implementation is supplied via
--impl <id>=<path>.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

DEFAULT_INDEX_URL = "https://raw.githubusercontent.com/yuzono/anime-repo/repo/index.min.json"
DEFAULT_REPO_NAME = "Yuzono Anime (Hoshi format)"

LANG_CODE_RE = re.compile(r"^[a-z]{2,3}(-[a-z0-9]+)?$")
ID_RE = re.compile(r"^[a-z][a-z0-9_]*$")

# Extra CDN/API hosts required by implemented Hoshi extensions.
EXTRA_HOSTS_BY_ID = {
    "en_reanime": [
        "reanime.cz",
        "*.reanime.cz",
        "s4.anilist.co",
        "image.tmdb.org",
    ],
    "en_animeheaven": [
        "animeheaven.me",
        "*.animeheaven.me",
    ],
}

# Extensions that can never work in Hoshi's JS sandbox: torrent-, debrid- and
# Stremio-based sources, self-hosted servers, and Google Drive (OAuth).
UNSUPPORTED_IDS = {
    "all_debridindex",
    "all_googledrive",
    "all_googledriveindex",
    "all_hentaitorrent",
    "all_jellyfin",
    "all_nyaatorrent",
    "all_ptorrent",
    "all_stremio",
    "all_subsplease",
    "all_torbox",
    "all_torrentio",
    "all_torrentioanime",
}


def clean_display_name(raw_name: str) -> str:
    prefix = "Aniyomi: "
    return raw_name[len(prefix) :].strip() if raw_name.startswith(prefix) else raw_name.strip()


def make_hoshi_id(pkg: str, used: set[str]) -> str:
    """Derive a schema-valid, collision-free Hoshi id from an Aniyomi pkg."""
    parts = pkg.split(".")
    raw = "_".join(parts[4:]) if len(parts) >= 6 else parts[-1]
    slug = re.sub(r"[^a-z0-9]+", "_", raw.lower()).strip("_")
    if not slug or not slug[0].isalpha():
        slug = f"ext_{slug}" if slug else "ext"
    candidate = slug
    counter = 2
    while candidate in used:
        candidate = f"{slug}_{counter}"
        counter += 1
    if not ID_RE.match(candidate):
        raise ValueError(f"Generated invalid Hoshi id {candidate!r} from {pkg!r}")
    used.add(candidate)
    return candidate


def normalize_languages(pkg_lang: str, source_langs: list[str]) -> tuple[str, list[str] | None]:
    raw_langs = [l.lower() for l in source_langs if l]
    unique_valid: list[str] = []
    seen: set[str] = set()
    for lang in raw_langs:
        if lang == "other":
            continue
        if LANG_CODE_RE.match(lang) and lang not in seen:
            seen.add(lang)
            unique_valid.append(lang)

    pkg_l = pkg_lang.lower()
    if pkg_l == "other":
        pkg_l = "all"

    if pkg_l == "all" or len(unique_valid) > 1:
        language = "all"
        if len(unique_valid) > 1:
            languages = unique_valid
        elif unique_valid and unique_valid[0] != "all":
            languages = unique_valid
        else:
            languages = None
        return language, languages

    if unique_valid:
        return unique_valid[0], None
    return (pkg_l if LANG_CODE_RE.match(pkg_l) else "all"), None


def extract_hosts(sources: list[dict[str, Any]], extra: list[str] | None = None) -> list[str]:
    hosts: list[str] = []
    seen: set[str] = set()

    def add(host: str) -> None:
        h = host.strip().lower()
        if h and h not in seen:
            seen.add(h)
            hosts.append(h)

    for src in sources:
        url = src.get("baseUrl", "")
        if not url:
            continue
        parsed = urlparse(url)
        if parsed.hostname:
            add(parsed.hostname)

    for h in extra or []:
        add(h)

    return hosts


def pick_icon_char(name: str) -> str:
    for ch in name.strip():
        if ch.isalnum():
            return ch.upper() if ch.isascii() else ch
    return "A"


def render_stub_js(ext: dict[str, Any], display_name: str, hoshi_id: str) -> str:
    msg = (
        f"{display_name} ({ext['pkg']}) was imported as a metadata stub "
        f"from Yuzono index.min.json. Aniyomi extensions are Android APKs; "
        f"implement Hoshi scraping logic in extensions/sources/{hoshi_id}/main.js."
    )
    msg_literal = json.dumps(msg, ensure_ascii=False)
    return (
        '/// <reference path="../../hoshi.d.ts" />\n'
        "\n"
        f"// Metadata stub generated from Yuzono index.min.json for {ext['pkg']}.\n"
        "// Original APKs are written in Kotlin/JVM and cannot run directly in Hoshi.\n"
        f"const _stubMessage = {msg_literal};\n"
        "\n"
        "function _notImplemented() {\n"
        "  throw new Error(_stubMessage);\n"
        "}\n"
        "\n"
        "registerSource({\n"
        "  browse: async function () { _notImplemented(); },\n"
        "  search: async function () { _notImplemented(); },\n"
        "  details: async function () { _notImplemented(); },\n"
        "  streams: async function () { _notImplemented(); },\n"
        "});\n"
    )


def build_manifest(
    ext: dict[str, Any],
    hoshi_id: str,
    *,
    is_implemented: bool = False,
    extra_hosts: list[str] | None = None,
) -> dict[str, Any]:
    display_name = clean_display_name(ext["name"])
    parts = ext["pkg"].split(".")
    pkg_lang = parts[4] if len(parts) >= 6 else ext.get("lang", "all")
    sources = ext.get("sources", [])
    source_langs = [s["lang"] for s in sources if s.get("lang")]
    language, languages = normalize_languages(pkg_lang, source_langs)
    hosts = extract_hosts(sources, extra=extra_hosts)

    primary_url = next((s["baseUrl"] for s in sources if s.get("baseUrl")), "")
    torrent_note = " (torrent-based source in Aniyomi)" if ext.get("torrent") else ""
    if is_implemented:
        if hoshi_id == "en_reanime":
            desc = (
                f"Anime catalogue from {display_name} ({primary_url}). "
                f"Converted from Yuzono {ext['pkg']} v{ext['version']} "
                f"with the Hoshi JS implementation from hoshi-extensions. "
                f"Browse, search and find episodes; streaming is blocked by the site's encryption."
            )
        else:
            desc = (
                f"Anime from {display_name} ({primary_url}). "
                f"Converted from Yuzono {ext['pkg']} v{ext['version']} "
                f"with a working Hoshi JS implementation."
            )
        author = "Abenezer Fekadu"
    else:
        url_part = f" ({primary_url})" if primary_url else ""
        desc = (
            f"Metadata stub converted from Yuzono {ext['pkg']} "
            f"v{ext['version']}{url_part}{torrent_note}. "
            f"Original APK is Kotlin; JS scraper not yet implemented."
        )
        author = "Abenezer Fekadu"

    manifest: dict[str, Any] = {
        "id": hoshi_id,
        "name": display_name,
        "version": max(1, int(ext["code"])),
        "apiVersion": 1,
        "language": language,
    }
    if languages:
        manifest["languages"] = languages
    manifest["types"] = ["anime"]
    manifest["description"] = desc
    manifest["author"] = author
    manifest["icon"] = pick_icon_char(display_name)
    manifest["hosts"] = hosts
    manifest["minRequestIntervalMs"] = 500
    if int(ext.get("nsfw", 0)) == 1:
        manifest["adult"] = True
    return manifest


def parse_impl_arg(items: list[str]) -> dict[str, Path]:
    mapping: dict[str, Path] = {}
    for item in items:
        if "=" not in item:
            raise ValueError(f"Expected <id>=<path> for --impl, got {item!r}")
        ext_id, path_str = item.split("=", 1)
        path = Path(path_str)
        if not path.is_file():
            raise FileNotFoundError(f"Implementation file not found: {path}")
        mapping[ext_id.strip()] = path
    return mapping


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--input",
        type=Path,
        help="Path to local Yuzono index.min.json (downloads from GitHub if omitted).",
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_INDEX_URL,
        help="URL to download index.min.json from when --input is omitted.",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="Output repository root (default: parent of tools/).",
    )
    parser.add_argument(
        "--repo-name",
        default=DEFAULT_REPO_NAME,
        help="Display name stored in repository.json and index.json.",
    )
    parser.add_argument(
        "--impl",
        action="append",
        default=[],
        help="Optional working Hoshi JS file to embed: <hoshi_id>=<path/to/main.js>.",
    )
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Remove existing extensions/built and extensions/sources before generating.",
    )
    args = parser.parse_args()

    impl_map = parse_impl_arg(args.impl)

    if args.input:
        raw_text = args.input.read_text(encoding="utf-8")
    else:
        with urllib.request.urlopen(args.url, timeout=30) as resp:
            raw_text = resp.read().decode("utf-8")

    exts = json.loads(raw_text)

    ext_dir = args.out / "extensions"
    built_dir = ext_dir / "built"
    sources_dir = ext_dir / "sources"

    if args.clean:
        if built_dir.exists():
            shutil.rmtree(built_dir)
        if sources_dir.exists():
            shutil.rmtree(sources_dir)

    built_dir.mkdir(parents=True, exist_ok=True)
    sources_dir.mkdir(parents=True, exist_ok=True)

    used_ids: set[str] = set()
    index_entries: list[dict[str, Any]] = []
    implemented_ids: list[str] = []

    for ext in exts:
        hoshi_id = make_hoshi_id(ext["pkg"], used_ids)
        if hoshi_id in UNSUPPORTED_IDS:
            continue
        display_name = clean_display_name(ext["name"])
        impl_path = impl_map.get(hoshi_id)
        is_impl = impl_path is not None

        extra_hosts = EXTRA_HOSTS_BY_ID.get(hoshi_id) if is_impl else None
        manifest = build_manifest(
            ext,
            hoshi_id,
            is_implemented=is_impl,
            extra_hosts=extra_hosts,
        )

        src_folder = sources_dir / hoshi_id
        src_folder.mkdir(parents=True, exist_ok=True)
        src_manifest = {"$schema": "../../schema/manifest.schema.json", **manifest}
        (src_folder / "manifest.json").write_text(
            json.dumps(src_manifest, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

        if is_impl and impl_path is not None:
            js_bytes = impl_path.read_bytes()
            implemented_ids.append(hoshi_id)
        else:
            js_bytes = render_stub_js(ext, display_name, hoshi_id).encode("utf-8")

        (src_folder / "main.js").write_bytes(js_bytes)
        (built_dir / f"{hoshi_id}.js").write_bytes(js_bytes)

        sha256 = hashlib.sha256(js_bytes).hexdigest()
        index_entries.append(
            {
                "manifest": manifest,
                "script": f"built/{hoshi_id}.js",
                "sha256": sha256,
            }
        )

    index_entries.sort(key=lambda item: item["manifest"]["id"])

    repo_json = {"name": args.repo_name}
    (ext_dir / "repository.json").write_text(
        json.dumps(repo_json, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    index_json = {"name": args.repo_name, "extensions": index_entries}
    (ext_dir / "index.json").write_text(
        json.dumps(index_json, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    print(
        f"Generated {len(index_entries)} extensions in {ext_dir} "
        f"({len(implemented_ids)} implemented: {implemented_ids or 'none'}, "
        f"{len(index_entries) - len(implemented_ids)} metadata stubs)."
    )


if __name__ == "__main__":
    main()
