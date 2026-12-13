"""The Monday reviews task must only commit and push from a clean `main`.

On 2026-11-23 it ran while the folder sat on another branch, its
`git pull --rebase --autostash` left a half rebase behind, and every Monday
after that failed for three weeks. repo_ready() is the guard.
"""
import importlib.util
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "refresh_reviews.py"


def load():
    spec = importlib.util.spec_from_file_location("refresh_reviews", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def git(root, *args):
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path):
    git(tmp_path, "init", "-q", "-b", "main")
    git(tmp_path, "config", "user.email", "t@example.com")
    git(tmp_path, "config", "user.name", "t")
    (tmp_path / "a.txt").write_text("a")
    git(tmp_path, "add", "a.txt")
    git(tmp_path, "commit", "-q", "-m", "a")
    return tmp_path


def test_main_branch_is_ready(repo):
    ok, reason = load().repo_ready(repo)
    assert ok, reason


def test_other_branch_is_refused(repo):
    git(repo, "switch", "-q", "-c", "reservation-terms-final")
    ok, reason = load().repo_ready(repo)
    assert not ok
    assert "reservation-terms-final" in reason


def test_rebase_in_progress_is_refused(repo):
    (repo / ".git" / "rebase-merge").mkdir()
    (repo / ".git" / "rebase-merge" / "autostash").write_text("x")
    ok, reason = load().repo_ready(repo)
    assert not ok
    assert "rebase" in reason


def test_main_refuses_before_calling_the_api(repo, monkeypatch, capsys):
    git(repo, "switch", "-q", "-c", "other")
    mod = load()
    monkeypatch.setattr(mod, "ROOT", repo)
    monkeypatch.setattr(mod, "load_env", lambda: pytest.fail("API keys read before the guard"))
    monkeypatch.setattr(sys, "argv", ["refresh_reviews.py"])
    assert mod.main() == 2
    assert "not on main" in capsys.readouterr().out
