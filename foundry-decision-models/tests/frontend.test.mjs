import assert from "node:assert/strict";
import test from "node:test";
import { compareLatency, modelLatency, routingAction } from "../static/policy.js";
import { estimateBatchCost } from "../static/pricing-v1.js";
import { compareTotals, readResults, scoreBatch } from "../static/race-v4.js";

test("the selected queue probability controls auto-routing including threshold equality", () => {
  const result = { choice: "account", probabilities: { billing: 0.25, account: 0.75 } };
  assert.equal(routingAction(result, 0.75), "Auto-route");
  assert.equal(routingAction(result, 0.76), "Human review");
});

test("the policy does not substitute Luna's separate confidence field", () => {
  const result = {
    choice: "billing",
    probabilities: { billing: 0.65, technical: 0.35 },
    confidence: 0.9,
  };
  assert.equal(routingAction(result, 0.75), "Human review");
});

test("latency comparison identifies either faster model and handles ties", () => {
  const decision = { latency_ms: 50.1 };
  const luna = { latency_ms: 80.4 };
  assert.deepEqual(compareLatency({ decision, luna }), { faster: "decision", difference: 30.3 });
  assert.deepEqual(compareLatency({ decision: luna, luna: decision }), { faster: "luna", difference: 30.3 });
  assert.deepEqual(compareLatency({ decision, luna: decision }), { faster: null, difference: 0 });
});

test("preview or failed results do not produce a speed comparison", () => {
  assert.equal(modelLatency({ latency_ms: 0 }), 0);
  assert.equal(compareLatency({ decision: { latency_ms: null }, luna: { latency_ms: 0 } }), null);
  assert.equal(compareLatency({ decision: { latency_ms: 1 }, luna: { error: "Timed out" } }), null);
});

test("the batch scores labeled examples only and compares timings on paired successes", () => {
  const examples = { good: { expected: "billing" }, missed: { expected: "general" }, ambiguous: { expected: null } };
  const results = {
    good: { decision: { choice: "billing", latency_ms: 20 }, luna: { choice: "billing", latency_ms: 50 } },
    missed: { decision: { choice: "technical", latency_ms: 500 }, luna: { error: "Rate limited" } },
    ambiguous: { decision: { choice: "account", latency_ms: 40 }, luna: { choice: "account", latency_ms: 30 } },
  };
  assert.deepEqual(scoreBatch(examples, results, "decision"), {
    correct: 1, labeled: 2, wins: 1, paired: 2, median: 30, total: null,
  });
  assert.deepEqual(scoreBatch(examples, results, "luna"), {
    correct: 1, labeled: 2, wins: 1, paired: 2, median: 40, total: null,
  });
  assert.deepEqual(scoreBatch(examples, {}, "luna"), {
    correct: 0, labeled: 2, wins: 0, paired: 0, median: null, total: null,
  });
});

test("full-batch totals use each lane's last elapsed time and exclude incomplete runs", () => {
  const examples = { a: { expected: "billing" }, b: { expected: "technical" } };
  const results = {
    a: { decision: { latency_ms: 20, batch_elapsed_ms: 30 }, luna: { error: "Timed out" } },
    b: { decision: { latency_ms: 30, batch_elapsed_ms: 70 }, luna: { latency_ms: 40, batch_elapsed_ms: 100 } },
  };
  assert.equal(scoreBatch(examples, results, "decision").total, 70);
  assert.equal(scoreBatch(examples, results, "luna").total, null);
  assert.equal(scoreBatch(examples, { a: results.a }, "decision").total, null);
  assert.deepEqual(compareTotals(70, 100), { faster: "decision", difference: 30, savedFraction: .3 });
  assert.deepEqual(compareTotals(100, 70), { faster: "luna", difference: 30, savedFraction: .3 });
  assert.deepEqual(compareTotals(100, 100), { faster: null, difference: 0, savedFraction: 0 });
  assert.equal(compareTotals(70, null), null);
});

test("batch costs sum reported usage, including Luna cache reads, writes and output", () => {
  const examples = { first: {}, second: {} };
  const results = {
    first: {
      decision: { usage: { input_tokens: 120, output_tokens: 5 } },
      luna: { usage: {
        input_tokens: 2000, output_tokens: 2,
        input_tokens_details: { cached_tokens: 400, cache_write_tokens: 600 },
      } },
    },
    second: {
      decision: { usage: { input_tokens: 150 } },
      luna: { usage: { input_tokens: 150, output_tokens: 1 } },
    },
  };
  assert.deepEqual(estimateBatchCost(examples, results, "decision"), {
    input: 270, output: null, cached: 0, written: 0, nanoUsd: 11340,
  });
  assert.deepEqual(estimateBatchCost(examples, results, "luna"), {
    input: 2150, output: 3, cached: 400, written: 600, nanoUsd: 195500,
  });
});

test("batch cost distinguishes reported zero from missing, failed, or invalid usage", () => {
  const examples = { first: {} };
  const estimate = (result) => estimateBatchCost(examples, { first: { luna: result } }, "luna");
  assert.equal(estimate({ usage: { input_tokens: 0, output_tokens: 0 } }).nanoUsd, 0);
  assert.equal(estimate(undefined), null);
  assert.equal(estimate({ error: "Timed out", usage: { input_tokens: 0, output_tokens: 0 } }), null);
  for (const usage of [
    { input_tokens: 200 },
    { input_tokens: 200, output_tokens: "0" },
    { input_tokens: 1024, output_tokens: 0 },
    { input_tokens: 200, output_tokens: 0, input_tokens_details: null },
    { input_tokens: 200, output_tokens: 0, input_tokens_details: { cached_tokens: null, cache_write_tokens: 0 } },
    { input_tokens: 200, output_tokens: 0, input_tokens_details: { cached_tokens: 110, cache_write_tokens: 91 } },
  ]) {
    assert.equal(estimate({ usage }), null);
  }
});

test("the stream presents a complete record without waiting for later byte chunks", async () => {
  const encoder = new TextEncoder();
  let wire;
  const response = new ReadableStream({ start(controller) { wire = controller; } });
  const results = readResults(response);
  const line = JSON.stringify({ model: "decision", choice: "Réponse" }) + "\n";
  const bytes = encoder.encode(line);
  const boundary = encoder.encode(line.split("é")[0] + "é").length - 1;
  wire.enqueue(bytes.slice(0, boundary));
  wire.enqueue(bytes.slice(boundary));
  assert.deepEqual(await results.next(), { value: { model: "decision", choice: "Réponse" }, done: false });
  wire.enqueue(encoder.encode('{"model":"luna"'));
  wire.close();
  await assert.rejects(results.next(), /ended mid-record/);
});
