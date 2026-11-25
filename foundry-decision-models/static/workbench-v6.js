import { compareLatency, modelLatency, routingAction } from "./policy.js";
import { compareTotals, readResults, scoreBatch } from "./race-v4.js";
import { estimateBatchCost, pricingDate, rates } from "./pricing-v1.js";

const byId = (id) => document.getElementById(id);
const form = byId("compare-form");
const scenario = byId("scenario");
const ticket = byId("ticket");
const button = byId("compare-button");
const status = byId("run-status");
const threshold = byId("threshold");
const expected = byId("expected");
const speedSummary = byId("speed-summary");
const batchButton = byId("batch-button");
const batchStatus = byId("batch-status");
const batchRows = new Map();
const models = ["decision", "luna"];
const modelNames = { decision: "Microsoft-Decision-1.1", luna: "GPT-6 Luna" };
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 });
const milliseconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const seconds = new Intl.NumberFormat(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const tokenCount = new Intl.NumberFormat();
const usd = new Intl.NumberFormat(undefined, {
  style: "currency", currency: "USD", currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 2, maximumFractionDigits: 9,
});
let config;
let comparison;
let running = false;
let batchResults = {};

const queueName = (queue) => queue[0].toUpperCase() + queue.slice(1);
const groundTruth = (queue) => queue ? queueName(queue) : "No single correct queue";
const ms = (value) => `${milliseconds.format(value)} ms`;
const elapsed = (value) => value < 1000 ? ms(value) : `${seconds.format(value / 1000)} s`;
const cost = (nanoUsd) => usd.format(nanoUsd / 1e9);

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function render(tip = "Run a comparison to see the selected queue and the probability of each option.") {
  const example = config?.examples[scenario.value];
  expected.hidden = !config;
  expected.textContent = example ? `Ground truth: ${groundTruth(example.expected)}`
    : "Custom ticket: no ground truth.";
  const speed = compareLatency(comparison?.models);
  speedSummary.hidden = !speed;
  speedSummary.textContent = !speed ? "" : speed.faster
    ? `${modelNames[speed.faster]} was ${ms(speed.difference)} faster on this run.`
    : "Both models took the same time at the displayed precision.";
  for (const model of models) {
    const lane = byId(`${model}-result`);
    const result = comparison?.models?.[model];
    if (!result || result.error) {
      lane.replaceChildren(node("p", result?.error ?? tip, result?.error ? "lane-error" : "lane-empty"));
      continue;
    }

    const route = node("p", queueName(result.choice), "chosen-queue");
    const action = routingAction(result, Number(threshold.value) / 100);
    const outcome = node("p", action, "outcome");
    outcome.dataset.action = action === "Auto-route" ? "route" : "review";
    const scores = node("dl", undefined, "scores");
    for (const key of Object.keys(config.routes)) {
      const probability = result.probabilities[key];
      const row = node("div", undefined, "scores-row");
      row.dataset.selected = String(key === result.choice);
      const value = node("dd", percent.format(probability));
      const meter = node("meter");
      meter.min = 0;
      meter.max = 1;
      meter.value = probability;
      meter.setAttribute("aria-hidden", "true");
      value.append(meter);
      row.append(node("dt", queueName(key)), value);
      scores.append(row);
    }
    lane.replaceChildren();
    if (comparison.mode === "live") {
      const latency = modelLatency(result);
      lane.append(node("p", latency === null ? "Foundry time: Not reported"
        : `Foundry time: ${ms(latency)}`, "model-latency"));
    }
    lane.append(route);
    if (example?.expected) lane.append(correctness(result.choice, example.expected));
    lane.append(outcome, scores);
    if (comparison.mode === "live") {
      const input = result.usage?.input_tokens ?? "—";
      const output = result.usage?.output_tokens ?? "—";
      lane.append(node("p", `Tokens: ${input} in / ${output} out`, "model-api"));
    }
  }
}

function correctness(choice, truth) {
  const label = node("span", choice === truth ? "Correct" : "Incorrect", "answer-check");
  label.dataset.correct = String(choice === truth);
  return label;
}

function renderBatchCost(state, streamComplete) {
  const panel = byId("batch-cost");
  panel.hidden = config.mode !== "live" || state !== "finished";
  if (panel.hidden) return;

  const estimates = models.map((model) =>
    streamComplete ? estimateBatchCost(config.examples, batchResults, model) : null);
  const [decision, luna] = estimates;
  const chart = byId("batch-cost-chart");
  const summary = byId("batch-cost-comparison");
  chart.hidden = !decision || !luna;
  if (chart.hidden) {
    summary.textContent = streamComplete
      ? "Cost comparison unavailable. Both models must return a decision and report the required token counts for every ticket."
      : "Cost comparison unavailable because the batch did not finish.";
    return;
  }
  const max = Math.max(decision.nanoUsd, luna.nanoUsd);
  for (const [index, model] of models.entries()) {
    const { input, output, cached, written, nanoUsd } = estimates[index];
    const outputText = output === null ? "output not fully reported (free)" : `${tokenCount.format(output)} output`;
    const tokens = [`${tokenCount.format(input)} input`, outputText];
    if (cached) tokens.push(`${tokenCount.format(cached)} cached reads`);
    if (written) tokens.push(`${tokenCount.format(written)} cache writes`);
    byId(`batch-${model}-tokens`).textContent = `Tokens: ${tokens.join(" · ")}`;
    byId(`batch-${model}-cost`).textContent = cost(nanoUsd);
    byId(`batch-${model}-cost-bar`).setAttribute("width", max ? 100 * nanoUsd / max : 0);
  }
  const difference = Math.abs(decision.nanoUsd - luna.nanoUsd);
  const cheaper = decision.nanoUsd < luna.nanoUsd ? "decision" : "luna";
  summary.textContent = difference
    ? `${modelNames[cheaper]} cost ${cost(difference)} less (${percent.format(difference / max)} lower estimated cost).`
    : "Both models had the same estimated cost.";
}

function renderBatch(state = "idle", streamComplete = false) {
  const nextTicket = Object.fromEntries(models.map((model) =>
    [model, Object.keys(config.examples).find((id) => !batchResults[id]?.[model])]));
  for (const [id, example] of Object.entries(config.examples)) {
    const pair = batchResults[id];
    for (const model of models) {
      const cell = batchRows.get(id)[model];
      const result = pair?.[model];
      if (!result || result.error) {
        const tip = state === "running" ? nextTicket[model] === id ? "Running…" : "Queued"
          : state === "finished" ? "No result received" : "Not run yet";
        cell.replaceChildren(node("span", result?.error ?? tip, result?.error ? "lane-error" : "lane-empty"));
        continue;
      }
      const answer = node("div", undefined, "batch-answer");
      answer.append(node("strong", queueName(result.choice)));
      if (example.expected) answer.append(correctness(result.choice, example.expected));
      cell.replaceChildren(answer);
      const time = modelLatency(result);
      if (time !== null) {
        cell.append(node("div", ms(time), "batch-time"));
      }
    }
  }

  const summary = byId("batch-summary");
  summary.hidden = !Object.keys(batchResults).length;
  const comparison = byId("batch-total-comparison");
  const chart = byId("batch-time-chart");
  comparison.hidden = true;
  chart.hidden = true;
  renderBatchCost(state, streamComplete);
  if (summary.hidden) return;
  const scores = Object.fromEntries(models.map((model) => [model, scoreBatch(config.examples, batchResults, model)]));
  const totals = { decision: scores.decision.total, luna: scores.luna.total };
  const speed = config.mode === "live" ? compareTotals(totals.decision, totals.luna) : null;
  for (const model of models) {
    const score = scores[model];
    const details = [`${score.correct} / ${score.labeled} labeled tickets correct`];
    if (score.paired) {
      details.unshift(`${ms(score.median)} median`, `Faster on ${score.wins} / ${score.paired} timed pairs`);
    }
    if (!speed && score.total !== null) details.unshift(`Total: ${elapsed(score.total)}`);
    byId(`batch-${model}-summary`).textContent = details.join(" · ");
  }
  if (config.mode === "live") {
    comparison.hidden = !speed && state !== "finished";
    comparison.textContent = !speed ? "Total speed comparison requires a timed answer to every ticket from both models."
      : speed.faster ? `${modelNames[speed.faster]} finished ${elapsed(speed.difference)} sooner (${percent.format(speed.savedFraction)} less total time).`
        : "Both models finished in the same total time at the measured precision.";
    if (speed) {
      const max = Math.max(totals.decision, totals.luna);
      for (const model of models) {
        byId(`batch-${model}-total`).textContent = elapsed(totals[model]);
        byId(`batch-${model}-bar`).setAttribute("width", max ? 100 * totals[model] / max : 0);
      }
      chart.hidden = false;
    }
  }
}

function setupBatch() {
  for (const [id, example] of Object.entries(config.examples)) {
    const row = node("tr");
    const title = node("th");
    title.scope = "row";
    const details = node("details");
    details.append(node("summary", example.label), node("p", example.text));
    title.append(details);
    const cells = Object.fromEntries(models.map((model) => [model, node("td")]));
    row.append(title, node("td", groundTruth(example.expected), "batch-truth"), ...Object.values(cells));
    byId("batch-results").append(row);
    batchRows.set(id, cells);
  }
  const count = batchRows.size;
  batchButton.textContent = config.mode === "live" ? `Run all ${count} tickets` : `Show all ${count} sample tickets`;
  byId("batch-note").textContent = config.mode === "live"
    ? "Both models run in parallel, one ticket at a time per model. Each advances without waiting for the other."
    : "Illustrative answers only. The offline preview does not report latency, token usage, or cost.";
  renderBatch();
}

function setRunning(value) {
  running = value;
  batchButton.disabled = button.disabled = scenario.disabled = ticket.disabled = value;
}

async function runModels(body, ids, showResult) {
  const response = await fetch("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(response.status === 401 ? "Your sign-in expired. Reload to sign in again."
      : `Foundry comparison request returned HTTP ${response.status}.`);
  }
  if (!response.body || !response.headers.get("content-type")?.startsWith("application/x-ndjson")) {
    throw new Error("The server did not return a result stream.");
  }
  const pending = new Set(ids.flatMap((id) => models.map((model) => `${id}:${model}`)));
  let succeeded = 0;
  for await (const event of readResults(response.body)) {
    if (!pending.delete(`${event.ticket}:${event.model}`) || !event.result) {
      throw new Error("The server returned an unexpected result.");
    }
    if (!event.result.error) succeeded++;
    showResult(event.ticket, event.model, event.result);
  }
  if (pending.size) throw new Error("The comparison ended before all results arrived.");
  return succeeded;
}

