"""The ASGI app with the mock model: limits, stats, mounting."""

import asyncio
import json

import httpx
import pytest

from klavoz_server import Keys, KlavozApp, KlavozOptions, Limits, Providers, create_app
from klavoz_server.limits import RateLimiter, client_of, forwarded_ip, is_loopback

KNOWLEDGE = {
    "app": {"name": "Acme CRM", "description": "A small CRM."},
    "goals": [{"id": "c", "match": ["contact"], "hint": "Contacts in the sidebar, then New contact.", "doneWhen": "the state says contact-saved"}],
}

TOUR = {
    "tourId": "t1",
    "goal": "How do I create a contact?",
    "mode": "tagged",
    "steps": [],
    "screen": {"route": "/dashboard", "title": "Dashboard", "state": "", "unmet": [], "elements": [{"id": "e1", "role": "link", "label": "Deals"}, {"id": "e2", "role": "link", "label": "Contacts", "tour": "nav-contacts"}]},
}


async def call(app, method, path, body=None, headers=None, client=("203.0.113.5", 1234)):
    transport = httpx.ASGITransport(app=app, client=client)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        return await c.request(method, path, content=None if body is None else json.dumps(body), headers=headers or {})


def run(coro):
    return asyncio.run(coro)


def test_a_tour_with_the_mock_model_and_its_stats():
    app = create_app(knowledge=KNOWLEDGE, providers=Providers(mock=True))
    step = run(call(app, "POST", "/v1/tour/next", {**TOUR, "screenMs": 40})).json()
    assert step["target"] == "e2" and step["waitFor"] == "route" and step["metrics"]["model"] == "mock/mock"
    run(call(app, "POST", "/v1/tour/next", {**TOUR, "screen": {**TOUR["screen"], "state": "contact-saved"}}))
    assert run(call(app, "POST", "/v1/tour/finish", {"tourId": "t1", "mode": "tagged", "outcome": "done", "goalReached": True, "steps": 2})).json() == {"ok": True}
    tagged = run(call(app, "GET", "/v1/tour/stats")).json()[0]
    assert tagged["mode"] == "tagged"
    assert (tagged["started"], tagged["finished"], tagged["goalReached"], tagged["completionRate"], tagged["steps"]) == (1, 1, 1, 1, 2)
    assert tagged["averageScreenMs"] == 20 and tagged["inputTokens"] > 0 and tagged["cost"] == 0


def test_no_provider_falls_back_to_the_mock():
    app = KlavozApp()
    assert run(call(app, "GET", "/v1/config")).json()["models"] == [{"id": "mock/mock", "label": "Mock (no model)", "provider": "mock"}]


def test_limits_per_client_and_admin_keys():
    app = create_app(providers=Providers(mock=True), keys=Keys(public=["pk"], admin=["ak"]), limits=Limits(per_minute=2, per_day=0, per_key_per_day=0))
    public = {"authorization": "Bearer pk"}
    statuses = [run(call(app, "POST", "/v1/tour/next", TOUR, public)).status_code for _ in range(3)]
    assert statuses == [200, 200, 429]
    stopped = run(call(app, "POST", "/v1/tour/next", TOUR, public))
    assert stopped.json() == {"error": "Too many requests. Wait a moment and try again."}
    assert int(stopped.headers["retry-after"]) >= 1 and stopped.headers["access-control-expose-headers"] == "Retry-After"
    # Another client, an admin key, and the config (no model call) are not stopped.
    assert run(call(app, "POST", "/v1/tour/next", TOUR, public, client=("198.51.100.7", 1))).status_code == 200
    assert run(call(app, "POST", "/v1/tour/next", TOUR, {"authorization": "Bearer ak"})).status_code == 200
    assert run(call(app, "GET", "/v1/config", headers=public)).status_code == 200


def test_trust_proxy_reads_the_forwarded_address():
    app = create_app(providers=Providers(mock=True), trust_proxy=True, limits=Limits(per_minute=1, per_day=0, per_key_per_day=0))
    first = {"x-forwarded-for": "spoofed, 198.51.100.1"}
    assert run(call(app, "POST", "/v1/tour/next", TOUR, first, client=("10.0.0.2", 1))).status_code == 200
    assert run(call(app, "POST", "/v1/tour/next", TOUR, first, client=("10.0.0.2", 1))).status_code == 429
    assert run(call(app, "POST", "/v1/tour/next", TOUR, {"x-forwarded-for": "spoofed, 198.51.100.2"}, client=("10.0.0.2", 1))).status_code == 200


