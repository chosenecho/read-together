"""Build and package invariants independent of a running DSH instance."""
import hashlib
import json
from pathlib import Path
import re

import yaml


def catalog(value, path=""):
    if isinstance(value, dict):
        return {key: item for k, v in value.items()
                for key, item in catalog(v, f"{path}.{k}").items()}
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Missing translation at {path}")
    return {path: sorted(re.findall(r"\{[\w.]+\}", value))}


def verify_package(source, installed):
    pkg = json.loads((installed / "package.json").read_text(encoding="utf8"))
    original_pkg = json.loads((source / "package.json").read_text(encoding="utf8"))
    for key in ("name", "version", "files", "exports", "engines"):
        if pkg.get(key) != original_pkg[key]:
            raise ValueError(f"Packaged manifest differs: {key}")
    exports = pkg["exports"]
    patch = pkg["dsh"]["bundle"]["patch"]
    registrations = [entry["name"] for group in yaml.safe_load((installed / patch).read_bytes())
                     for entry in group.get("insert", [])]
    if registrations != ['dsh-reading-together']:
        raise ValueError(f"Incorrect host registrations: {registrations}")
    for target in [*exports.values(), patch, pkg["icon"], *pkg["files"]]:
        path = installed / target
        if not path.resolve().is_relative_to(installed.resolve()) or not path.exists():
            raise ValueError(f"Missing or invalid packaged target: {target}")
        original = source / target
        for f in ([original] if original.is_file() else original.rglob("*")):
            if f.is_file():
                relative = f.relative_to(source)
                if (installed / relative).read_bytes() != f.read_bytes():
                    raise ValueError(f"Modified packaged file: {relative}")
    # The archive must neither ship historical notes nor silently drop a current guide.
    docs = {f.relative_to(installed / "docs").as_posix()
            for f in (installed / "docs").rglob("*") if f.is_file()}
    expected_docs = {"PRD.md", "architecture.md", "ui-design.md", "testing.md", "coverage.md"}
    if docs != expected_docs:
        raise ValueError(f"Packaged documentation differs: {sorted(docs ^ expected_docs)}")
    for path in installed.rglob("*"):
        rel = path.relative_to(installed)
        if rel.parts[0] in ("tests", "testkit", ".github", ".regression") or (
                rel.parts[0] != "node_modules" and path.name.endswith(".test.mjs")):
            raise ValueError(f"Test files leaked into package: {rel}")
    # DSH 0.4.0-rc.1 built-ins. Check the expected set even if a file is missing from both trees.
    for lang in ("en", "zh", "ja", "es", "fr", "de", "ru", "pt"):
        path = f"locale/{lang}.json"
        if exports.get("./" + path) != "./" + path or path not in pkg["files"]:
            raise ValueError(f"Missing locale export or file: {path}")
        keys = catalog(json.loads((installed / path).read_text(encoding="utf8")))
        if lang == "en":
            baseline = keys
        different = [k for k in baseline.keys() | keys.keys() if baseline.get(k) != keys.get(k)]
        if different or not {".meta.title", ".meta.description", ".reader.prompt"} <= keys.keys():
            raise ValueError(f"{lang} locale keys or placeholders differ: {sorted(different)}")
    for required in ("LICENSE", "CHANGELOG.md", "pdf.worker.mjs", "PDFJS-LICENSE", "cmaps/LICENSE"):
        if not (installed / required).is_file():
            raise ValueError(f"Missing package file: {required}")

    dist = source / "node_modules/pdfjs-dist"
    expected = artifacts(dist, ("cmaps",))
    if not any(name.endswith(".bcmap") for name in expected):
        raise ValueError("No packed mappings in pdfjs-dist")
    expected["PDFJS-LICENSE"] = hashlib.sha256((dist / "LICENSE").read_bytes()).hexdigest()
    upstream = (dist / "build/pdf.worker.min.mjs").read_bytes()
    probe = b'("object"==typeof navigator&&navigator.language||"C")'
    worker = b"/* Read Together: fixed OpenJPEG locale. */\n" + upstream.replace(probe, b'"C"', 1)
    expected["pdf.worker.mjs"] = hashlib.sha256(worker).hexdigest()
    for name in ("bundle.js", "pdf.worker.mjs"):
        if b"navigator.language" in (installed / name).read_bytes():
            raise ValueError(f"Browser language lookup in {name}")
    actual = artifacts(installed, ("cmaps", "PDFJS-LICENSE", "pdf.worker.mjs"))
    if actual != expected:
        changed = sorted(k for k in actual.keys() | expected.keys() if actual.get(k) != expected.get(k))
        raise ValueError(f"Packaged PDF.js resources differ from pdfjs-dist: {changed[:10]}")


def artifacts(root, paths=("bundle.js", "pdf.worker.mjs", "PDFJS-LICENSE", "cmaps")):
    result = {}
    for rel in paths:
        path = root / rel
        for file in ([path] if path.is_file() else path.rglob("*")):
            if file.is_file():
                result[file.relative_to(root).as_posix()] = hashlib.sha256(file.read_bytes()).hexdigest()
    return result
