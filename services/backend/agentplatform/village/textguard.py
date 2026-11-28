"""The one pass every persona-authored string takes (plan §10.3).

Text a character writes (a `say`, a told rule, a caption, a resident's name, a
mark or keepsake sentence, a note, the "how I play" section) is shown to the
other characters' planners and look-backs, so it is a prompt-injection path
between personas. This module makes that text plain:

- NFKC, so full-width and other compatibility forms become their plain letters;
- control, format (zero-width, bidi, tag characters) and variation-selector
  characters removed; line breaks kept only where the field is multi-line;
- confusables folded: inside a word that mixes Latin letters with Cyrillic or
  Greek look-alikes, the look-alikes become their Latin letters, so "exаmple"
  with a Cyrillic а reads (and is checked) as "example". A word wholly in
  another script is left alone;
- `<` and `>` removed, so nothing in it can open or close a tag;
- links refused (a scheme, `www.`, a bare domain with a common TLD, an IP
  address), checked on the folded text;
- capped after normalising, because NFKC can lengthen a string the schema
  already measured.

Phrases like "ignore previous" are not filtered: a filter invites paraphrase.
Containment is the data tags (`prompts.wrap_data`), not this module.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any

from agentplatform.village.contract import REF as _REF

# Cyrillic and Greek letters that render like Latin ones (Unicode TR39's
# commonest whole-glyph pairs). Folded only inside mixed-script words.
_CONFUSABLE = str.maketrans({
    # Cyrillic lower
    "а": "a", "е": "e", "ѐ": "e", "ё": "e", "һ": "h", "і": "i", "ї": "i", "ј": "j",
    "к": "k", "о": "o", "р": "p", "с": "c", "у": "y",
    "х": "x", "ѕ": "s", "ԁ": "d", "ԛ": "q", "ԝ": "w", "ɡ": "g",
    # Cyrillic upper
    "А": "A", "В": "B", "Е": "E", "Ѐ": "E", "Ё": "E", "Н": "H", "І": "I", "Ї": "I", "Ј": "J",
    "К": "K", "М": "M", "О": "O", "Р": "P", "С": "C", "Т": "T", "У": "Y", "Х": "X", "Ѕ": "S",
    "Ԁ": "D", "Ԛ": "Q", "Ԝ": "W",
    # Greek
    "α": "a", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "ο": "o", "ρ": "p", "τ": "t", "υ": "u",
    "χ": "x", "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H", "Ι": "I", "Κ": "K", "Μ": "M",
    "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Υ": "Y", "Χ": "X",
})
_CONFUSABLE_CHARS = frozenset(chr(k) for k in _CONFUSABLE)
_WORD = re.compile(r"\S+")
_LATIN = re.compile(r"[A-Za-z]")

# --- link detection ------------------------------------------------------------
# A tokenizer, not one big regex: every pattern below is bounded or literal,
# so detection is linear in the text, and the text is capped before it runs.
TLDS = frozenset((
    "com net org io ai dev app co me info biz xyz ly gg sh tv uk ca de ru cn link site "
    "online top page ws cc gl eu fr jp nl au onion zip mov tk so to is im fm cloud live "
    "club shop pw").split())
_DOTS = str.maketrans({"。": ".", "．": ".", "｡": ".", "․": ".",
                       "﹒": ".", "܁": ".", "۔": "."})
# Defanged dots: evil[.]com, evil(dot)com, evil{.}com, evil . com.
_DEFANG = re.compile(r" ?[\[({] ?(?:\.|dot) ?[\])}] ?| \. ", re.IGNORECASE)
_LINKISH = re.compile(
    r"://"                                                    # any scheme://
    r"|(?<![a-z0-9])(?:javascript|vbscript|mailto|file):"     # schemes without //
    r"|(?<![a-z0-9])data:[a-z]{1,20}/"                        # a data: URI
    r"|(?<![a-z0-9])(?:tel|sms):[+0-9]"
    r"|(?<![a-z0-9])localhost(?![a-z0-9])"
    r"|\[[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\]",             # an IPv6 literal
    re.IGNORECASE)
_SPACES = re.compile(r"[ \t]+")
_BLANK_LINES = re.compile(r"\n{3,}")
_JOINERS = "‌‍"                                     # ZWNJ, ZWJ

# Default cap for a string the schema doesn't measure, applied before detection.
MAX_TEXT = 4000

# Fields whose text may keep its line breaks. Everything else is one line.
MULTILINE = frozenset({"text", "section", "away_note", "description"})
# The model's idempotency key round-trips exactly (a retry must match its
# first receipt), so it is checked against a plain pattern, never rewritten.
REQUEST_ID = re.compile(r"^[A-Za-z0-9_.:-]{1,100}$")
# contract.REF: ids, names, places, targets. Cleaned and link-checked, but its
# `<`/`>` are left for the renderer to escape (wrap_data does).


class TextRefused(ValueError):
    """The text can't be shown to anyone as written. `reason` is in plain
    words for the model to correct from."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def _host_char(ch: str) -> bool:
    return ch in "-._" or unicodedata.category(ch)[0] in "LMN"


def _host_link(token: str, after: str) -> bool:
    """One maximal run of letters/marks/digits (any script) and - . _."""
    labels = [x for x in token.strip(".").split(".")]
    if len(labels) < 2 or not labels[-1] or not labels[-2]:
        return False
    low = [x.lower() for x in labels]
    if low[0].startswith("www") or any(x.startswith("xn--") for x in low):
        return True
    raw_tld = labels[-1].rstrip("-_")
    tld = raw_tld.lower()
    pathish = after in ("/", ":")
    if tld in TLDS and (raw_tld in (tld, tld.upper()) or pathish):
        # A title-case TLD right after a word (`Done.Me too`, `e.g.Ai`) reads
        # as a sentence; `evil.com`, `EVIL.COM` and `Evil.Io/x` don't.
        return True
    if len(labels) == 4 and all(x.isdigit() and len(x) <= 3 and int(x) <= 255 for x in labels):
        # A bare quad is usually a version; a private or loopback one, or
        # one with a port or path, is an address.
        a, b = int(labels[0]), int(labels[1])
        private = (a in (10, 127) or (a, b) == (192, 168) or (a == 172 and 16 <= b <= 31)
                   or (a, b) == (169, 254))
        return pathish or private
    return False


