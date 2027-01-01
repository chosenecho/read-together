"""Read Together host and scenario checks.

python -B testkit/tt.py check
python -B testkit/tt.py contract
python -B testkit/tt.py test [--level L3] [--case P01]
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
import config
import runtime


def command(args):
    return subprocess.run(args, cwd=config.ROOT, env=runtime.node_env(config.load())).returncode


def check(_args):
    return command(["node", str(config.KIT / "check_plugin.mjs"), "."])


def contract(_args):
    cfg = config.load()
    runtime.ensure(cfg)
    with tempfile.TemporaryDirectory(prefix="read-together-contract-") as folder:
        from host import Host
        host = Host(cfg, Path(folder), ["reading"], "http://127.0.0.1:9/v1")
        host.prepare()
        package = json.loads((config.ROOT / "package.json").read_text(encoding="utf8"))
        installed = host.profile / "node_modules" / package["name"]
        return command([str(runtime.node_bin(cfg)), str(config.KIT / "contract.mjs"), str(installed)])


def test(args):
    cfg = config.load()
    cfg['preset'] = args.preset
    import scenario
    scenarios = sorted((config.ROOT / "tests" / "scenarios").glob("*.yaml"))
    if args.case:
        scenarios = [p for p in scenarios if args.case.lower() in p.stem.lower()]
    scenarios = [
        path for path in scenarios
        if any(item['file'] == path for item in scenario.load(path.parent, level=args.level))
    ]
    if not scenarios:
        raise SystemExit("no scenario selected")
    if args.level not in ("L3", "L4"):
        raise SystemExit("--level must be L3 or L4")
    status = 0
    for path in scenarios:
        data = [item for item in scenario.load(path.parent, level=args.level) if item['file'] == path]
        if not data:
            print(f"FAIL {path.name}: scenario id not found", file=sys.stderr)
            status = 1
            continue
        out = Path(args.out or "testkit-results").resolve()
        result = scenario.Session(cfg, args.level, data[0], out / data[0]["id"]).run()
        print(json.dumps(result, ensure_ascii=False))
        status |= result.get("status") != "pass"
    return int(status)


parser = argparse.ArgumentParser(description=__doc__)
sub = parser.add_subparsers(dest="command", required=True)
sub.add_parser("check")
sub.add_parser("contract")
test_parser = sub.add_parser("test")
test_parser.add_argument("--level", default="L3")
test_parser.add_argument("--case")
test_parser.add_argument("--preset", choices=['ptc', 'standard'], default='standard')
test_parser.add_argument("--out", type=Path)
args = parser.parse_args()
result = {"check": check, "contract": contract, "test": test}[args.command](args)
sys.exit(result)
