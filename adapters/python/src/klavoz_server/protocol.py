"""Port of @klavoz/protocol's prompt functions (prompt.ts, places.ts, tools.ts).

The fixed text comes from prompts.json, which packages/protocol/scripts/export-prompts.ts writes; only the functions that
put the text together are ported here. tests/test_golden.py checks them byte for byte against the TypeScript output.
"""

from __future__ import annotations

import json
import re
import unicodedata
from importlib import resources
from typing import Any, Iterable

from ._js import WS, collapse, cut, js_len, js_str, js_trim, json_parse


def _load_prompts() -> dict[str, Any]:
    # A copy of adapters/shared/prompts.json, written next to this file by the same script.
    return json.loads(resources.files(__package__).joinpath("prompts.json").read_text(encoding="utf-8"))


PROMPTS: dict[str, Any] = _load_prompts()

MAX_ELEMENTS: int = PROMPTS["limits"]["maxElements"]
MAX_HISTORY: int = PROMPTS["limits"]["maxHistory"]
MAX_STEPS: int = PROMPTS["limits"]["maxSteps"]
MAX_PLACES: int = PROMPTS["limits"]["maxPlaces"]
TOUR_MARKER: str = PROMPTS["tour"]["marker"]
TOUR_RULES: str = PROMPTS["tour"]["rules"]
CHAT_TEXT: dict[str, str] = PROMPTS["chat"]
SHOW_ME: dict[str, Any] = PROMPTS["showMe"]

#: The show_me tool as each API wants it.
SHOW_ME_OPENAI = {"type": "function", "function": {"name": SHOW_ME["name"], "description": SHOW_ME["description"], "parameters": SHOW_ME["schema"]}}
SHOW_ME_ANTHROPIC = {"name": SHOW_ME["name"], "description": SHOW_ME["description"], "input_schema": SHOW_ME["schema"]}

_SLOT = re.compile(r"\{([A-Za-z0-9_]+)\}")


def fill_text(template: str, values: dict[str, Any]) -> str:
    return _SLOT.sub(lambda m: js_str(values[m.group(1)]) if m.group(1) in values else m.group(0), template)


# ---- places.ts ----


def _words(text: str) -> list[str]:
    """text.toLocaleLowerCase().split(/[^\\p{L}\\p{N}]+/u).filter(w => w.length > 2)"""
    out: list[str] = []
    current: list[str] = []
    for ch in text.lower():
        if unicodedata.category(ch)[0] in ("L", "N"):
            current.append(ch)
        else:
            out.append("".join(current))
            current = []
    out.append("".join(current))
    return [w for w in out if js_len(w) > 2]


def places_for(places: list[dict[str, Any]] | None, goal: str = "", max_places: float | None = None) -> list[dict[str, Any]]:
    limit = MAX_PLACES if max_places is None else max_places
    if not places or len(places) <= limit:
        return places or []
    wanted = _words(goal)

    def score(p: dict[str, Any]) -> int:
        own = _words(f"{js_str(p.get('label'))} {p.get('does') or ''} {js_str(p.get('tour'))}")
        return len([w for w in wanted if any(o.startswith(w) or w.startswith(o) for o in own)])

    ranked = sorted(((p, i, score(p)) for i, p in enumerate(places)), key=lambda x: (-x[2], x[1]))
    best = [p for p, _, _ in ranked[: int(limit)]]
    kept = {p.get("tour") for p in best}
    on_the_way = {t for p in best for t in (p.get("open") or [])}
    return best + [p for p in places if p.get("tour") in on_the_way and p.get("tour") not in kept]


