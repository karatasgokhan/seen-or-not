"""Optional server for the demo: streams answers and collects timings.

Without OLLAMA_MODEL it streams the prepared answers. With it, a local Ollama
model writes them. Questions and answers are never stored or logged here.
"""

import asyncio
import json
import os
from collections.abc import AsyncIterator
from contextlib import aclosing
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL")
SYSTEM_PROMPT = (
    "You are the support assistant of a small online shop. Answer in under 60 words. "
    "If you do not know something about the order, say so and offer a person."
)
PREPARED = json.loads((Path(__file__).parent.parent / "answers.json").read_text("utf-8"))
WORDS_PER_SECOND = 7
MAX_RECORDS = 10_000

app = FastAPI(title="Seen or not")

# Kept in memory only, so a restart empties it. The key is the exchange id.
records: dict[str, "Record"] = {}


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    delay_ms: int = Field(default=0, ge=0, le=20_000)


class Record(BaseModel):
    """The timing record sent by src/records.ts."""

    # Unknown fields are refused, so message text cannot slip in by accident.
    model_config = ConfigDict(extra="forbid")

    id: str = Field(max_length=64)
    delayMs: int = Field(ge=0)
    firstTextMs: float | None = Field(ge=0)
    onScreenMs: float = Field(ge=0)
    neededMs: float = Field(ge=0)
    outcome: Literal[
        "confirmed", "saw", "left_midway", "left_before", "not_helpful", "handover"
    ]


async def prepared_answer(question: str) -> AsyncIterator[str]:
    match = next((a for a in PREPARED["answers"] if a["question"] == question), None)
    words = (match["answer"] if match else PREPARED["fallback"]).split(" ")
    for index, word in enumerate(words):
        yield word if index == 0 else f" {word}"
        await asyncio.sleep(1 / WORDS_PER_SECOND)


async def ollama_answer(question: str) -> AsyncIterator[str]:
    """Ollama streams one JSON object per line. We pass on only the text."""
    payload = {
        "model": OLLAMA_MODEL,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": question},
        ],
    }
    timeout = httpx.Timeout(10, read=120)  # Loading a model can take a while.
    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=payload) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                event = json.loads(line)
                if "error" in event:
                    raise httpx.HTTPError(event["error"])
                if text := event["message"]["content"]:
                    yield text


async def client_left(request: Request) -> None:
    """Returns once the browser has closed the connection."""
    while (await request.receive())["type"] != "http.disconnect":
        pass


@app.post("/api/chat")
async def chat(chat_request: ChatRequest, request: Request) -> Response:
    answer = ollama_answer if OLLAMA_MODEL else prepared_answer
    chunks = answer(chat_request.question)

    async def wait_for_first_words() -> str | None:
        await asyncio.sleep(chat_request.delay_ms / 1000)
        return await anext(chunks, None)

    # Nothing has been sent yet, so the framework does not notice when the
    # browser leaves. Wait for both, and stop the other one when either is done.
    # Cancelling the wait also closes the connection to a model that has started.
    waiting = asyncio.create_task(wait_for_first_words())
    leaving = asyncio.create_task(client_left(request))
    try:
        await asyncio.wait({waiting, leaving}, return_when=asyncio.FIRST_COMPLETED)
        if not waiting.done():
            return Response(status_code=499)  # Nobody is left to read this.
        first = waiting.result()
    except httpx.HTTPError as error:
        # Still possible as a proper status, because no words were sent yet.
        raise HTTPException(502, "The model did not answer.") from error
    finally:
        waiting.cancel()
        leaving.cancel()
    if first is None:
        raise HTTPException(502, "The model did not answer.")

    async def body() -> AsyncIterator[str]:
        # aclosing stops the model right away if the browser leaves midway.
        async with aclosing(chunks):
            yield first
            async for chunk in chunks:
                yield chunk

    return StreamingResponse(body(), media_type="text/plain; charset=utf-8")


@app.post("/api/metrics", status_code=204)
async def add_record(record: Record) -> None:
    """The browser reports each time the page is hidden. The latest report wins."""
    if record.id not in records and len(records) >= MAX_RECORDS:
        records.pop(next(iter(records)))  # Drop the oldest.
    records[record.id] = record


@app.delete("/api/metrics/{record_id}", status_code=204)
async def withdraw_record(record_id: str) -> None:
    """The browser takes a record back when the answer turned out to have failed."""
    records.pop(record_id, None)


@app.get("/api/metrics")
async def list_records() -> list[Record]:
    return list(records.values())
