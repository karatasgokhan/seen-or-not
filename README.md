# Seen or not

**[Try it in your browser](https://karatasgokhan.github.io/seen-or-not/)**, with no setup. The live page uses prepared answers and sends nothing you type.

AI support chats can count a silent user as a resolved conversation. That silence can come from someone who read the answer, or from someone who closed the tab before the first word arrived. This demo tells the two apart in the browser and shows what the difference does to the resolution rate.

The measurement in the browser is written in **TypeScript**. The optional streaming server is written in **Python** (FastAPI).

It accompanies the article [Why a slower AI chat can look better in your metrics](https://gokhankaratas.com/en/blog/ai-chat-latency), also available [in Turkish](https://gokhankaratas.com/tr/blog/ai-chat-latency). The idea is a proposal to try, not a measured result.

![The chat next to its measurements: a usual rate of 100% and a seen only rate of 50% after two test conversations, one of them left before the answer](docs/screenshot.png)

## Run it yourself

You need Node.js 22.12 or newer.

```sh
npm install
npm run dev
```

Ask a question and close the tab before the first words arrive. Open the page again and the panel shows "Left before seeing it". Then try closing it while the answer is being written, or stay and read the answer. If you only switch to another tab, the exchange continues when you come back. The slider sets the wait, from 0 to 20 seconds.

By default the answers are prepared texts that stream inside the browser. No model is called and nothing is sent anywhere.

## How a conversation is counted

Each question is treated as its own conversation. What the user says comes first. Only silent conversations are classified by timing.

| Outcome | When | Usual rate | Seen only |
| --- | --- | --- | --- |
| Confirmed | The user pressed "This helped" | resolved | resolved |
| Saw it and went quiet | The whole answer was on screen, and long enough to read | resolved | resolved |
| Left midway | Some of it was on screen, but not the end or not for long enough | resolved | not counted as resolved |
| Left before seeing it | No words were ever on screen | resolved | not counted as resolved |
| Said it did not help | The user pressed "Did not help" | not resolved | not resolved |
| Asked for a person | The user pressed "Talk to a person" | not resolved | not resolved |

Both rates are divided by all conversations. "Left midway" has its own line because some of those users may have found what they needed in the first sentence.

Three decisions behind this:

- **Long enough to read** means the number of words at 300 words per minute. [Brysbaert's review of reading rates](https://reader.ku.edu/sites/reader/files/2024-01/How%20many%20words%20do%20we%20read%20per%20minute%20(1).pdf) puts most adults between 175 and 300 for English non-fiction. The fast end is used so that quick readers are not marked as gone.
- **Coming back** is allowed. A user who waits in another tab, returns and reads the answer has seen it. The record saved when they left is overwritten.
- **Closing the page** is caught with `visibilitychange`. MDN describes the change to `hidden` as [the last event a page can reliably observe](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event). The record is saved at that moment and, with the server running, sent with `sendBeacon`.

## The simulated chart

The chart at the bottom is not data. It runs 2,000 invented visitors through the same counting rule at every delay. The assumptions are listed on the page and live in `src/simulate.ts`. Changing them changes the size of the gap.

## Optional Python server

The server streams the answers over HTTP and collects the timing records in memory. You need Python 3.11 or newer.

```sh
cd server
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app
```

In a second terminal, from the project folder:

```sh
npm run dev:server
```

The collected records are at <http://127.0.0.1:8000/api/metrics>.

To have a local [Ollama](https://docs.ollama.com/api/chat) model write the answers, start the server with the name of a model you have already pulled:

```sh
OLLAMA_MODEL=your-model uvicorn app:app
```

The delay is added before the model is called, so the total wait is the delay plus the time the model needs. A question that is abandoned during the delay never reaches the model. If the browser disconnects later, the server closes its connection to the model as well.

Switching to another tab does not disconnect, because the user may come back. Closing the tab or asking a new question does.

## Privacy

The records hold an id, times and an outcome. There is no field for text, and the server refuses records with unknown fields. Questions go to the server only when you run it, and it does not store or log them.

## Limits

- Seeing an answer does not prove it was read, or that it solved the problem.
- The browser knows whether the page is visible, not whether anyone is looking at it. Someone who walks away from an open page is counted as having seen the answer.
- A window that is partly covered by another app still counts as visible.
- An answer counts as on screen while at least half of it is in view. Very long answers would need a different rule.
- 300 words per minute is based on English. Other languages need their own figure.
- If the browser crashes or loses power, the last record can be missing.
- Technical failures are left out of both rates. If the user had already left when the answer failed, the browser takes the saved record back from the server.
- The automated tests use a stand-in for Ollama. A real model has been tried only by hand, with `gemma4:e4b`.

## Project layout

```
answers.json       prepared questions and answers, used by both sides
src/classify.ts    the counting rule
src/exchange.ts    follows one question and answer over time
src/main.ts        connects the page to the two files above
src/records.ts     saves records and sends them to the server
src/simulate.ts    invented visitors for the chart
server/app.py      optional FastAPI server
```

## Tests

```sh
npm test
npm run typecheck

cd server
pip install -r requirements-dev.txt
python -m pytest
```

## License

MIT
