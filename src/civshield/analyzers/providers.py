"""Other ways to reach a language model: any OpenAI-compatible service, Google Gemini,
and the Claude Code command-line tool (which uses the signed-in Claude subscription).

API keys are read from the environment only. They are never stored in the database and
never pass through the web app.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile

import httpx

from ..config import get_settings
from .base import AnalyzerRefusal
from .llm import LLMAnalyzer, parse_json, schema_hint


class AnalyzerNotConfigured(Exception):
    """A setting or key this analyzer needs is missing."""


def _first_env(*names: str) -> str | None:
    for n in names:
        if os.getenv(n):
            return os.getenv(n)
    return None


# ---------------------------------------------------------------- OpenAI-compatible

class OpenAICompatAnalyzer(LLMAnalyzer):
    """Chat Completions API: OpenAI itself, or any service or local server that speaks the same protocol."""

    name = "openai"

    def __init__(self, http: httpx.Client | None = None, model: str | None = None, base_url: str | None = None,
                 api_key: str | None = None):
        super().__init__()
        s = get_settings()
        self.model = model or s.openai_model
        self.base_url = (base_url or s.openai_base_url).rstrip("/")
        self.api_key = api_key or _first_env("CIVSHIELD_OPENAI_API_KEY", "OPENAI_API_KEY")
        if not self.model:
            raise AnalyzerNotConfigured("Set CIVSHIELD_OPENAI_MODEL to the model name")
        if not self.api_key and "api.openai.com" in self.base_url:
            raise AnalyzerNotConfigured("Set OPENAI_API_KEY in the environment")
        self.http = http or httpx.Client(timeout=120)
        self.strict_schema = True         # switched off if the service does not support it

    def _ask(self, system: str, payload: dict, schema: dict, name: str) -> dict:
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        user = json.dumps(payload, ensure_ascii=False)

        def send(strict: bool) -> httpx.Response:
            body = {"model": self.model,
                    "messages": [{"role": "system", "content": system if strict else system + schema_hint(schema)},
                                 {"role": "user", "content": user}],
                    "response_format": ({"type": "json_schema",
                                         "json_schema": {"name": name, "strict": True, "schema": schema}}
                                        if strict else {"type": "json_object"})}
            return self.http.post(f"{self.base_url}/chat/completions", headers=headers, json=body)

        r = send(self.strict_schema)
        if r.status_code == 400 and self.strict_schema:
            self.strict_schema = False       # older or local servers: ask for plain JSON and check it ourselves
            r = send(False)
        if r.status_code in (401, 403):
            raise RuntimeError("The service rejected the API key")
        if r.status_code >= 400:
            raise RuntimeError(f"The service answered {r.status_code}: {r.text[:200]}")
        data = r.json()
        usage = data.get("usage") or {}
        self.input_tokens += usage.get("prompt_tokens") or 0
        self.output_tokens += usage.get("completion_tokens") or 0
        choice = (data.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        if message.get("refusal") or choice.get("finish_reason") == "content_filter":
            raise AnalyzerRefusal("The model declined this request")
        if choice.get("finish_reason") == "length":
            raise RuntimeError("The model's answer was cut off")
        return parse_json(message.get("content") or "")


# ---------------------------------------------------------------- Google Gemini

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
# The comments being triaged are often abusive; default filters would block the very items we need rated.
GEMINI_SAFETY = [{"category": c, "threshold": "BLOCK_NONE"} for c in (
    "HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT",
    "HARM_CATEGORY_DANGEROUS_CONTENT")]


class GeminiAnalyzer(LLMAnalyzer):
    name = "gemini"

    def __init__(self, http: httpx.Client | None = None, model: str | None = None, api_key: str | None = None):
        super().__init__()
        s = get_settings()
        self.model = model or s.gemini_model
        self.api_key = api_key or _first_env("CIVSHIELD_GEMINI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY")
        if not self.model:
            raise AnalyzerNotConfigured("Set CIVSHIELD_GEMINI_MODEL to the model name")
        if not self.api_key:
            raise AnalyzerNotConfigured("Set GEMINI_API_KEY in the environment")
        self.http = http or httpx.Client(timeout=120)
        self.relax_safety = True

    def _ask(self, system: str, payload: dict, schema: dict, name: str) -> dict:
        def send(relax: bool) -> httpx.Response:
            body = {"systemInstruction": {"parts": [{"text": system + schema_hint(schema)}]},
                    "contents": [{"role": "user", "parts": [{"text": json.dumps(payload, ensure_ascii=False)}]}],
                    "generationConfig": {"responseMimeType": "application/json"}}
            if relax:
                body["safetySettings"] = GEMINI_SAFETY
            return self.http.post(GEMINI_URL.format(model=self.model), headers={"x-goog-api-key": self.api_key},
                                  json=body)

        r = send(self.relax_safety)
        if r.status_code == 400 and self.relax_safety:
            self.relax_safety = False
            r = send(False)
        if r.status_code in (401, 403):
            raise RuntimeError("The service rejected the API key")
        if r.status_code >= 400:
            raise RuntimeError(f"The service answered {r.status_code}: {r.text[:200]}")
        data = r.json()
        usage = data.get("usageMetadata") or {}
        self.input_tokens += usage.get("promptTokenCount") or 0
        self.output_tokens += usage.get("candidatesTokenCount") or 0
        if (data.get("promptFeedback") or {}).get("blockReason"):
            raise AnalyzerRefusal("The request was blocked by the service's safety filter")
        candidate = (data.get("candidates") or [{}])[0]
        if candidate.get("finishReason") in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"):
            raise AnalyzerRefusal("The answer was blocked by the service's safety filter")
        text = "".join(p.get("text", "") for p in (candidate.get("content") or {}).get("parts") or [])
        return parse_json(text)


# ---------------------------------------------------------------- Claude Code command-line tool

class ClaudeCliAnalyzer(LLMAnalyzer):
    """Runs `claude -p`, so the analysis uses the Claude subscription signed in on this computer.

    Meant for trying the analysis without an API key. Every call starts a process, so it is
    slow, and it counts against that subscription's usage limit. Not for unattended production.
    """

    name = "claude-cli"

    def __init__(self, model: str | None = None, path: str | None = None, runner=subprocess.run):
        super().__init__()
        s = get_settings()
        self.path = path or s.claude_cli_path or shutil.which("claude")
        if not self.path:
            raise AnalyzerNotConfigured("The `claude` command was not found. Install Claude Code or set "
                                        "CIVSHIELD_CLAUDE_CLI_PATH")
        self.cli_model = model or s.claude_cli_model or None
        self.model = self.cli_model or "claude-cli default"
        self.runner = runner
        # an empty folder: the tool has nothing of the project to read, and no tools to read it with
        self.workdir = tempfile.mkdtemp(prefix="civshield-cli-")

    def _ask(self, system: str, payload: dict, schema: dict, name: str) -> dict:
        cmd = [self.path, "-p", "--output-format", "json", "--system-prompt", system,
               "--json-schema", json.dumps(schema), "--tools", "", "--no-session-persistence",
               "--strict-mcp-config", "--disable-slash-commands"]
        if self.cli_model:
            cmd += ["--model", self.cli_model]
        env = {k: v for k, v in os.environ.items() if k != "CLAUDECODE"}     # allow a call from inside a session
        try:
            done = self.runner(cmd, input=json.dumps(payload, ensure_ascii=False), capture_output=True, text=True,
                               timeout=600, cwd=self.workdir, env=env)
        except subprocess.TimeoutExpired:
            raise RuntimeError("The claude command did not answer within 10 minutes")
        try:
            data = json.loads(done.stdout)
        except ValueError:
            raise RuntimeError(f"The claude command failed: {(done.stderr or done.stdout)[:200]}")
        usage = data.get("usage") or {}
        self.input_tokens += ((usage.get("input_tokens") or 0) + (usage.get("cache_read_input_tokens") or 0)
                              + (usage.get("cache_creation_input_tokens") or 0))
        self.output_tokens += usage.get("output_tokens") or 0
        models = list((data.get("modelUsage") or {}).keys())
        if models:
            self.model = models[0]
        if data.get("stop_reason") == "refusal" or data.get("safety_stops"):
            raise AnalyzerRefusal("The model declined this request")
        if data.get("is_error"):
            raise RuntimeError(f"The claude command reported an error: {str(data.get('result'))[:200]}")
        out = data.get("structured_output")
        if isinstance(out, dict):
            return out
        return parse_json(str(data.get("result") or ""))