batchButton.addEventListener("click", async () => {
  if (running) return;
  const ids = Object.keys(config.examples);
  if (config.mode === "preview") {
    batchResults = config.preview;
    renderBatch();
    batchStatus.textContent = "Illustrative results loaded.";
    return;
  }
  setRunning(true);
  batchResults = {};
  renderBatch("running");
  const total = ids.length * models.length;
  let received = 0;
  let streamComplete = false;
  batchStatus.textContent = `Running ${ids.length} tickets in order for each model…`;
  try {
    const succeeded = await runModels({ suite: "examples" }, ids, (id, model, result) => {
      (batchResults[id] ??= {})[model] = result;
      renderBatch("running");
      batchStatus.textContent = `${++received} of ${total} model responses received…`;
    });
    streamComplete = true;
    batchStatus.textContent = `${succeeded} of ${total} model responses returned a decision.`;
  } catch (error) {
    batchStatus.textContent = `${error.message} Any results received are shown below.`;
  } finally {
    renderBatch("finished", streamComplete);
    setRunning(false);
  }
});

function selectScenario() {
  const selected = config.examples[scenario.value];
  ticket.readOnly = Boolean(selected);
  ticket.value = selected?.text ?? "";
  comparison = null;
  status.textContent = "";
  render();
}

scenario.addEventListener("change", selectScenario);
ticket.addEventListener("input", () => {
  if (comparison || status.textContent) {
    comparison = null;
    status.textContent = "";
    render();
  }
});

