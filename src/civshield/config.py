"""Settings, read from environment variables (see .env.example)."""
from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


def load_dotenv(path: Path = REPO_ROOT / ".env") -> None:
    """Read KEY=VALUE lines from a local .env file. Variables already set in the environment win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_dotenv()


def _int(name: str, default: int) -> int:
    return int(os.getenv(name, default))


def _bool(name: str, default: bool) -> bool:
    return os.getenv(name, "1" if default else "0").strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    database_url: str
    secret_key: str
    token_hours: int
    # analysis
    analyzer: str            # rules | claude | openai | gemini | claude-cli
    claude_model: str
    claude_fallbacks: bool
    openai_base_url: str
    openai_model: str
    gemini_model: str
    claude_cli_path: str
    claude_cli_model: str
    classify_batch: int
    kb_top_k: int
    low_confidence: float
    # account review rule (plan section 6.3)
    review_window_days: int
    review_min_confirmed: int
    review_min_threats: int
    review_min_days: int
    review_expiry_days: int
    # background jobs
    mask_names: bool         # real names of commenters hidden behind stand-in names
    scheduler: bool
    ingest_seconds: int
    analysis_minutes: int
    # synthetic feed used by the mock connector
    mock_feed: Path


@lru_cache
def get_settings() -> Settings:
    return Settings(
        database_url=os.getenv("CIVSHIELD_DATABASE_URL", f"sqlite:///{REPO_ROOT / 'civshield.db'}"),
        # Without a configured key, tokens stop working when the process restarts.
        secret_key=os.getenv("CIVSHIELD_SECRET_KEY") or secrets.token_urlsafe(48),
        token_hours=_int("CIVSHIELD_TOKEN_HOURS", 12),
        analyzer=os.getenv("CIVSHIELD_ANALYZER", "rules"),
        claude_model=os.getenv("CIVSHIELD_CLAUDE_MODEL", "claude-opus-5-5"),
        claude_fallbacks=_bool("CIVSHIELD_CLAUDE_FALLBACKS", True),
        openai_base_url=os.getenv("CIVSHIELD_OPENAI_BASE_URL", "https://api.openai.com/v1"),
        openai_model=os.getenv("CIVSHIELD_OPENAI_MODEL", ""),
        gemini_model=os.getenv("CIVSHIELD_GEMINI_MODEL", ""),
        claude_cli_path=os.getenv("CIVSHIELD_CLAUDE_CLI_PATH", ""),
        claude_cli_model=os.getenv("CIVSHIELD_CLAUDE_CLI_MODEL", ""),
        classify_batch=_int("CIVSHIELD_CLASSIFY_BATCH", 10),
        kb_top_k=_int("CIVSHIELD_KB_TOP_K", 8),
        low_confidence=float(os.getenv("CIVSHIELD_LOW_CONFIDENCE", "0.5")),
        review_window_days=_int("CIVSHIELD_REVIEW_WINDOW_DAYS", 30),
        review_min_confirmed=_int("CIVSHIELD_REVIEW_MIN_CONFIRMED", 5),
        review_min_threats=_int("CIVSHIELD_REVIEW_MIN_THREATS", 2),
        review_min_days=_int("CIVSHIELD_REVIEW_MIN_DAYS", 3),
        review_expiry_days=_int("CIVSHIELD_REVIEW_EXPIRY_DAYS", 90),
        mask_names=_bool("CIVSHIELD_MASK_NAMES", True),
        scheduler=_bool("CIVSHIELD_SCHEDULER", True),
        ingest_seconds=_int("CIVSHIELD_INGEST_SECONDS", 30),
        analysis_minutes=_int("CIVSHIELD_ANALYSIS_MINUTES", 60),
        mock_feed=Path(os.getenv("CIVSHIELD_MOCK_FEED", REPO_ROOT / "data" / "synthetic" / "demo_feed.json")),
    )