def places_text(knowledge: dict[str, Any] | None, goal: str = "", max_places: float | None = None) -> str:
    every = (knowledge or {}).get("places") or []
    label = {p.get("tour"): p.get("label") for p in every}
    lines = []
    for p in places_for(every, goal, max_places):
        parts = [cut(p.get("tour"), 60), cut(p.get("label"), 80)]
        if p.get("route"):
            parts.append(f"page {cut(p['route'], 120)}")
        if p.get("open"):
            parts.append("open " + " > ".join(f"{cut(label.get(t), 40) or t} ({cut(t, 60)})" for t in p["open"][:6]))
        if p.get("does"):
            parts.append(cut(p["does"], 200))
        if p.get("needs"):
            parts.append(f"needs: {cut(p['needs'], 120)}")
        lines.append(" | ".join(parts))
    return "<places>\n" + "\n".join(lines) + "\n</places>" if lines else ""


# ---- prompt.ts ----


def _attr(value: str | None, length: int) -> str:
    return cut(value, length).replace('"', "'")


def tour_instructions(knowledge: dict[str, Any] | None = None, goal: str = "", max_places: float | None = None) -> str:
    """System instructions of a tour step call. With max_places=math.inf they do not depend on the goal."""
    app = (knowledge or {}).get("app")
    about = f'\n\n<app name="{cut(app.get("name"), 80)}">\n{cut(app.get("description"), 4000)}\n</app>' if app else ""
    places = places_text(knowledge, goal, max_places)
    return f"{TOUR_MARKER}{about}{chr(10) * 2 + places if places else ''}\n\n{TOUR_RULES}"


