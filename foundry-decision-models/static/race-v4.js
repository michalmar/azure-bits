import { compareLatency, modelLatency } from "./policy.js";

export async function* readResults(body) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      finished = done;
      if (done) break;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) if (line.trim()) yield JSON.parse(line);
    }
    if (buffer.trim()) throw new Error("The result stream ended mid-record.");
  } finally {
    if (!finished) await reader.cancel();
    reader.releaseLock();
  }
}

export function scoreBatch(examples, results, model) {
  const timings = [];
  let correct = 0;
  let labeled = 0;
  let wins = 0;
  let paired = 0;
  let timed = 0;
  let laneElapsed = null;
  const entries = Object.entries(examples);
  for (const [id, example] of entries) {
    const pair = results[id];
    const result = pair?.[model];
    if (modelLatency(result) !== null) timed++;
    laneElapsed = result?.batch_elapsed_ms;
    if (example.expected) {
      labeled++;
      if (result?.choice === example.expected) correct++;
    }
    const speed = compareLatency(pair);
    if (!speed) continue;
    paired++;
    if (speed.faster === model) wins++;
    timings.push(modelLatency(pair[model]));
  }
  timings.sort((a, b) => a - b);
  const middle = Math.floor(timings.length / 2);
  const median = !timings.length ? null : timings.length % 2
    ? timings[middle] : (timings[middle - 1] + timings[middle]) / 2;
  const total = timed === entries.length && Number.isFinite(laneElapsed) && laneElapsed >= 0
    ? laneElapsed : null;
  return { correct, labeled, wins, paired, median, total };
}

export function compareTotals(decision, luna) {
  if (decision === null || luna === null) return null;
  const slower = Math.max(decision, luna);
  const difference = Math.abs(decision - luna);
  return {
    faster: decision === luna ? null : decision < luna ? "decision" : "luna",
    difference,
    savedFraction: slower ? difference / slower : 0,
  };
}
