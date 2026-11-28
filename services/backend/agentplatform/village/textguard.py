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

_TLDS = ("com|net|org|io|ai|dev|app|co|me|info|biz|xyz|ly|gg|sh|tv|uk|ca|de|ru|cn|"
         "link|site|online|top|page|ws|cc|gl|eu|fr|jp|nl|au|onion")
_URL = re.compile(
    r"(?:[a-z][a-z0-9+.\-]{1,20}://)"                       # any scheme://
    r"|(?:\bwww\d*\.)"                                       # www.
    r"|(?:\b(?:mailto|javascript|data|file|ftp|tel|sms):)"   # schemes without //
    rf"|(?:\b[a-z0-9](?:[a-z0-9\-]{{0,61}}[a-z0-9])?(?:\.[a-z0-9\-]{{1,63}})*\.(?:{_TLDS})\b(?![-]))"
    r"|(?:\b\d{1,3}(?:\.\d{1,3}){3}\b)",                    # an IPv4 address
    re.IGNORECASE)

_SPACES = re.compile(r"[ \t]+")
_BLANK_LINES = re.compile(r"\n{3,}")

# Fields whose text may keep its line breaks. Everything else is one line.
MULTILINE = frozenset({"text", "section", "away_note", "description"})
# Strings the guard never touches: the model's own idempotency key must
# round-trip exactly, or a retry would not match its first receipt.
UNTOUCHED = frozenset({"request_id"})


class TextRefused(ValueError):
    """The text can't be shown to anyone as written. `reason` is in plain
    words for the model to correct from."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def _drop(ch: str, multiline: bool) -> bool:
    if ch == "\n":
        return not multiline
    if ch == "\t":
        return False
    cat = unicodedata.category(ch)
    if cat in ("Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"):
        return True
    o = ord(ch)
    return 0xFE00 <= o <= 0xFE0F or 0xE0100 <= o <= 0xE01EF   # variation selectors


def _fold_word(m: re.Match) -> str:
    w = m.group(0)
    if _LATIN.search(w) and any(ch in _CONFUSABLE_CHARS for ch in w):
        return w.translate(_CONFUSABLE)
    return w


def fold(text: str) -> str:
    """Mixed-script words folded to Latin; other words unchanged."""
    return _WORD.sub(_fold_word, text)


def clean(text: object, *, multiline: bool = True) -> str:
    """NFKC, invisibles and controls dropped, confusables folded. Never
    refuses and keeps `<`/`>` (the data-tag escaper handles those), so it is
    safe on any string on the way into a prompt."""
    s = unicodedata.normalize("NFKC", str(text))
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    s = "".join(" " if ch == "\n" and not multiline else ch
                for ch in s if ch == "\n" or not _drop(ch, multiline))
    return fold(s)


def has_link(text: str) -> bool:
    return bool(_URL.search(fold(unicodedata.normalize("NFKC", text))))


def guard(text: object, *, cap: int | None = None, multiline: bool = False,
          field: str = "text") -> str:
    """The full pass for one persona-authored string. Raises TextRefused."""
    if not isinstance(text, str):
        raise TextRefused(f"{field} must be text")
    s = clean(text, multiline=multiline).replace("<", "").replace(">", "")
    s = _SPACES.sub(" ", s)
    if multiline:
        s = _BLANK_LINES.sub("\n\n", "\n".join(line.strip() for line in s.split("\n")))
    s = s.strip()
    if _URL.search(s):
        raise TextRefused(f"{field}: links and web addresses are not allowed in the village")
    if cap is not None and len(s) > cap:
        raise TextRefused(f"{field} is longer than {cap} characters")
    return s


def guard_args(value: Any, schema: dict[str, Any] | None = None, field: str = "args") -> Any:
    """Every string in a tool call's arguments through `guard`, capped by the
    contract schema's `maxLength` where it names one. Keys are kept as they
    are (the schema allows only its own names); `request_id` is untouched."""
    schema = schema or {}
    if isinstance(value, str):
        return guard(value, cap=schema.get("maxLength"), field=field,
                     multiline=field.rsplit(".", 1)[-1] in MULTILINE)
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
        return {k: (v if k in UNTOUCHED else guard_args(v, props.get(k), f"{field}.{k}"))
                for k, v in value.items()}
    if isinstance(value, list):
        item = schema.get("items")
        return [guard_args(v, item, field) for v in value]
    return value
