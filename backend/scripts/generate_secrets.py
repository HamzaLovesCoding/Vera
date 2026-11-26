"""Create backend/.env with fresh local secrets.

    cd backend
    python scripts/generate_secrets.py          # creates .env from .env.example (keeps an existing .env)
    python scripts/generate_secrets.py --force  # replace JWT_SECRET and DATA_ENCRYPTION_KEY in an existing .env

backend/.env is in .gitignore — never commit it. WARNING: replacing DATA_ENCRYPTION_KEY makes
everything already stored in the database unreadable (reseed afterwards: python -m seed --reset).
"""

from __future__ import annotations

import argparse
import base64
import os
import secrets
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
EXAMPLE = BACKEND / ".env.example"
TARGET = BACKEND / ".env"


def fresh_values() -> dict[str, str]:
    return {
        "JWT_SECRET": secrets.token_urlsafe(48),
        "DATA_ENCRYPTION_KEY": base64.b64encode(os.urandom(32)).decode(),
    }


def fill(lines: list[str], values: dict[str, str], overwrite: bool) -> tuple[list[str], list[str]]:
    out, changed, seen = [], [], set()
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
        if key in values:
            seen.add(key)
            current = line.split("=", 1)[1].strip()
            if overwrite or current == "":
                line = f"{key}={values[key]}\n"
                changed.append(key)
        out.append(line)
    for key in values.keys() - seen:
        out.append(f"{key}={values[key]}\n")
        changed.append(key)
    return out, changed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--force", action="store_true", help="replace existing secrets in backend/.env")
    args = parser.parse_args()

    if TARGET.exists():
        lines = TARGET.read_text().splitlines(keepends=True)
        source = ".env"
    else:
        lines = EXAMPLE.read_text().splitlines(keepends=True)
        source = ".env.example"
    lines, changed = fill(lines, fresh_values(), overwrite=args.force)
    TARGET.write_text("".join(lines))
    try:
        TARGET.chmod(0o600)
    except OSError:
        pass
    if changed:
        print(f"Wrote {TARGET} (from {source}); new values for: {', '.join(sorted(changed))}")
    else:
        print(f"{TARGET} already has secrets; nothing changed (use --force to replace them).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
