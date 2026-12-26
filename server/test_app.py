import json
import time

import app as server
import httpx
import pytest
from fastapi.testclient import TestClient

RECORD = {
    "id": "a",
    "delayMs": 5000,
    "firstTextMs": None,
    "onScreenMs": 0,
    "neededMs": 0,
    "outcome": "left_before",
}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(server, "WORDS_PER_SECOND", 10_000)
    monkeypatch.setattr(server, "OLLAMA_MODEL", None)
    server.records.clear()
    return TestClient(server.app)


@pytest.fixture
def fake_ollama(monkeypatch):
    """Replace the network with a function that plays the part of Ollama."""

    def install(handler):
        real_client = httpx.AsyncClient
        monkeypatch.setattr(server, "OLLAMA_MODEL", "test-model")
        monkeypatch.setattr(
            server.httpx,
            "AsyncClient",
            lambda **options: real_client(transport=httpx.MockTransport(handler), **options),
        )

    return install


def lines(*events):
    return "\n".join(json.dumps(event) for event in events)


def test_streams_a_prepared_answer(client):
    entry = server.PREPARED["answers"][0]
    response = client.post("/api/chat", json={"question": entry["question"]})
    assert response.text == entry["answer"]
    assert response.headers["content-type"].startswith("text/plain")


def test_unknown_question_gets_the_fallback(client):
    response = client.post("/api/chat", json={"question": "anything else"})
    assert response.text == server.PREPARED["fallback"]


def test_waits_before_the_first_words(client):
    start = time.perf_counter()
    client.post("/api/chat", json={"question": "hi", "delay_ms": 300})
    assert time.perf_counter() - start >= 0.3


@pytest.mark.parametrize(
    "body", [{"question": ""}, {"question": "hi", "delay_ms": 20_001}, {"delay_ms": 1}]
)
def test_refuses_bad_requests(client, body):
    assert client.post("/api/chat", json=body).status_code == 422


def test_passes_on_only_the_text_from_ollama(client, fake_ollama):
    seen = {}

    def handler(request):
        seen.update(json.loads(request.content), path=request.url.path)
        return httpx.Response(
            200,
            text=lines(
                {"message": {"content": "", "thinking": "hmm"}, "done": False},
                {"message": {"content": "Hello "}, "done": False},
                {"message": {"content": "there"}, "done": False},
                {"message": {"content": ""}, "done": True},
            ),
        )

    fake_ollama(handler)
    response = client.post("/api/chat", json={"question": "hi"})
    assert response.text == "Hello there"
    assert seen["path"] == "/api/chat"
    assert seen["model"] == "test-model"
    assert seen["messages"][-1] == {"role": "user", "content": "hi"}


def refuse_connection(request):
    raise httpx.ConnectError("Ollama is not running")


@pytest.mark.parametrize(
    "handler",
    [
        refuse_connection,
        lambda request: httpx.Response(404, text='{"error": "model not found"}'),
        lambda request: httpx.Response(200, text=lines({"error": "out of memory"})),
        lambda request: httpx.Response(200, text=""),
    ],
    ids=["not running", "unknown model", "error in stream", "empty stream"],
)
def test_model_failure_becomes_502(client, fake_ollama, handler):
    fake_ollama(handler)
    assert client.post("/api/chat", json={"question": "hi"}).status_code == 502


def test_a_later_report_replaces_the_earlier_one(client):
    client.post("/api/metrics", json=RECORD)
    client.post("/api/metrics", json=RECORD | {"outcome": "saw", "onScreenMs": 9000})
    stored = client.get("/api/metrics").json()
    assert [(r["id"], r["outcome"]) for r in stored] == [("a", "saw")]


def test_refuses_a_record_with_text_in_it(client):
    response = client.post("/api/metrics", json=RECORD | {"question": "Where is my order?"})
    assert response.status_code == 422
    assert client.get("/api/metrics").json() == []


def test_memory_is_bounded(client, monkeypatch):
    monkeypatch.setattr(server, "MAX_RECORDS", 2)
    for name in "abc":
        client.post("/api/metrics", json=RECORD | {"id": name})
    assert [r["id"] for r in client.get("/api/metrics").json()] == ["b", "c"]