def test_the_key_total_counts_every_client():
    limiter = RateLimiter(Limits(per_minute=0, per_day=0, per_key_per_day=2))
    assert limiter.take("k", "198.51.100.1") is None
    assert limiter.take("k", None) is None
    hit = limiter.take("k", "198.51.100.2")
    assert hit and hit.scope == "key" and hit.retry_after == 86400


def test_limit_windows_start_again():
    now = [0.0]
    limiter = RateLimiter(Limits(per_minute=1, per_day=0, per_key_per_day=0), now=lambda: now[0])
    assert limiter.take("", "198.51.100.1") is None
    assert limiter.take("", "198.51.100.1").scope == "minute"
    now[0] = 60_000
    assert limiter.take("", "198.51.100.1") is None


def test_addresses():
    assert client_of("2001:db8:0:0:1::5") == "2001:db8:0:0::/64"
    assert client_of("[2001:DB8::1]") == "2001:db8:0:0::/64"
    assert client_of("::ffff:203.0.113.9") == "203.0.113.9"
    assert is_loopback("127.0.0.1") and is_loopback("::1") and not is_loopback("10.0.0.1")
    assert forwarded_ip("a, b, c", 1) == "c" and forwarded_ip("a, b, c", 2) == "b" and forwarded_ip("a", 3) is None
    with pytest.raises(ValueError):
        Limits(per_minute=-1)


def test_async_user_data_reaches_the_prompt():
    seen = []

    class Capture:
        name = "cap"

        async def complete(self, r):
            seen.append(r.prompt)
            from klavoz_server import Completion

            return Completion('{"target":"e2","text":"Go","waitFor":"click","done":false}', 1, 1, "m")

        async def stream(self, r):
            yield {"type": "usage", "inputTokens": 1, "outputTokens": 1}

    async def user_data(request):
        assert request.headers["authorization"] == "Bearer pk"
        return {"connections": ["server-side"]}

    app = create_app(providers=Providers(custom={"cap": Capture()}), models=[{"id": "cap/m"}], keys=Keys(public=["pk"]), user_data=user_data)
    assert run(call(app, "POST", "/v1/tour/next", TOUR, {"authorization": "Bearer pk"})).status_code == 200
    assert "<your-data>\nconnections: server-side\n</your-data>" in seen[0]


def test_chat_streams_events():
    app = create_app(providers=Providers(mock=True))
    response = run(call(app, "POST", "/v1/chat", {"messages": [{"role": "user", "content": "How do I add a contact?"}]}))
    assert response.headers["content-type"] == "text/event-stream; charset=utf-8"
    events = [json.loads(b[6:]) for b in response.text.split("\n\n") if b.startswith("data: ")]
    assert [e["type"] for e in events] == ["delta"] * 7 + ["tool", "done"]
    assert events[-2]["input"] == {"goal": "How do I add a contact?"}


def test_mounted_under_fastapi():
    fastapi = pytest.importorskip("fastapi")
    api = fastapi.FastAPI()
    api.mount("/klavoz", create_app(providers=Providers(mock=True), knowledge=KNOWLEDGE))

    @api.get("/hello")
    def hello():
        return {"hi": True}

    assert run(call(api, "GET", "/klavoz/health")).json() == {"ok": True}
    assert run(call(api, "GET", "/klavoz/v1/config")).json()["app"] == {"name": "Acme CRM"}
    assert run(call(api, "POST", "/klavoz/v1/tour/next", TOUR)).json()["target"] == "e2"
    assert run(call(api, "GET", "/hello")).json() == {"hi": True}


def test_options_object():
    app = KlavozApp(KlavozOptions(providers=Providers(mock=True), base_path="api/klavoz"))
    assert run(call(app, "GET", "/api/klavoz/health")).json() == {"ok": True}
    assert run(call(app, "GET", "/health")).status_code == 404


def test_the_fastapi_example():
    pytest.importorskip("fastapi")
    import importlib.util
    from pathlib import Path

    path = Path(__file__).resolve().parents[1] / "examples" / "fastapi_app.py"
    spec = importlib.util.spec_from_file_location("fastapi_app", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert run(call(module.app, "GET", "/klavoz/health")).json() == {"ok": True}
    assert run(call(module.app, "GET", "/klavoz/v1/config")).status_code == 401
    config = run(call(module.app, "GET", "/klavoz/v1/config", headers={"authorization": "Bearer pk_dev"})).json()
    assert config["app"] == {"name": "Acme CRM"}
    assert run(call(module.app, "GET", "/api/hello")).status_code == 200
