#!/usr/bin/env python3
"""Validate a Hoshi extension repository against manifest.schema.json and SHA-256 hashes."""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

ID_RE = re.compile(r"^[a-z][a-z0-9_]*$")
LANG_RE = re.compile(r"^[a-z]{2,3}(-[a-z0-9]+)?$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
VERSION_KEY_RE = re.compile(r"^[0-9]+$")

ALLOWED_MANIFEST_KEYS = {
    "$schema",
    "id",
    "name",
    "version",
    "changes",
    "apiVersion",
    "language",
    "languages",
    "types",
    "description",
    "author",
    "icon",
    "hosts",
    "minRequestIntervalMs",
    "settings",
    "adult",
    "content",
    "status",
    "statusNote",
}
REQUIRED_MANIFEST_KEYS = {
    "id",
    "name",
    "version",
    "apiVersion",
    "language",
    "types",
    "hosts",
}


def validate_manifest(m: Any, ctx: str, errors: list[str]) -> None:
    if not isinstance(m, dict):
        errors.append(f"{ctx}: manifest must be an object")
        return

    extra = set(m.keys()) - ALLOWED_MANIFEST_KEYS
    if extra:
        errors.append(f"{ctx}: unexpected manifest keys: {sorted(extra)}")

    missing = REQUIRED_MANIFEST_KEYS - set(m.keys())
    if missing:
        errors.append(f"{ctx}: missing required manifest keys: {sorted(missing)}")

    ext_id = m.get("id")
    if not isinstance(ext_id, str) or not ID_RE.match(ext_id):
        errors.append(f"{ctx}: invalid id {ext_id!r}")

    if not isinstance(m.get("name"), str) or not m["name"]:
        errors.append(f"{ctx}: name must be a non-empty string")

    ver = m.get("version")
    if type(ver) is not int or ver < 1:
        errors.append(f"{ctx}: version must be integer >= 1, got {ver!r}")

    if m.get("apiVersion") != 1 or type(m.get("apiVersion")) is not int:
        errors.append(f"{ctx}: apiVersion must be const 1, got {m.get('apiVersion')!r}")

    if not isinstance(m.get("language"), str) or not m["language"]:
        errors.append(f"{ctx}: language must be a non-empty string")

    status = m.get("status")
    if status is not None and status not in {"outdated", "broken", "obsolete"}:
        errors.append(f"{ctx}: status must be outdated, broken or obsolete, got {status!r}")
    if "statusNote" in m and not isinstance(m["statusNote"], str):
        errors.append(f"{ctx}: statusNote must be a string")
    if "statusNote" in m and status is None:
        errors.append(f"{ctx}: statusNote without a status")

    if "languages" in m:
        langs = m["languages"]
        if not isinstance(langs, list) or len(langs) != len(set(langs)):
            errors.append(f"{ctx}: languages must be a unique array")
        else:
            for l in langs:
                if not isinstance(l, str) or not LANG_RE.match(l):
                    errors.append(f"{ctx}: invalid language entry {l!r}")

    types = m.get("types")
    if (
        not isinstance(types, list)
        or not types
        or len(types) != len(set(types))
        or any(t not in ("anime", "manga") for t in types)
    ):
        errors.append(f"{ctx}: invalid types {types!r}")

    hosts = m.get("hosts")
    if not isinstance(hosts, list) or any(not isinstance(h, str) for h in hosts):
        errors.append(f"{ctx}: hosts must be a string array")

    for opt_str in ("$schema", "description", "author", "icon"):
        if opt_str in m and not isinstance(m[opt_str], str):
            errors.append(f"{ctx}: {opt_str} must be a string")

    if "minRequestIntervalMs" in m:
        val = m["minRequestIntervalMs"]
        if type(val) is not int or val < 0:
            errors.append(f"{ctx}: minRequestIntervalMs must be integer >= 0")

    if "adult" in m and type(m["adult"]) is not bool:
        errors.append(f"{ctx}: adult must be boolean")

    if "changes" in m:
        ch = m["changes"]
        if not isinstance(ch, dict) or any(
            not VERSION_KEY_RE.match(str(k)) or not isinstance(v, str) for k, v in ch.items()
        ):
            errors.append(f"{ctx}: invalid changes object")


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    ext_dir = repo_root / "extensions"
    index_path = ext_dir / "index.json"
    repo_json_path = ext_dir / "repository.json"

    errors: list[str] = []

    repo_data = json.loads(repo_json_path.read_text(encoding="utf-8"))
    index_data = json.loads(index_path.read_text(encoding="utf-8"))

    if not isinstance(index_data.get("name"), str) or not index_data["name"]:
        errors.append("index.json: name must be a non-empty string")
    if index_data.get("name") != repo_data.get("name"):
        errors.append("index.json name does not match repository.json name")

    entries = index_data.get("extensions")
    if not isinstance(entries, list):
        print("FAIL: index.json extensions must be a list", file=sys.stderr)
        sys.exit(1)

    seen_ids: set[str] = set()
    multi_lang = 0
    adult_count = 0
    total_hosts = 0

    for i, entry in enumerate(entries):
        ctx = f"entry[{i}]"
        if set(entry.keys()) != {"manifest", "script", "sha256"}:
            errors.append(f"{ctx}: keys must be manifest, script, sha256; got {sorted(entry.keys())}")
            continue

        manifest = entry["manifest"]
        validate_manifest(manifest, ctx, errors)
        ext_id = manifest.get("id", f"<invalid-{i}>")
        ctx = f"extension[{ext_id}]"

        if ext_id in seen_ids:
            errors.append(f"{ctx}: duplicate id")
        seen_ids.add(ext_id)

        if "languages" in manifest:
            multi_lang += 1
        if manifest.get("adult"):
            adult_count += 1
        total_hosts += len(manifest.get("hosts", []))

        script_rel = entry["script"]
        expected_sha = entry["sha256"]
        if not isinstance(expected_sha, str) or not SHA256_RE.match(expected_sha):
            errors.append(f"{ctx}: invalid sha256 {expected_sha!r}")

        built_path = ext_dir / script_rel
        if not built_path.is_file():
            errors.append(f"{ctx}: missing script file {built_path}")
            continue

        built_bytes = built_path.read_bytes()
        actual_sha = hashlib.sha256(built_bytes).hexdigest()
        if actual_sha != expected_sha:
            errors.append(f"{ctx}: sha256 mismatch ({actual_sha} != {expected_sha})")

        src_dir = ext_dir / "sources" / ext_id
        src_manifest_path = src_dir / "manifest.json"
        src_main_path = src_dir / "main.js"
        if not src_manifest_path.is_file():
            errors.append(f"{ctx}: missing {src_manifest_path}")
        else:
            src_manifest = json.loads(src_manifest_path.read_text(encoding="utf-8"))
            src_manifest_no_schema = {k: v for k, v in src_manifest.items() if k != "$schema"}
            if src_manifest_no_schema != manifest:
                errors.append(f"{ctx}: sources manifest differs from index.json manifest")

        if not src_main_path.is_file():
            errors.append(f"{ctx}: missing {src_main_path}")
        elif src_main_path.read_bytes() != built_bytes:
            errors.append(f"{ctx}: sources main.js differs from built script")

    if errors:
        print(f"VALIDATION FAILED with {len(errors)} errors:", file=sys.stderr)
        for err in errors[:25]:
            print(f"  - {err}", file=sys.stderr)
        sys.exit(1)

    print(
        f"OK: {len(entries)} extensions validated "
        f"(0 errors, {len(seen_ids)} unique IDs, {multi_lang} multi-language, "
        f"{adult_count} adult, {total_hosts} host entries, all SHA-256 hashes verified)."
    )


if __name__ == "__main__":
    main()
