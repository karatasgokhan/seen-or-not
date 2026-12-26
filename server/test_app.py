import asyncio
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


def ask_and_leave(leave_after, delay_ms=0):
    """Call the app the way uvicorn does, and disconnect after a while."""
    body = json.dumps({"question": "hi", "delay_ms": delay_ms}).encode()
    messages = [{"type": "http.request", "body": body, "more_body": False}]
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/api/chat",
        "raw_path": b"/api/chat",
        "query_string": b"",
        "headers": [(b"content-type", b"application/json")],
        "client": ("127.0.0.1", 1),
        "server": ("127.0.0.1", 8000),
    }
    sent = []

    async def run():
        async def receive():
            if messages:
                return messages.pop()
            await asyncio.sleep(max(0, leave_at - time.perf_counter()))
            return {"type": "http.disconnect"}

        async def send(message):
            sent.append(message)

        leave_at = time.perf_counter() + leave_after
        await server.app(scope, receive, send)
        await asyncio.sleep(0.3)  # Time for a model call that should not happen.

    asyncio.run(run())
    return sent


def slow_model(log, first_word_after=0.0):
    """Notes in `log` how far the model got."""

    async def words():
        try:
            await asyncio.sleep(first_word_after)
            log.append("first word")
            for _ in range(20):
                yield lines({"message": {"content": "word "}, "done": False}).encode() + b"\n"
                await asyncio.sleep(0.05)
            log.append("finished")
        finally:
            log.append("closed")

    def handler(request):
        log.append("started")
        return httpx.Response(200, content=words())

    return handler


def test_leaving_during_the_delay_never_starts_the_model(client, fake_ollama):
    log = []
    fake_ollama(slow_model(log))
    ask_and_leave(leave_after=0.05, delay_ms=200)
    assert log == []


def test_leaving_before_the_first_word_stops_the_model(client, fake_ollama):
    log = []
    fake_ollama(slow_model(log, first_word_after=0.5))
    ask_and_leave(leave_after=0.1)
    assert log == ["started", "closed"]  # Closed without reaching its first word.


def test_leaving_midway_stops_the_model(client, fake_ollama):
    log = []
    fake_ollama(slow_model(log))
    sent = ask_and_leave(leave_after=0.2)
    assert sent[0]["status"] == 200
    assert log == ["started", "first word", "closed"]


def test_a_withdrawn_record_is_gone(client):
    client.post("/api/metrics", json=RECORD)
    client.post("/api/metrics", json=RECORD | {"id": "b"})
    assert client.delete("/api/metrics/a").status_code == 204
    assert client.delete("/api/metrics/unknown").status_code == 204
    assert [r["id"] for r in client.get("/api/metrics").json()] == ["b"]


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
