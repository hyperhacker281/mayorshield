"""Claude through the Anthropic API, with structured outputs.

Credentials come from the environment (ANTHROPIC_API_KEY or an `ant auth login` profile).
"""
from __future__ import annotations

import json

import anthropic

from ..config import get_settings
from .base import AnalyzerRefusal
from .llm import BATCH_SCHEMA, SYSTEM_CLASSIFY, SYSTEM_JUDGE, VERDICT_SCHEMA, LLMAnalyzer  # noqa: F401 (re-exported)

FALLBACK_BETA = "server-side-fallback-2026-07-01"
# models that accept the server-side refusal fallback
FALLBACK_MODELS = ("claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1")


class ClaudeAnalyzer(LLMAnalyzer):
    name = "claude"

    def __init__(self, client: "anthropic.Anthropic | None" = None, model: str | None = None):
        super().__init__()
        s = get_settings()
        self.client = client or anthropic.Anthropic()
        self.model = model or s.claude_model
        # On a policy decline the API re-runs the request on a fallback model inside the same call.
        self.use_fallbacks = s.claude_fallbacks and self.model in FALLBACK_MODELS

    def _ask(self, system: str, payload: dict, schema: dict, name: str) -> dict:
        kwargs = dict(
            model=self.model,
            max_tokens=16000,
            # the instructions are identical on every call, so they are cached
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
        )
        if self.use_fallbacks:
            try:
                response = self.client.beta.messages.create(betas=[FALLBACK_BETA], fallbacks="default", **kwargs)
            except anthropic.BadRequestError:
                self.use_fallbacks = False       # not available for this account or model
                response = self.client.messages.create(**kwargs)
        else:
            response = self.client.messages.create(**kwargs)

        self.input_tokens += getattr(response.usage, "input_tokens", 0) or 0
        self.output_tokens += getattr(response.usage, "output_tokens", 0) or 0
        if response.stop_reason == "refusal":
            raise AnalyzerRefusal("The model declined this request")
        if response.stop_reason == "max_tokens":
            raise RuntimeError("The model's answer was cut off (max_tokens)")
        text = next((b.text for b in response.content if b.type == "text"), None)
        if text is None:
            raise RuntimeError("The model returned no text")
        return json.loads(text)
