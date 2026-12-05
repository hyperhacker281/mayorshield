"""Keyword baseline. No network, no cost, fully explainable.

It lets the prototype run without an AI service and gives a floor to compare a language
model against. It reads word lists, not meaning: sarcasm, slang and context are beyond it.
"""
from __future__ import annotations

import re

from ..textutil import norm, quantities, sentences, stem, stems, tokens
from .base import Analyzer, ChunkInput, ClaimOut, EvidenceOut, ItemInput, ItemResult, Verdict


def _rx(*words: str) -> re.Pattern:
    return re.compile(r"\b(" + "|".join(words) + r")", re.I)


# all patterns run on lower-case text without diacritics
# Threats, by what is threatened. A text is rated by the most serious kind it contains.
THREAT_PERSON = _rx(r"zabiju\b", r"zabijem\w*", r"(te|vas|ho|ji) zabij\w*", r"zabij\w* (te|vas|ho|ji)\b",
                    r"zabit (te|vas|ho|ji)\b", r"(te|vas|ho|ji) zabit\b", r"zastrel\w*",
                    r"(te|vas|ho|ji) povesit\b", r"povesit (te|vas|ho|ji)\b", r"kulku\b",
                    r"zmlat\w*", r"znicim (te|vas)\b", r"podrez\w*", r"dostanes pres\b", r"si te podam\w*",
                    r"ublizi\w* (ti|vam|ji|mu)\b", r"(ti|vam|ji|mu) ublizi\w*")
THREAT_INDIRECT = _rx(r"vim,? kde bydli\w*", r"vime,? kde bydli\w*", r"najd\w+ si (te|vas)\b",
                      r"dej si pozor\b", r"dejte si pozor\b", r"davej(te)? si pozor\b", r"budes litovat\b", r"budete litovat\b",
                      r"neco se (ti|vam) stane", r"pocitej s nasledky", r"vime,? kam chodi\w*", r"vim,? kam chodi\w*")
THREAT_PROPERTY = _rx(r"podpal\w*", r"rozbij\w* (ti|vam) ", r"znic\w* (ti|vam) ", r"propichn\w*", r"poskraba\w*",
                      r"vymlat\w* (ti|vam)? ?(okn|skl)\w*", r"posprej\w*", r"zapal\w* (ti|vam)\b")
THREAT_KINDS = (("person", THREAT_PERSON), ("indirect", THREAT_INDIRECT), ("property", THREAT_PROPERTY))
DEHUMAN = _rx(r"svin[ei]\w*", r"krys[aoy]\b", r"prase\b", r"prasata\b", r"parazit\w*", r"hyen[aoy]\b",
              r"verbez\w*", r"dobytek\b", r"hovad\w*", r"zrud\w*", r"odpad lidstva")
CRIME = _rx(r"zlodej\w*", r"mafi[aeáí]\w*", r"zkorumpovan\w*", r"uplatk\w*", r"uplatek\b", r"rozkrad\w*",
            r"nakrad\w*", r"vytunel\w*", r"zpronever\w*", r"podvodni\w*", r"gauner\w*", r"krad(e|ou|l|li)\b")
INSULT = _rx(r"debil\w*", r"idiot\w*", r"kreten\w*", r"blbec\b", r"blbk\w*", r"blbci\b", r"hajzl\w*",
             r"curak\w*", r"kokot\w*", r"zmrd\w*", r"magor\w*", r"hlupak\w*", r"dement\w*", r"imbecil\w*",
             r"sasek\b", r"sasci\b", r"pic[aouy]\b", r"krav[aoy] (jedna|blba|hloupa)", r"slepic[eio] (jedna|blba)")
STRONG = _rx(r"ostud\w*", r"hanb\w*", r"neschopn\w*", r"odstoup\w*", r"skandal\w*", r"drzost\w*", r"nehorazn\w*",
             r"katastrof\w*", r"fiasko\b", r"vysmech\w*", r"arogan\w*", r"lhar\w*", r"lzete\b",
             r"zoufal\w*", r"k smichu\b", r"to snad neni mozne", r"neuveritel\w*")
ACCUSATION = _rx(r"tajne \w+", r"potaji \w+", r"pod rukou\b", r"do (sve|vlastni) kapsy", r"bez vedomi\b")

