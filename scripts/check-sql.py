#!/usr/bin/env python3
"""Parse-check every SQL migration with pglast (real PostgreSQL grammar).

Cross-platform replacement for the inline CI heredoc (which breaks under
PowerShell on windows-latest). Exit 1 if any file fails to parse.
Usage: python3 scripts/check-sql.py   (pip install pglast)
"""
import glob
import sys

try:
    from pglast import parse_sql
except ImportError:
    print("BLOCKED: pglast unavailable. pip install pglast")
    sys.exit(2)

ok = True
for f in sorted(glob.glob("supabase/migrations/*.sql")):
    try:
        parse_sql(open(f).read())
        print("OK  ", f)
    except Exception as e:  # noqa: BLE001 - report and continue with other files
        ok = False
        print("FAIL", f, str(e)[:300])
sys.exit(0 if ok else 1)