def match_goals(goal: str, goals: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    goals = goals or []
    text = goal.lower()
    hits = [g for g in goals if any(word.lower() in text for word in (g.get("match") or []))]
    if hits:
        return hits[:3]
    return goals if len(goals) <= 3 else []


def element_line(e: dict[str, Any]) -> str:
    tour = f" | tour={cut(e['tour'], 60)}" if e.get("tour") else ""
    return f"{e['id']} | {cut(e.get('role'), 20) or 'element'} | {cut(e.get('label'), 80)}{tour}"


def tour_input(request: dict[str, Any], knowledge: dict[str, Any] | None = None) -> str:
    lines: list[str] = []
    screen = request["screen"]
    lines.append(f"<goal>{cut(request['goal'], 300)}</goal>")
    if request.get("locale"):
        lines.append(f"<locale>{cut(request['locale'], 10)}</locale>")

    hints = match_goals(request["goal"], (knowledge or {}).get("goals"))
    own = cut(request.get("hint"), 400)
    if hints or own:
        lines.append("<hints>")
        if own:
            lines.append(f"- {own}")
        for h in hints:
            done = f" (reached when: {cut(h['doneWhen'], 160)})" if h.get("doneWhen") else ""
            lines.append(f"- {cut(h.get('hint'), 400)}{done}")
        lines.append("</hints>")

    lines.append(f'<screen route="{_attr(screen.get("route"), 200)}" title="{_attr(screen.get("title"), 120)}">')
    state = screen.get("state")
    if state and js_trim(state):
        lines.append(f"state: {cut(state, 800)}")
    seen: set[str] = set()
    for e in screen.get("elements") or []:
        if not e or not e.get("id") or js_len(e["id"]) > 10 or e["id"] in seen:
            continue
        seen.add(e["id"])
        lines.append(element_line(e))
        if len(seen) >= MAX_ELEMENTS:
            break
    lines.append("</screen>")

    lines.append("<unmet>")
    unmet = [u for u in (screen.get("unmet") or []) if u and js_trim(u)][:10]
    lines.extend(f"- {cut(item, 160)}" for item in unmet)
    lines.append("</unmet>")

    lines.append("<steps>")
    for i, s in enumerate(request["steps"][-MAX_HISTORY:]):
        target = cut(s.get("target") or "", 60) or "none"
        lines.append(f"{i + 1}. {cut(s.get('text'), 200)} [target: {target}; user: {s.get('outcome') or 'unknown'}]")
    lines.append("</steps>")

    data = [(k, v) for k, v in (request.get("userData") or {}).items() if v]
    if data:
        lines.append("<your-data>")
        for kind, names in data[:10]:
            lines.append(f"{cut(kind, 40)}: {', '.join(cut(n, 60) for n in names[:20])}")
        lines.append("</your-data>")
    return "\n".join(lines)


_NAMED = re.compile(f'\\{{[{WS}]*"target"[{WS}]*:')
_LOOSE = re.compile(
    f'\\{{[{WS}]*"target"[{WS}]*:[{WS}]*(?:null|"([^"]*)")[{WS}]*,[{WS}]*"text"[{WS}]*:[{WS}]*"([\\s\\S]*)"[{WS}]*,'
    f'[{WS}]*"waitFor"[{WS}]*:[{WS}]*"([A-Za-z0-9_]+)"[{WS}]*,[{WS}]*"done"[{WS}]*:[{WS}]*(true|false)[{WS}]*\\}}'
)
_PIECES = re.compile(f'"(?:target|waitFor|done)"[{WS}]*:')


def _read_answer(answer: str) -> Any:
    end = answer.rfind("}")
    nameds = list(_NAMED.finditer(answer))
    named = nameds[-1].start() if nameds else -1
    if named > end:
        return None
    for start in (answer.find("{"), named):
        if start < 0 or end <= start:
            continue
        try:
            return json_parse(answer[start : end + 1])
        except ValueError:
            pass
    if named > 0:
        answer = answer[named:]
    m = _LOOSE.search(answer)
    if not m:
        return None
    text = re.sub(r'\\(["\\/])', r"\1", m.group(2).replace("\\n", " "))
    return {"target": m.group(1), "text": text, "waitFor": m.group(3), "done": m.group(4) == "true"}


def parse_step(answer: str | None, ids: Iterable[str]) -> dict[str, Any] | None:
    """Reads the model's answer against the ids that were on the screen; None when it cannot be used."""
    if not answer or not js_trim(answer):
        return None
    root = _read_answer(answer)
    if not isinstance(root, dict):
        return None
    text = js_trim(root["text"]) if isinstance(root.get("text"), str) else ""
    if not text or _PIECES.search(text):
        return None
    target = (js_trim(root["target"]) or None) if isinstance(root.get("target"), str) else None
    done = root.get("done") is True
    invented = bool(target) and target not in set(ids)
    if invented or done:
        target = None
    w = js_trim(root["waitFor"]).lower() if isinstance(root.get("waitFor"), str) else ""
    wait_for = "none" if target is None else (w if w in ("click", "input", "route") else "click")
    return {"target": target, "text": cut(text, 400), "waitFor": wait_for, "done": done, "inventedTarget": invented}


# ---- tools.ts ----


def chat_instructions(knowledge: dict[str, Any] | None = None, allow_tours: bool = True, question: str = "") -> str:
    """System prompt of the built-in chat."""
    app = (knowledge or {}).get("app")
    name = app.get("name") if app and app.get("name") is not None else CHAT_TEXT["unknownName"]
    about = fill_text(CHAT_TEXT["about"], {"name": app.get("name"), "description": app.get("description")}) if app else CHAT_TEXT["aboutUnknown"]
    found = places_text(knowledge, question)
    places = fill_text(CHAT_TEXT["places"], {"places": found}) if found else ""
    tours = CHAT_TEXT["tours"] if allow_tours else ""
    return f"{about}{places}{tours}{fill_text(CHAT_TEXT['scope'], {'name': name})}{CHAT_TEXT['closing']}"


__all__ = [
    "CHAT_TEXT", "MAX_ELEMENTS", "MAX_HISTORY", "MAX_PLACES", "MAX_STEPS", "PROMPTS", "SHOW_ME", "SHOW_ME_ANTHROPIC",
    "SHOW_ME_OPENAI", "TOUR_MARKER", "TOUR_RULES", "chat_instructions", "cut", "element_line", "fill_text",
    "match_goals", "parse_step", "places_for", "places_text", "tour_input", "tour_instructions",
]
