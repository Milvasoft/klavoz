"""The ported prompt functions give exactly what @klavoz/protocol gives (adapters/shared/golden/protocol.json)."""

import math

import pytest
from conftest import golden

from klavoz_server.protocol import chat_instructions, parse_step, tour_input, tour_instructions

CASES = golden("protocol")


@pytest.mark.parametrize("case", CASES["tour"], ids=lambda c: c["name"])
def test_tour_prompt(case):
    max_places = None if case["maxPlaces"] is None else math.inf if case["maxPlaces"] < 0 else case["maxPlaces"]
    assert tour_instructions(case["knowledge"], case["request"]["goal"], max_places) == case["system"]
    assert tour_input(case["request"], case["knowledge"]) == case["prompt"]


@pytest.mark.parametrize("case", CASES["chat"], ids=lambda c: c["name"])
def test_chat_prompt(case):
    assert chat_instructions(case["knowledge"], case["allowTours"], case["question"]) == case["system"]


@pytest.mark.parametrize("case", CASES["parse"], ids=lambda c: repr(c["answer"])[:40])
def test_parse_step(case):
    assert parse_step(case["answer"], case["ids"]) == case["result"]
