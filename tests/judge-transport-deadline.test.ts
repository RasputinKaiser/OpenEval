import test from "node:test";
import assert from "node:assert/strict";
import { extractJudgeJson, runOpenRouterJudge } from "../lib/grader/judge";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function within<T>(promise: Promise<T>, timeoutMs = 750): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`operation did not settle within ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withMockFetch<T>(fetchMock: typeof fetch, run: () => Promise<T>): Promise<T> {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.OPENROUTER_API_KEY;
  globalThis.fetch = fetchMock;
  process.env.OPENROUTER_API_KEY = "sk-test-only";
  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousKey;
  }
}

function response(status: number, json: () => Promise<unknown>): Response {
  return { status, ok: status >= 200 && status < 300, json } as Response;
}

test("OpenRouter deadline interrupts a hanging fetch before response headers", async () => {
  let calls = 0;
  const fetchMock = (async () => {
    calls++;
    return new Promise<Response>(() => {});
  }) as typeof fetch;
  await withMockFetch(fetchMock, async () => {
    const result = await within(runOpenRouterJudge("prompt", "model", 60));
    assert.equal(result.ok, false);
    assert.equal(result.error, "judge timed out after 60ms");
    assert.equal(calls, 1);
  });
});

test("OpenRouter deadline remains active while reading a hanging JSON body", async () => {
  let calls = 0;
  const fetchMock = (async () => {
    calls++;
    return response(200, () => new Promise<unknown>(() => {}));
  }) as typeof fetch;
  await withMockFetch(fetchMock, async () => {
    const result = await within(runOpenRouterJudge("prompt", "model", 60));
    assert.equal(result.ok, false);
    assert.equal(result.error, "judge timed out after 60ms");
    assert.equal(calls, 1);
  });
});

test("external cancellation interrupts response body consumption", async () => {
  const controller = new AbortController();
  const fetchMock = (async () => response(200, () => new Promise<unknown>(() => {}))) as typeof fetch;
  await withMockFetch(fetchMock, async () => {
    const pending = runOpenRouterJudge("prompt", "model", 2_000, controller.signal);
    setTimeout(() => controller.abort(), 20);
    const result = await within(pending);
    assert.equal(result.ok, false);
    assert.equal(result.error, "judge cancelled");
  });
});

test("external cancellation interrupts the 429 retry backoff", async () => {
  const controller = new AbortController();
  let calls = 0;
  const fetchMock = (async () => {
    calls++;
    return response(429, async () => ({}));
  }) as typeof fetch;
  await withMockFetch(fetchMock, async () => {
    const pending = runOpenRouterJudge("prompt", "model", 2_000, controller.signal);
    setTimeout(() => controller.abort(), 20);
    const result = await within(pending);
    assert.equal(result.ok, false);
    assert.equal(result.error, "judge cancelled");
    assert.equal(calls, 1);
  });
});

test("one total deadline covers header wait and subsequent 429 backoff", async () => {
  let calls = 0;
  const fetchMock = (async () => {
    calls++;
    await delay(55);
    return response(429, async () => ({}));
  }) as typeof fetch;
  await withMockFetch(fetchMock, async () => {
    const result = await within(runOpenRouterJudge("prompt", "model", 110));
    assert.equal(result.ok, false);
    assert.equal(result.error, "judge timed out after 110ms");
    assert.equal(calls, 1, "the expired budget must prevent another retry");
  });
});

test("OpenRouter keeps structured HTTP error response details", async () => {
  const fetchMock = (async () => response(400, async () => ({ error: { message: "bad request" } }))) as typeof fetch;
  await withMockFetch(fetchMock, async () => {
    const result = await runOpenRouterJudge("prompt", "model", 500);
    assert.equal(result.ok, false);
    assert.equal(result.error, JSON.stringify({ error: { message: "bad request" } }));
  });
});

test("extractJudgeJson finds one verdict despite unrelated prose braces and trailing text", () => {
  const reply = 'Reasoning {not json} then ```json\n{"score":0.75,"details":{"quoted":"}"} }\n``` followed by {more prose}';
  assert.deepEqual(extractJudgeJson(reply), { score: 0.75, details: { quoted: "}" } });
});

test("extractJudgeJson preserves nested JSON and rejects separate valid objects as ambiguous", () => {
  assert.deepEqual(extractJudgeJson('Final: {"passed":true,"metadata":{"score":0.8}}'), {
    passed: true,
    metadata: { score: 0.8 },
  });
  assert.equal(extractJudgeJson('First {"score":0.2}; final {"score":0.9}'), null);
});
