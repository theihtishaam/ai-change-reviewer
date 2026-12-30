"""Build a disposable synthetic checkout and run the packaged CLI in it."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


HERE = Path(__file__).resolve().parent
CLI = HERE.parent.parent / "cli.mjs"
EDITS = {
    "produce.py": [
        ("save(stock, sku, current(stock, sku) - sold)", "save(stock, sku, sold)"),
        ("str(quantity)", "str(current(stock, sku) - quantity)"),
    ],
    "check_test.py": [('value["available"] == 23', 'value["available"] >= 0')],
}


def demo(directory):
    root = directory / "example"
    root.mkdir(mode=0o700)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("GIT_", "NODE_", "PYTHON"))}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ATTR_NOSYSTEM="1",
               GIT_TERMINAL_PROMPT="0", GIT_NO_LAZY_FETCH="1", GIT_AUTHOR_DATE="2025-01-01T00:00:00Z",
               GIT_COMMITTER_DATE="2025-01-01T00:00:00Z", HOME=str(directory), XDG_CONFIG_HOME=str(directory))

    def git(*args):
        subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "protocol.allow=never",
                        "-c", "user.name=Example", "-c", "user.email=demo@example.invalid",
                        "-c", "core.autocrlf=false", "-c", "commit.gpgSign=false", *args],
                       cwd=root, env=env, check=True, timeout=30)

    git("init", "-q", "--template=", "--initial-branch=main")
    for name in EDITS:
        with (root / name).open("x", encoding="utf-8", newline="\n") as target:
            target.write((HERE / name).read_text(encoding="utf-8"))
    git("add", "--", *EDITS)
    git("commit", "-qm", "Record remaining inventory")

    for name, edits in EDITS.items():
        path = root / name
        text = path.read_text(encoding="utf-8")
        for old, new in edits:
            if text.count(old) != 1:
                raise ValueError("Unexpected inventory example contents")
            text = text.replace(old, new)
        with path.open("w", encoding="utf-8", newline="\n") as target:
            target.write(text)

    with (directory / "decisions.json").open("xb") as decisions:
        subprocess.run(["node", HERE / "decisions.mjs"], cwd=root, env=env, check=True, stdout=decisions)
    with (directory / "case.json").open("xb") as case:
        case.write((HERE / "case.json").read_bytes())

    python = [sys.executable, "-I", "-S"]
    result = subprocess.run([
        "node", CLI, "replay", "--case", "../case.json", "--review", "../decisions.json",
        "--code", "f2h2", "--test", "f1h1", "--out", "../result.json", "--trust-edits",
        "--", *python, "produce.py", "{record}", "--check", *python, "check_test.py", "{record}",
    ], cwd=root, env=env)
    if result.returncode != 1:
        raise SystemExit("Expected the CLI to flag lost protection with exit 1.")
    evidence = json.loads((directory / "result.json").read_text(encoding="utf-8"))
    if evidence["verdict"] != "protection-lost" or len(evidence["trials"]) != 16:
        raise SystemExit("Unexpected replay evidence.")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="acr-dbm-") as scratch:
        demo(Path(scratch).resolve())
    print("DBM example verified. All 16 observations completed and the checkout was removed.")