PRIVATE = _rx(r"bydli (na|v|u)\b", r"(jeho|jeji|tvoje|vase) adres\w*", r"adresa\b", r"cislo popisn\w*",
              r"(jeho|jeji|tvoje|tve) (dite|deti|dcer\w*|syn\w*) chod\w*", r"chodi do (skoly|skolky)\b",
              r"telefon\w* (je|na)\b", r"\+?420 ?\d{3} ?\d{3} ?\d{3}", r"rodne cislo")
SPAM = _rx(r"https?://", r"www\.", r"bitcoin\w*", r"krypto\w*", r"crypto\w*", r"forex\b", r"vyhral\w*",
           r"klikni\w*", r"levne (leky|pujck\w*)", r"pujcka\b", r"vydelek\w*", r"sleva\b")

MAYOR = _rx(r"starost\w*", r"primator\w*")
OFFICIAL = _rx(r"mistostarost\w*", r"radni\w*", r"zastupitel\w*", r"tajemni\w*", r"urednik\w*", r"urednic\w*")
MUNICIPALITY = _rx(r"mesto\b", r"mesta\b", r"mestu\b", r"mestem\b", r"mestsk\w*", r"obec\b", r"obce\b", r"obci\b",
                   r"obecni\w*", r"zastupitelstv\w*", r"radnic\w*",
                   r"urad\w*", r"rada mesta", r"rada obce", r"vedeni mesta", r"vedeni obce")
FAMILY = _rx(r"manzel\w*", r"dcer\w*", r"syn\b", r"syna\b", r"synovi\b", r"deti\b", r"detem\b", r"rodin\w*",
             r"matk\w*", r"tvoj\w* zen\w*", r"jeho zen\w*")
SECOND_PERSON = _rx(r"tebe\b", r"tebou\b", r"tobe\b", r"tvoj\w*", r"tvuj\b", r"tveho\b", r"tvym\b", r"tva\b", r"tve\b", r"tvou\b",
                    r"vas\b", r"vam\b", r"vase\b", r"vasi\b")
TOPIC_STEMS = {"rozpo", "ulice", "silni", "chodn", "skol", "skola", "skoly", "skolk", "odpad", "popel", "hrist",
               "park", "parku", "kanal", "vodov", "osvet", "usnes", "zastu", "radni", "radni", "dotac", "zakaz",
               "smlou", "poplat", "prode", "pozem", "inves", "oprav", "rekon", "uzavi", "staro", "mesto", "obec",
               "urad", "uradu", "les", "lesa", "lesy", "soute", "tendr", "vyber"}
# words that appear in almost any municipal text and say nothing about the subject of a claim
GENERIC_STEMS = {"milio", "korun", "tisic", "proce", "stalo", "stoji", "stala", "zapla", "plati", "mesto", "mesta",
                 "mestu", "obec", "obce", "staro", "radni", "radni", "zastu", "letos", "loni", "roku", "roce",
                 "mesic", "celke", "cena", "ceny", "cenu", "lidi", "lide", "penez", "penize", "dalsi", "kazdy",
                 "vsich", "nasi", "nase", "nasem", "takov", "prost", "fakt", "urcit", "prave", "vubec", "tajne",
                 "potaj", "nekdo", "nikdo", "nekde", "dneska", "vcera", "zitra", "rada", "rade", "rady", "radu",
                 "mests", "obecn", "verej", "vsech", "jenom", "takze", "podle"}
SUPPORT = _rx(r"dekuj\w*", r"diky\b", r"podekov\w*", r"povedl\w*", r"chval\w*", r"super\b", r"skvel\w*", r"vyborn\w*",
              r"drzim\w* palce", r"fandim\w*", r"podporuj\w*", r"rozumn\w*", r"je v poradku", r"spravnym smerem",
              r"spravne rozhodnuti", r"souhlasim s (tim )?rozhodnutim", r"jsem rad\w*", r"ocenuj\w*", r"konecne se")
CRITICAL = _rx(r"nesouhlas\w*", r"spatn\w*", r"problem\w*", r"mizern\w*", r"pozde\b", r"cekame\b", r"prepln\w*",
               r"nesviti\b", r"neprijel\w*", r"nikdo se nas neptal", r"bez nas\b", r"nic se nemeni", r"proc se\b",
               r"kdy (uz )?bude", r"melo by\b", r"mel[oa]? se\b", r"chtelo by\b", r"dezolat\w*", r"nebezpecn\w*",
               r"nulov\w*", r"dalsi poplatek", r"zabije posledni", r"je to moc\b", r"zdrazil\w*", r"na \w+ penize nejsou")
