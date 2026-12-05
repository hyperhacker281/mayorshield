"""The analyzer interface. Two implementations: keyword rules (offline) and Claude."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

TONE_LABELS = {
    0: "Factual criticism",
    1: "Strong opinion or sarcasm",
    2: "Personal insult or vulgar abuse",
    3: "Dehumanising language or unsupported accusation of a crime",
    4: "Threat, or approval of violence or vandalism",
}
HARMS = ("person", "indirect", "property", "none")
TIERS = ("red", "orange", "yellow", "blue")          # most serious first
TIER_LABELS = {
    "red": "Threat to life or health, or aimed at the family or a protected person",
    "orange": "Indirect threat, intimidation or serious abuse",
    "yellow": "Threat to property",
    "blue": "Factual claim to check against documents",
}


def tier_for(level: int, target: str, harm: str, protected: bool = False) -> str:
    """Which colour an abusive or threatening item gets. Claims are always blue and do not come through here.

    Red is kept for what cannot wait: a threat to a person, and anything abusive aimed at relatives or at
    someone the mayor named as protected. A threat with no clear kind is treated as red.
    """
    if target == "family" or protected:
        return "red"
    if level >= 4:
        return {"property": "yellow", "indirect": "orange"}.get(harm, "red")
    return "orange"


# The seven categories every analysed comment gets. Only the last five raise a flag: criticism and rude
# political talk are protected speech and are only labelled.
CATEGORIES = ("criticism", "rude_political", "personal_insult", "false_or_repeated_claim", "threat",
              "private_info", "spam")
URGENT = ("threat", "private_info")
FLAGGED = ("personal_insult", "false_or_repeated_claim", "threat", "private_info", "spam")


def category_from_tone(level: int) -> str:
    """The category an older analysis (tone level only) maps to."""
    return {0: "criticism", 1: "rude_political", 2: "personal_insult", 3: "personal_insult"}.get(level, "threat")


def tier_for_category(category: str, level: int, target: str, harm: str, protected: bool = False) -> str:
    if category == "threat":
        return tier_for(4, target, harm, protected)
    if category == "private_info":
        return "red"
    if category == "false_or_repeated_claim":
        return "blue"
    if category == "spam":
        return "yellow"
    return "red" if (target == "family" or protected) else "orange"


TARGETS = ("mayor", "official", "municipality", "family", "other_user", "none")
VERDICTS = ("supported", "contradicted", "no_source", "not_checkable")
STANCES = ("supportive", "neutral", "critical", "hostile")
REPLY_STANCES = ("agrees", "disagrees", "neutral", "not_a_reply")


@dataclass
class ItemInput:
    id: int
    kind: str
    text: str
    parent_text: Optional[str] = None     # the comment being replied to
    post_text: Optional[str] = None       # the post at the top of the thread
    on_official_channel: bool = False


@dataclass
class ClaimOut:
    claim_text: str
    quote: str
    is_specific: bool      # a number, a date, a named decision, or an accusation of wrongdoing


@dataclass
class ItemResult:
    item_id: int
    tone_level: int
    target: str
    is_municipal_topic: bool
    topic: str
    rationale: str
    confidence: float
    claims: list[ClaimOut] = field(default_factory=list)
    harm: str = "none"                   # for threats: person | indirect | property | none
    stance: str = "neutral"              # toward the municipality and its representatives
    reply_stance: str = "not_a_reply"    # toward the comment being replied to
    category: str = ""                   # one of CATEGORIES; empty means work it out from the tone
    triggers: list[str] = field(default_factory=list)   # exact words from the text behind the category


@dataclass
class ChunkInput:
    id: int
    title: str
    heading: Optional[str]
    text: str


@dataclass
class EvidenceOut:
    chunk_id: int
    relation: str          # supports | contradicts
    quote: str


@dataclass
class Verdict:
    verdict: str
    explanation: str
    confidence: float
    evidence: list[EvidenceOut] = field(default_factory=list)


class AnalyzerRefusal(Exception):
    """The model declined the request. The items go to a person instead."""


class Analyzer:
    name = "base"
    model: Optional[str] = None
    prompt_version = "v1"
    input_tokens = 0
    output_tokens = 0

    def classify(self, items: list[ItemInput]) -> list[ItemResult]:
        raise NotImplementedError

    def judge_claim(self, claim: ClaimOut, chunks: list[ChunkInput]) -> Verdict:
        raise NotImplementedError
