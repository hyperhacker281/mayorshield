"""One plain call to the configured OpenAI-compatible model (FreeLLMAPI here). None when there is no model."""
from __future__ import annotations

import json
import logging
import os
import re
from typing import Optional

from ..config import get_settings

log = logging.getLogger("civshield")


def available() -> bool:
    s = get_settings()
    return s.analyzer == "openai" and bool(s.openai_model)


def chat(system: str, user: str, *, max_tokens: int = 600, temperature: float = 0.2) -> Optional[str]:
    if not available():
        return None
    s = get_settings()
    key = os.getenv("CIVSHIELD_OPENAI_API_KEY") or os.getenv("OPENAI_API_KEY") or "none"
    try:
        import httpx
        r = httpx.post(s.openai_base_url.rstrip("/") + "/chat/completions", timeout=90,
                       headers={"Authorization": f"Bearer {key}"},
                       json={"model": s.openai_model, "temperature": temperature, "max_tokens": max_tokens,
                             "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]})
        r.raise_for_status()
        return (r.json()["choices"][0]["message"]["content"] or "").strip() or None
    except Exception as exc:
        log.warning("model call failed: %s", exc)
        return None


def chat_json(system: str, user: str, **kw) -> Optional[dict]:
    text = chat(system + "\nAnswer with one JSON object only, nothing around it.", user, **kw)
    if not text:
        return None
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    m = re.search(r"\{.*\}", text, re.S)
    try:
        data = json.loads(m.group(0) if m else text)
        return data if isinstance(data, dict) else None
    except ValueError:
        return None
