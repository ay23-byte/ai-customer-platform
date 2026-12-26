#!/usr/bin/env python3
"""Exercise both release entry points on a disposable repository clone."""
import hashlib
import pathlib
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]


def run(*args, cwd, check=True):
    return subprocess.run(args, cwd=cwd, check=check, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)


with tempfile.TemporaryDirectory() as tmp:
    repo = pathlib.Path(tmp) / "checkout"
    run("git", "clone", "--quiet", "--local", "--no-hardlinks", str(ROOT), str(repo), cwd=ROOT)
    # These files simulate private workstation leftovers, not actual secrets.
    (repo / ".env").write_text("LOCAL_ONLY_TEST_MARKER")
    (repo / ".env.extra").write_text("LOCAL_ONLY_TEST_MARKER")
    (repo / "backup.sql").write_text("LOCAL_ONLY_TEST_MARKER")
    (repo / "private.txt").write_text("LOCAL_ONLY_TEST_MARKER")
    (repo / "marketing" / "private.txt").write_text("LOCAL_ONLY_TEST_MARKER")
    (repo / "marketing" / "index.html").write_text("LOCAL_ONLY_TEST_MARKER")
    (repo / "docs" / "BUYER_INSTALLATION_GUIDE.md").write_text("LOCAL_ONLY_TEST_MARKER")
    expected_marketing = run("git", "show", "HEAD:marketing/index.html", cwd=repo).stdout.encode()
    expected_guide = run("git", "show", "HEAD:docs/BUYER_INSTALLATION_GUIDE.md", cwd=repo).stdout.encode()
    for script in ("package-release.sh", "build-buyer-package.sh"):
        result = run("bash", f"scripts/{script}", cwd=repo, check=False)
        assert result.returncode == 0, result.stdout
    tgz = next((repo / "dist-release").glob("*.tar.gz"))
    with tarfile.open(tgz) as z:
        assert z.extractfile("./marketing/index.html").read() == expected_marketing
        assert not any("private.txt" in n or n.endswith("backup.sql") or n.endswith(".env.extra") for n in z.getnames())
        assert "./.env.example" in z.getnames()
        assert "./.env" not in z.getnames()
    checksum = pathlib.Path(str(tgz) + ".sha256").read_text().split()[0]
    assert checksum == hashlib.sha256(tgz.read_bytes()).hexdigest()
    buyer = next((repo / "dist-buyer").glob("*.zip"))
    with zipfile.ZipFile(buyer) as z:
        names = z.namelist()
        assert not any("private.txt" in n or n.endswith("backup.sql") or n.endswith(".env.extra") for n in names)
        assert z.read("ResolveAI-Release/11-Marketing-Website/index.html") == expected_marketing
        assert z.read("ResolveAI-Release/03-Installation-Guides/BUYER_INSTALLATION_GUIDE.md") == expected_guide
    source = next((repo / "dist-release").glob("*.zip"))
    with zipfile.ZipFile(source) as z:
        assert z.read("01-Source-Code/marketing/index.html") == expected_marketing
        assert "01-Source-Code/.env.example" in z.namelist()
    assert (repo / "dist-buyer/PACKAGE_MANIFEST.md").exists()
    run("git", "add", "-f", ".env.extra", cwd=repo)
    run("git", "-c", "user.name=Packaging Test", "-c", "user.email=test@example.invalid",
        "commit", "-qm", "test tracked private artifact", cwd=repo)
    for script in ("package-release.sh", "build-buyer-package.sh"):
        result = run("bash", f"scripts/{script}", cwd=repo, check=False)
        assert result.returncode != 0 and "environment file tracked" in result.stdout, result.stdout
    print("PASS: both entry points exclude untracked/modified files, preserve committed docs, validate checksums, and reject tracked environment files.")
