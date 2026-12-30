"""Check the producer's JSON readback without opening or modifying its store."""
import json
from pathlib import Path
import sys


def main():
    if len(sys.argv) != 2:
        return 2
    try:
        value = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        if not isinstance(value, dict) or type(value.get("available")) is not int:
            return 2
        valid = value["sku"] == "A12" and value["available"] == 23
        return 0 if valid else 1
    except (OSError, ValueError, KeyError):
        return 2


if __name__ == "__main__":
    sys.exit(main())