def has_link(text: str) -> bool:
    """Linear: the bounded patterns, then one pass over host-like tokens.
    Run on NFKC text with every look-alike folded (all words, not only mixed
    ones), joiners gone, odd dots made dots and defanged dots undone."""
    d = unicodedata.normalize("NFKC", str(text)).translate(_DOTS).translate(_CONFUSABLE)
    d = "".join(ch for ch in d if ch not in _JOINERS)
    d = _DEFANG.sub(".", _SPACES.sub(" ", d))
    if _LINKISH.search(d):
        return True
    i, n = 0, len(d)
    while i < n:
        if not _host_char(d[i]):
            i += 1
            continue
        j = i
        while j < n and _host_char(d[j]):
            j += 1
        token = d[i:j]
        if token[:4].lower() == "xn--" or ".xn--" in token.lower():
            return True                                      # punycode, dotted or not
        if "." in token and _host_link(token, d[j] if j < n else ""):
            return True
        i = j
    return False


def _drop(ch: str, prev: str, nxt: str) -> bool:
    """Controls, format characters (zero-width, bidi overrides and isolates,
    tag characters), surrogates, private use and variation selectors. A
    joiner stays between two non-ASCII letters or symbols (emoji sequences,
    scripts that need one)."""
    if ch in _JOINERS:
        return not all(c and ord(c) > 127 and unicodedata.category(c)[0] in "LMS"
                       for c in (prev, nxt))
    cat = unicodedata.category(ch)
    if cat in ("Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"):
        return True
    o = ord(ch)
    return 0xFE00 <= o <= 0xFE0F or 0xE0100 <= o <= 0xE01EF


def _fold_word(m: re.Match) -> str:
    w = m.group(0)
    if _LATIN.search(w) and any(ch in _CONFUSABLE_CHARS for ch in w):
        return w.translate(_CONFUSABLE)
    return w


def fold(text: str) -> str:
    """Mixed-script words folded to Latin; other words unchanged."""
    return _WORD.sub(_fold_word, text)


def clean(text: object, *, multiline: bool = True, fold_confusables: bool = True) -> str:
    """NFKC, invisibles and controls dropped, confusables folded. Never
    refuses and keeps `<`/`>` (the data-tag escaper handles those), so it is
    safe on any string on the way into a prompt."""
    s = unicodedata.normalize("NFKC", str(text)).replace("\r\n", "\n").replace("\r", "\n")
    out: list[str] = []
    for i, ch in enumerate(s):
        if ch == "\n":
            out.append("\n" if multiline else " ")
        elif ch == "\t" or not _drop(ch, out[-1] if out else "", s[i + 1] if i + 1 < len(s) else ""):
            out.append(ch)
    s = "".join(out)
    return fold(s) if fold_confusables else s


def guard(text: object, *, cap: int | None = None, multiline: bool = False,
          field: str = "text", strip_tags: bool = True) -> str:
    """The full pass for one persona-authored string. Raises TextRefused."""
    if not isinstance(text, str):
        raise TextRefused(f"{field} must be text")
    limit = cap if cap is not None else MAX_TEXT
    if len(text) > 4 * limit + 64:
        # Before any normalising or scanning: nothing this long can fit.
        raise TextRefused(f"{field} is longer than {limit} characters")
    s = clean(text, multiline=multiline)
    if strip_tags:
        s = s.replace("<", "").replace(">", "")
    s = _SPACES.sub(" ", s)
    if multiline:
        s = _BLANK_LINES.sub("\n\n", "\n".join(line.strip() for line in s.split("\n")))
    s = s.strip()
    if len(s) > limit:
        raise TextRefused(f"{field} is longer than {limit} characters")
    if has_link(s):
        raise TextRefused(f"{field}: links and web addresses are not allowed in the village")
    return s


def guard_args(value: Any, schema: dict[str, Any] | None = None, field: str = "args") -> Any:
    """Every string in a tool call's arguments through `guard`, capped by the
    contract schema's `maxLength` where it names one. Keys are kept as they
    are (the schema allows only its own names); `request_id` must match
    REQUEST_ID and is never rewritten."""
    schema = schema or {}
    if isinstance(value, str):
        return guard(value, cap=schema.get("maxLength"), field=field,
                     multiline=field.rsplit(".", 1)[-1] in MULTILINE,
                     strip_tags=schema != _REF)
    if isinstance(value, dict):
        props = schema.get("properties") or {}
        alts = schema.get("oneOf")
        if alts and not props:
            # A tagged union (ops, habit kinds): the branch whose const matches.
            for alt in alts:
                for key, sub in (alt.get("properties") or {}).items():
                    if "const" in sub and value.get(key) == sub["const"]:
                        props = alt["properties"]
                        break
                if props:
                    break
        out = {}
        for k, v in value.items():
            if k == "request_id":
                if not (isinstance(v, str) and REQUEST_ID.match(v)):
                    raise TextRefused("request_id may use only letters, digits and _ . : - "
                                      "(at most 100)")
                out[k] = v
            else:
                out[k] = guard_args(v, props.get(k), f"{field}.{k}")
        return out
    if isinstance(value, list):
        item = schema.get("items")
        return [guard_args(v, item, field) for v in value]
    return value