threshold.addEventListener("input", () => {
  const label = `${threshold.value}%`;
  byId("threshold-value").textContent = label;
  threshold.setAttribute("aria-valuetext", label);
  if (comparison) render(running ? "Waiting for model…" : undefined);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  if (scenario.value === "custom" && !ticket.value.trim()) {
    status.textContent = "Enter a ticket before comparing models.";
    ticket.focus();
    return;
  }
  const body = scenario.value === "custom" ? { text: ticket.value } : { example_id: scenario.value };
  if (config.mode === "preview") {
    comparison = {
      mode: "preview",
      models: config.preview[body.example_id],
    };
    render();
    status.textContent = "Illustrative results loaded.";
    return;
  }

  comparison = { mode: "live", models: {} };
  setRunning(true);
  status.textContent = "Calling both models…";
  render("Waiting for model…");
  try {
    const completed = await runModels(body, [scenario.value], (_id, model, result) => {
      comparison.models[model] = result;
      render("Waiting for model…");
    });
    status.textContent = completed === 2
      ? "Both models responded."
      : `${completed} of 2 models returned a decision. See the model panels for details.`;
  } catch (error) {
    render("No result received");
    status.textContent = `${error.message} Your ticket is unchanged.`;
  } finally {
    setRunning(false);
  }
});

async function loadConfig() {
  render();
  try {
    const response = await fetch("/api/config", { cache: "no-store" });
    if (!response.ok) throw new Error(`Demo configuration returned HTTP ${response.status}.`);
    config = await response.json();
    if (config.mode === "preview" && !config.preview) {
      byId("mode-note").textContent = "Restart the preview backend to load the updated examples, then reload.";
      return;
    }
    for (const [id, example] of Object.entries(config.examples)) {
      scenario.add(new Option(example.label, id));
    }
    if (config.mode === "live") scenario.add(new Option("Custom ticket", "custom"));
    button.textContent = config.mode === "live" ? "Compare models" : "Show sample results";
    byId("mode-note").textContent = config.mode === "live"
      ? "Live Foundry · Results appear as each model responds. Use fictional tickets; do not enter sensitive data."
      : "Offline preview · Instant, hand-authored examples. This page does not call Foundry.";
    byId("question").textContent = config.question;
    for (const [key, description] of Object.entries(config.routes)) {
      byId("routes").append(node("dt", queueName(key)), node("dd", description));
    }
    byId("batch-pricing-date").dateTime = pricingDate;
    byId("batch-pricing-date").textContent = pricingDate;
    byId("batch-decision-rates").textContent = `${usd.format(rates.decision.input)} input; output is free.`;
    byId("batch-luna-rates").textContent = `${usd.format(rates.luna.input)} input, ${usd.format(rates.luna.cached)} cached reads, ${usd.format(rates.luna.write)} cache writes, ${usd.format(rates.luna.output)} output (short context).`;
    setupBatch();
    setRunning(false);
    selectScenario();
  } catch {
    byId("mode-note").textContent = "Could not load demo configuration. Check that the backend is running and reload.";
  }
}

loadConfig();
