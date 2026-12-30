"""Persist a sale and export the quantity read back from a reopened DBM store."""
import dbm.dumb
import json
import os
from pathlib import Path
import stat
import sys
from tempfile import TemporaryDirectory


def record_sale(stock, sku, sold):
    save(stock, sku, current(stock, sku) - sold)


def current(stock, sku):
    return int(stock[sku])


def save(stock, sku, quantity):
    stock[sku] = str(quantity).encode("ascii")


def produce():
    with TemporaryDirectory(prefix="stock-", dir=".") as directory:
        path = str(Path(directory) / "inventory")
        with dbm.dumb.open(path, "n", 0o600) as stock:
            stock[b"A12"] = b"27"
            record_sale(stock, b"A12", 4)
        with dbm.dumb.open(path, "r") as reader:
            return {"sku": "A12", "available": current(reader, b"A12")}


def main():
    if len(sys.argv) != 2:
        return 2
    try:
        record = produce()
        # ACR supplies an existing empty file. Never replace or truncate it.
        with open(sys.argv[1], "r+", encoding="utf-8") as output:
            info = os.fstat(output.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size or info.st_nlink != 1:
                return 2
            json.dump(record, output)
        return 0
    except (OSError, ValueError, KeyError, TypeError):
        return 2


if __name__ == "__main__":
    sys.exit(main())
