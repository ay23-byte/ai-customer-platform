#!/usr/bin/env python3
"""Stage an exact committed snapshot for release; never copy a working tree."""
import pathlib
import subprocess
import sys
import tarfile
import tempfile

DENIED_DIRS = {
    ".git", "node_modules", "dist", "dist-release", "dist-buyer", "coverage",
    "test-results", "playwright-report", "blob-report", ".cache", ".arena",
    "__pycache__", "logs", ".vscode", ".idea",
}
DENIED_SUFFIXES = {".bak", ".log", ".local", ".pem", ".key", ".p12", ".pfx",
                   ".sqlite", ".sqlite3", ".db", ".dump", ".zip", ".tgz", ".gz"}


def validate(member):
    path = pathlib.PurePosixPath(member.name)
    parts = path.parts
    if path.is_absolute() or ".." in parts or not parts:
        raise ValueError(f"unsafe archive path: {member.name}")
    if not (member.isfile() or member.isdir()):
        raise ValueError(f"non-regular archived entry: {member.name}")
    if any(part.lower() in DENIED_DIRS for part in parts):
        raise ValueError(f"private/generated path tracked: {member.name}")
    if any(part.lower().startswith(".env") and part != ".env.example" for part in parts):
        raise ValueError(f"environment file tracked: {member.name}")
    if path.suffix.lower() in DENIED_SUFFIXES or path.name.lower() in {".ds_store", ".npmrc", ".netrc"}:
        raise ValueError(f"potential private artifact tracked: {member.name}")


def main():
    sha, destination = sys.argv[1:]
    destination = pathlib.Path(destination)
    if not destination.is_dir() or any(destination.iterdir()):
        raise ValueError("snapshot destination must be an empty directory")
    # Reject gitlinks as well: git archive would silently omit their contents.
    tree = subprocess.check_output(["git", "ls-tree", "-r", "-z", sha])
    if any(entry.startswith(b"160000 ") for entry in tree.split(b"\0")):
        raise ValueError("submodules require explicit distribution review")
    with tempfile.TemporaryFile() as archive:
        subprocess.run(["git", "archive", "--format=tar", sha], stdout=archive, check=True)
        archive.seek(0)
        with tarfile.open(fileobj=archive, mode="r:") as tar:
            members = tar.getmembers()
            for member in members:
                validate(member)
            # Every member is an in-tree regular file or directory, never a link.
            tar.extractall(destination, members=members, filter="data")
    print(f"Staged committed snapshot {sha}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError) as exc:
        sys.exit(f"Release snapshot rejected: {exc}")
