"""Port of packages/server/src/limits.ts (the in-memory limiter) and the stats of stats.ts, both per process."""

from __future__ import annotations

import math
import re
import time
from dataclasses import dataclass
from typing import Any, Callable, Optional

MINUTE = 60_000
DAY = 86_400_000
MAX_COUNTERS = 100_000


@dataclass
class Limits:
    """Limits on the requests that call a model (tour steps and chat messages). 0 turns one off."""

    #: Model requests a minute from one client (IP address).
    per_minute: int = 300
    #: Model requests a day from one client.
    per_day: int = 5000
    #: Model requests a day with one public key (or all of them, without keys), whoever sends them.
    per_key_per_day: int = 10_000

    def __post_init__(self) -> None:
        for name in ("per_minute", "per_day", "per_key_per_day"):
            value = getattr(self, name)
            # A typo must not silently turn the limit off.
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value < 0:
                raise ValueError(f"Klavoz: limits.{name} must be a number, 0 or more.")
            setattr(self, name, math.floor(value))


@dataclass
class LimitHit:
    #: Seconds until the window starts again.
    retry_after: int
    #: minute, day or key
    scope: str


_LOOPBACK = re.compile(r"^(::ffff:)?127\.|^\[?::1\]?$", re.I)


def is_loopback(ip: str) -> bool:
    return bool(_LOOPBACK.search(ip.strip()))


def client_of(ip: str) -> str:
    """An IPv6 user usually owns a whole /64, so those addresses count as one client."""
    address = re.sub(r"%.*$", "", re.sub(r"^\[|\]$", "", ip.strip().lower()))
    mapped = re.match(r"^::ffff:(\d+\.\d+\.\d+\.\d+)$", address)
    if mapped:
        return mapped.group(1)
    if ":" not in address:
        return address
    head, _, tail = address.partition("::")
    left = head.split(":") if head else []
    right = tail.split(":") if tail else []
    groups = [*left, *["0"] * max(0, 8 - len(left) - len(right)), *right] if "::" in address else left
    return ":".join(re.sub(r"^0+(?=.)", "", g) for g in groups[:4]) + "::/64"


def forwarded_ip(header: Optional[str], hops: int) -> Optional[str]:
    """The client's address behind `hops` trusted proxies, read from the right of X-Forwarded-For."""
    parts = [p.strip() for p in (header or "").split(",") if p.strip()]
    return parts[len(parts) - hops] if 0 < hops <= len(parts) else None


class RateLimiter:
    """Counters in memory, per process."""

    def __init__(self, limits: Optional[Limits] = None, now: Callable[[], float] = lambda: time.time() * 1000, max_counters: int = MAX_COUNTERS) -> None:
        self.limits = limits or Limits()
        self.now = now
        self.max = max_counters
        self.counters: dict[str, list[float]] = {}  # id -> [count, reset_at]

    def _checks(self, key: str, ip: Optional[str]) -> list[tuple[str, int, int, str]]:
        # This machine itself is a developer or a proxy in front, never one client.
        client = client_of(ip) if ip and not is_loopback(ip) else None
        checks = [(f"k|{key}", self.limits.per_key_per_day, DAY, "key")]
        # Without an address every user would share one counter, so only the key's total applies.
        if client:
            checks = [(f"m|{client}", self.limits.per_minute, MINUTE, "minute"), (f"d|{client}", self.limits.per_day, DAY, "day"), *checks]
        return [c for c in checks if c[1] > 0]

    def take(self, key: str, ip: Optional[str]) -> Optional[LimitHit]:
        """Counts a request, or says which limit stops it. A stopped request uses up none of the limits."""
        now = self.now()
        active = self._checks(key, ip)
        for cid, limit, _, scope in active:
            counter = self.counters.get(cid)
            if counter and counter[1] > now and counter[0] >= limit:
                return LimitHit(max(1, math.ceil((counter[1] - now) / 1000)), scope)
        for cid, _, window, _ in active:
            counter = self.counters.get(cid)
            if counter and counter[1] > now:
                counter[0] += 1
            else:
                self.counters.pop(cid, None)
                self._make_room(now)
                self.counters[cid] = [1, now + window]
        return None

    def _make_room(self, now: float) -> None:
        if len(self.counters) < self.max:
            return
        for cid in [cid for cid, c in self.counters.items() if c[1] <= now]:
            del self.counters[cid]
        # A key's total is never dropped: losing it would lift the limit that matters most.
        for cid in list(self.counters):
            if len(self.counters) < self.max:
                break
            if not cid.startswith("k|"):
                del self.counters[cid]


MODES = ("tagged", "untagged")
FIELDS = ("started", "finished", "goalReached", "steps", "replayed", "invalidTargets", "failures", "modelMs", "screenMs", "inputTokens", "outputTokens", "cost")
MAX_OPEN_TOURS = 50_000


def _round(v: float, digits: int) -> float:
    # Math.round: halves go up.
    scaled = math.floor(v * 10**digits + 0.5)
    result = scaled / 10**digits
    return int(result) if result == int(result) else result


class StatsStore:
    """Tour measurements per screen-reading mode, in memory."""

    def __init__(self) -> None:
        self.counters: dict[str, dict[str, float]] = {m: dict.fromkeys(FIELDS, 0) for m in MODES}
        self.open: dict[str, None] = {}

    def start(self, tour_id: str, mode: str) -> None:
        """Counts a tour as started the first time its id is seen."""
        if not tour_id or tour_id in self.open:
            return
        if len(self.open) >= MAX_OPEN_TOURS:
            self.open.clear()
        self.open[tour_id] = None
        self.counters[mode]["started"] += 1

    def step(self, mode: str, model_ms: float, screen_ms: float, input_tokens: Any, output_tokens: Any, cost: Any, failed: bool, invented: bool) -> None:
        c = self.counters[mode]
        c["steps"] += 1
        c["modelMs"] += model_ms
        c["screenMs"] += min(max(screen_ms, 0), 60_000)
        c["inputTokens"] += input_tokens or 0
        c["outputTokens"] += output_tokens or 0
        c["cost"] += cost or 0
        if failed:
            c["failures"] += 1
        elif invented:
            c["invalidTargets"] += 1

    def failure(self, mode: str) -> None:
        """A step call that failed before the model answered."""
        self.counters[mode]["failures"] += 1

    def finish(self, tour_id: str, mode: str, goal_reached: bool) -> None:
        c = self.counters[mode]
        c["finished"] += 1
        if goal_reached:
            c["goalReached"] += 1
        self.open.pop(tour_id, None)

    def snapshot(self) -> list[dict[str, Any]]:
        out = []
        for mode in MODES:
            c = self.counters[mode]
            out.append(
                {
                    "mode": mode,
                    "started": c["started"],
                    "finished": c["finished"],
                    "goalReached": c["goalReached"],
                    "completionRate": 0 if c["started"] == 0 else _round(c["goalReached"] / c["started"], 3),
                    "steps": c["steps"],
                    "replayed": c["replayed"],
                    "invalidTargets": c["invalidTargets"],
                    "failures": c["failures"],
                    "averageModelMs": 0 if c["steps"] == 0 else _round(c["modelMs"] / c["steps"], 0),
                    "averageScreenMs": 0 if c["steps"] == 0 else _round(c["screenMs"] / c["steps"], 1),
                    "inputTokens": c["inputTokens"],
                    "outputTokens": c["outputTokens"],
                    "cost": _round(c["cost"], 6),
                }
            )
        return out
