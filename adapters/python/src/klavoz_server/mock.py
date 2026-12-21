"""Port of packages/server/src/providers/mock.ts: a deterministic model without network, for tests and demos."""

from __future__ import annotations

import math
import re
from typing import Any, AsyncIterator

from ._js import B, WS, collapse, js_len, js_slice, js_trim, json_stringify
from .protocol import match_goals
from .providers import Completion, CompleteRequest, StreamRequest

_I = re.IGNORECASE
_CLOSE = re.compile(f"{B}(cancel|close|dismiss|iptal|kapat|vazge[çc]){B}|^[{WS}]*[x×✕][{WS}]*\\Z", _I)
_SAVE = re.compile(f"{B}(save|submit|publish|kaydet|g[öo]nder|yay[ıi]nla){B}", _I)
_HOW_TO = re.compile(f"{B}(how|where|show){B}|nas[ıi]l|nerede|g[öo]ster", _I)
_TURKISH_CHARS = re.compile("[çğıöşüÇĞİÖŞÜ]")
_NASIL = re.compile("nas[ıi]l", _I)
_BUTTON = re.compile("^(button|menuitem|tab|link)", _I)
_FIELD = re.compile("^(input|textarea)", _I)
_EMPTY = re.compile(f"\\(empty{B}", _I)
_FILLED_OR_CHECKED = re.compile(r"\((filled|checked)\)", _I)
_DONE_STATE = re.compile(f"{B}(saved|created|kaydedildi|oluşturuldu){B}", _I)
_SEGMENT = re.compile(f"[,;.]|{B}then{B}|{B}sonra{B}", _I)
_CLEAN = re.compile(r"\((empty|filled)[^)]*\)", _I)
_SPLIT = re.compile(f"[{WS}-]+")


def looks_turkish(text: str) -> bool:
    return bool(_TURKISH_CHARS.search(text) or _NASIL.search(text))


def stems(text: str) -> list[str]:
    """Lowercase words of 3+ letters, stemmed to their first 4 letters."""
    lowered = text.replace("İ", "i").lower()
    # [^\p{L}\p{N}\s-]: Python's \w is letters, digits, the underscore and a few marks.
    kept = "".join(ch if (ch.isalnum() and ch != "_") or ch == "-" or re.match(f"[{WS}]", ch) else " " for ch in lowered)
    return [js_slice(w, 4) for w in _SPLIT.split(kept) if js_len(w) >= 3]


def _clean(label: str) -> str:
    return js_trim(collapse(_CLEAN.sub("", label)))


def _is_button(e: dict[str, Any]) -> bool:
    return bool(_BUTTON.search(e["role"]))


def _done_markers(done_when: str | None) -> list[str]:
    if not done_when or not js_trim(done_when):
        return []
    tokens = [t for t in re.split(f"[{WS},;:\"'`]+", done_when.lower()) if t]
    marked = [t for t in tokens if re.search("[-_]", t)]
    if marked:
        return marked
    last = re.sub(r"[.!]\Z", "", tokens[-1]) if tokens else ""
    return [last] if last and js_len(last) >= 4 else []