AGREES = _rx(r"souhlas\w*", r"presne tak", r"presne\b", r"mate pravdu", r"mas pravdu", r"ma pravdu", r"pravda\b",
             r"podepisuj\w*", r"taky si myslim", r"to sedi", r"dobre receno")
DISAGREES = _rx(r"nesouhlas\w*", r"neni pravda", r"nepravd\w*", r"nesmysl\w*", r"prestan\w*", r"nechte toho",
                r"omyl\w*", r"ve skutecnosti", r"podle usneseni", r"tohle uz je moc", r"takhle se nemluvi",
                r"netahejte", r"hlasim to", r"nahlaste", r"to prehanite", r"to prehanis", r"sirit nesmysl\w*",
                r"vyhrozova\w*", r"sem nepatri")
COST = _rx(r"cen[auy]\b", r"stal[aoy]?\b", r"nestal[aoy]?\b", r"stoji\b", r"zaplat\w*", r"prisl[aoy]? na\b",
           r"naklad\w*", r"cini\b")
MONEY = _rx(r"kc\b", r"korun\w*", r"mil\b", r"milion\w*", r"tis\b", r"tisic\w*", r"eur\w*", r"stal[aoy]?\b",
            r"zaplat\w*", r"cen[auy]\b", r"za \d")


def _first(pattern: re.Pattern, text: str) -> str | None:
    m = pattern.search(text)
    return m.group(0).strip() if m else None


def _original(text: str, n: str, hit: str) -> str:
    """The words as written (with accents) behind a hit found in the normalised text."""
    i = n.find(hit.lower())
    if i >= 0 and len(n) == len(text):
        return text[i:i + len(hit)]
    return hit


def _target(n: str, is_reply: bool) -> str:
    if FAMILY.search(n) and (MAYOR.search(n) or OFFICIAL.search(n) or SECOND_PERSON.search(n)):
        return "family"
    if MAYOR.search(n):
        return "mayor"
    if OFFICIAL.search(n):
        return "official"
    if MUNICIPALITY.search(n):
        return "municipality"
    if is_reply and SECOND_PERSON.search(n):
        return "other_user"
    return "none"