def mock_step(request: dict[str, Any], knowledge: dict[str, Any] | None = None) -> dict[str, Any]:
    """Picks the next step from the screen the way a careful but simple model would."""
    screen = request["screen"]
    elements = [e for e in (screen.get("elements") or []) if e and e.get("id")]
    turkish = (request.get("locale") or "").lower().startswith("tr") or looks_turkish(request["goal"])

    def click(e: dict[str, Any]) -> dict[str, Any]:
        label = _clean(e["label"])
        return {
            "target": e["id"],
            "text": f"{label} öğesine tıkla." if turkish else f"Click {label}.",
            "waitFor": "route" if e["role"].startswith("link") else "click",
            "done": False,
        }

    state = screen.get("state") or ""

    # A blocking dialog comes first: answer it, keeping the user's work.
    if re.search("blocking", state, _I):
        buttons = [e for e in elements if _is_button(e) and not _CLOSE.search(e["label"])]
        pick = buttons[0] if buttons else next((e for e in elements if _is_button(e)), elements[0] if elements else None)
        if pick:
            return click(pick)

    unmet = [u for u in (screen.get("unmet") or []) if u and js_trim(u)]
    if unmet:
        empty = next((e for e in elements if _FIELD.search(e["role"]) and _EMPTY.search(e["label"])), None)
        if empty:
            label = _clean(empty["label"])
            return {"target": empty["id"], "text": f"{label} alanını doldur." if turkish else f"Fill in {label}.", "waitFor": "input", "done": False}

    hints = match_goals(request["goal"], (knowledge or {}).get("goals"))
    markers = [m for h in hints for m in _done_markers(h.get("doneWhen"))]
    low_state = state.lower()
    if any(m in low_state for m in markers) or _DONE_STATE.search(state):
        return {"target": None, "text": "Tamam, hedefe ulaştın." if turkish else "Done, you reached your goal.", "waitFor": "none", "done": True}

    words = set(stems(f"{request['goal']} {' '.join(h['hint'] for h in hints)}"))
    used = [s for s in request["steps"] if s.get("outcome") == "done"]

    def was_used(e: dict[str, Any]) -> bool:
        # Ids are only valid for one read, so a used element is known by its tour name or label.
        label = _clean(e["label"])
        return any(
            (s.get("target") and (s["target"] == e.get("tour") or s["target"] == e["label"])) or (js_len(label) >= 3 and label in (s.get("text") or ""))
            for s in used
        )

    route = " ".join(stems(screen.get("route") or ""))

    def is_here(e: dict[str, Any]) -> bool:
        # A navigation link to the page the user is already on is not a step.
        if not e["role"].startswith("link"):
            return False
        label = stems(_clean(e["label"]))
        return len(label) > 0 and all(w in route for w in label)

    # A hint is a path ("Deals in the sidebar, then New deal..."): its earliest part that the screen can do comes first.
    for segment in [part for h in hints for part in _SEGMENT.split(h["hint"])]:
        part = set(stems(segment or ""))
        if not part:
            continue
        pick, pick_score = None, 0
        for e in elements:
            if was_used(e) or is_here(e) or _FILLED_OR_CHECKED.search(e["label"]):
                continue
            if unmet and _SAVE.search(e["label"]):
                continue
            overlap = len([w for w in stems(f"{e['label']} {e.get('tour') or ''}") if w in part])
            if overlap > pick_score:
                pick, pick_score = e, overlap
        if pick:
            return click(pick)

    best, best_score = None, 0.0
    for e in elements:
        if was_used(e):
            continue
        if unmet and _SAVE.search(e["label"]):
            continue
        overlap = len([w for w in stems(f"{e['label']} {e.get('tour') or ''}") if w in words])
        if not overlap:
            continue
        score = overlap + (0.5 if _is_button(e) or e["role"].startswith("link") else 0)
        if score > best_score:
            best, best_score = e, score
    if best:
        return click(best)

    return {
        "target": None,
        "text": "Bu ekranda hedefine götüren bir şey göremiyorum; menüden ilgili sayfayı aç."
        if turkish
        else "Nothing on this screen leads there; open the right page from the menu.",
        "waitFor": "none",
        "done": False,
    }


def _tokens(text: str | None) -> int:
    return math.ceil(js_len(text or "") / 4)


class MockProvider:
    """The deterministic mock model (mock/mock), no key needed."""

    name = "mock"

    async def complete(self, request: CompleteRequest) -> Completion:
        text = json_stringify(mock_step(request.tour, request.knowledge)) if request.tour else "This is the mock model. Configure a provider for real answers."
        return Completion(text=text, input_tokens=_tokens(request.system) + _tokens(request.prompt), output_tokens=_tokens(text), model="mock")

    async def stream(self, request: StreamRequest) -> AsyncIterator[dict[str, Any]]:
        last = next((m["content"] for m in reversed(request.messages) if m["role"] == "user"), "")
        turkish = looks_turkish(last)
        how_to = bool(_HOW_TO.search(last))
        can_tour = any(t.get("name") == "show_me" for t in request.tools or [])
        out = ""
        if how_to and can_tour:
            sentence = "Ekranında adım adım göstereyim." if turkish else "Let me show you on your screen."
        else:
            echo = js_slice(js_trim(last), 200)
            sentence = (
                f'Mock model: "{echo}" dedin. Gerçek cevaplar için bir sağlayıcı ayarla.'
                if turkish
                else f'Mock model: you said "{echo}". Configure a provider for real answers.'
            )
        for word in re.split("(?<= )", sentence):
            if word:
                out += word
                yield {"type": "delta", "text": word}
        if how_to and can_tour:
            yield {"type": "tool", "name": "show_me", "input": {"goal": js_slice(js_trim(last), 300)}}
        yield {
            "type": "usage",
            "inputTokens": _tokens(request.system) + sum(_tokens(m["content"]) for m in request.messages),
            "outputTokens": _tokens(out),
        }