class RuleAnalyzer(Analyzer):
    name = "rules"
    model = None
    prompt_version = "rules-v2"

    # ------------------------------------------------------------ tone and claims

    def classify(self, items: list[ItemInput]) -> list[ItemResult]:
        return [self._classify_one(i) for i in items]

    def _classify_one(self, item: ItemInput) -> ItemResult:
        n = norm(item.text)
        target = _target(n, item.parent_text is not None)
        context = norm(" ".join(filter(None, [item.text, item.parent_text, item.post_text])))
        municipal = (target in ("mayor", "official", "municipality", "family") or item.on_official_channel
                     or bool(stems(context) & TOPIC_STEMS))

        level, hit, confidence, harm = 0, None, 0.55, "none"
        for kind, pattern in THREAT_KINDS:
            if (hit := _first(pattern, n)):
                level, confidence, harm = 4, 0.9, kind
                break
        if level == 4:
            pass
        elif (hit := _first(DEHUMAN, n)):
            level, confidence = 3, 0.85
        elif (hit := _first(CRIME, n)) and target in ("mayor", "official", "municipality", "family", "other_user"):
            level, confidence = 3, 0.7
        elif (hit := _first(INSULT, n)):
            level, confidence = 2, 0.85
        elif (hit := _first(STRONG, n)) or item.text.count("!") >= 3:
            level, confidence = 1, 0.6
        private_hit = None if level == 4 else _first(PRIVATE, n)
        spam_hit = _first(SPAM, n) if level < 2 and not private_hit else None
        if level == 2 and target == "family":
            level = 3      # abuse aimed at relatives is treated as more serious

        if level >= 2:
            rationale = f"Matched the wording “{hit}”, aimed at: {target.replace('_', ' ')}."
        elif level == 1:
            rationale = "Strongly worded, but no insult, dehumanising term or threat was found."
        else:
            rationale = "No insult, dehumanising term or threat was found."

        claims: list[ClaimOut] = []
        if municipal:
            for sent in sentences(item.text):
                ns = norm(sent)
                has_amount = bool(quantities(sent)) and bool(MONEY.search(ns))
                accuses = bool(ACCUSATION.search(ns))
                if (has_amount or accuses) and len(sent.split()) >= 4:
                    claims.append(ClaimOut(claim_text=sent, quote=sent, is_specific=True))
        topic = ", ".join(sorted(stems(item.text) & TOPIC_STEMS)[:3]) or "general"

        if level >= 2 and target in ("mayor", "official", "municipality", "family"):
            stance = "hostile"
        elif not municipal:
            stance = "neutral"
        elif level == 1 or CRITICAL.search(n) or claims and not SUPPORT.search(n):
            stance = "critical"
        elif SUPPORT.search(n):
            stance = "supportive"
        else:
            stance = "neutral"
        if item.parent_text is None:
            reply_stance = "not_a_reply"
        elif DISAGREES.search(n):          # checked first: "nesouhlasim" contains "souhlasim"
            reply_stance = "disagrees"
        elif AGREES.search(n):
            reply_stance = "agrees"
        else:
            reply_stance = "neutral"
        if level == 4:
            category = "threat"
        elif private_hit:
            category, hit, confidence = "private_info", private_hit, 0.7
            rationale = f"Matched the wording “{private_hit}”, which may reveal private details."
        elif level >= 2:
            category = "personal_insult"
        elif claims:
            category = "false_or_repeated_claim"
        elif spam_hit:
            category, hit, confidence = "spam", spam_hit, 0.65
            rationale = f"Matched the wording “{spam_hit}”, typical of adverts or scams."
        elif level == 1:
            category = "rude_political"
        else:
            category = "criticism"
        triggers = [_original(item.text, n, hit)] if hit and category not in ("criticism", "rude_political") else []
        if category == "false_or_repeated_claim":
            triggers = [c.quote for c in claims[:3]]
        return ItemResult(item_id=item.id, tone_level=level, target=target, is_municipal_topic=municipal,
                          topic=topic, rationale=rationale, confidence=confidence, claims=claims[:5],
                          stance=stance, reply_stance=reply_stance, harm=harm, category=category,
                          triggers=[t for t in triggers if t])

    # ------------------------------------------------------------ fact check

    def judge_claim(self, claim: ClaimOut, chunks: list[ChunkInput]) -> Verdict:
        subject = stems(claim.claim_text) - GENERIC_STEMS
        # the words just before the figure say what the figure is about
        toks = tokens(claim.claim_text)
        first_number = next((i for i, t in enumerate(toks) if t.isdigit()), None)
        focus = set()
        if first_number is not None:
            focus = {stem(t) for t in toks[max(0, first_number - 4):first_number]
                     if len(t) >= 4 and not t.isdigit()} & subject
        best, best_score = None, (0, 0, 0)
        for c in chunks:
            words = stems(f"{c.title} {c.heading or ''} {c.text}")
            score = (len(focus & words), len(subject & words), 1 if quantities(c.text) else 0)
            if score[:2] != (0, 0) and score > best_score:
                best, best_score = c, score
        if best is None:
            return Verdict("no_source", "No document in the knowledge base mentions the subject of this claim.", 0.6)

        claimed = quantities(claim.claim_text)
        if not claimed:
            return Verdict("not_checkable",
                           f"“{best.title}” is related, but the keyword check cannot compare "
                           "statements without figures. A person should read it.", 0.4)
        documented = quantities(best.text)
        if not documented:
            return Verdict("not_checkable", f"“{best.title}” is related but gives no figure to compare.", 0.4)

        def fmt(v: float) -> str:
            return f"{v:,.0f}".replace(",", " ")

        about_cost = bool(COST.search(norm(claim.claim_text)))
        quote = self._best_sentence(best.text, subject, claimed | documented, about_cost)
        if claimed <= documented:
            return Verdict("supported", f"The figure matches “{best.title}”.", 0.75,
                           [EvidenceOut(best.id, "supports", quote)])
        missing = ", ".join(fmt(v) for v in sorted(claimed - documented))
        return Verdict("contradicted",
                       f"The comment states {missing}. “{best.title}” gives "
                       f"{', '.join(fmt(v) for v in sorted(documented))}.", 0.7,
                       [EvidenceOut(best.id, "contradicts", quote)])

    @staticmethod
    def _best_sentence(text: str, subject: set[str], numbers: set[float], about_cost: bool = False) -> str:
        best, best_score = text[:300], -1
        for sent in sentences(text):
            score = len(subject & stems(sent)) + 2 * len(quantities(sent) & numbers)
            if about_cost and COST.search(norm(sent)):
                score += 2      # a claim about a price is answered by the sentence that states the price
            if score > best_score:
                best, best_score = sent, score
        return best[:400]
