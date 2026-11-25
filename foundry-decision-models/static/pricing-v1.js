// USD per million tokens, Microsoft Foundry Global Standard (Luna short context).
export const pricingDate = "2026-11-19";
export const rates = {
  decision: { input: 0.042, output: 0 },
  luna: { input: 0.10, cached: 0.01, write: 0.125, output: 0.50 },
};

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

export function estimateBatchCost(examples, results, model) {
  const ids = Object.keys(examples);
  if (!ids.length) return null;
  const total = { input: 0, output: 0, cached: 0, written: 0 };
  for (const id of ids) {
    const result = results[id]?.[model];
    const usage = result?.usage;
    if (result?.error || !isCount(usage?.input_tokens)) return null;
    const input = usage.input_tokens;
    const output = usage.output_tokens;
    total.input += input;
    if (isCount(output) && total.output !== null) total.output += output;
    else total.output = null;
    if (model === "luna") {
      if (!isCount(output)) return null;
      const details = usage.input_tokens_details;
      // These short prompts cannot qualify for caching below 1,024 input tokens.
      const cacheCount = (key) => details?.[key] === undefined && input < 1024 ? 0 : details?.[key];
      const cached = cacheCount("cached_tokens");
      const written = cacheCount("cache_write_tokens");
      if (details === null || !isCount(cached) || !isCount(written) || cached + written > input) return null;
      total.cached += cached;
      total.written += written;
    }
  }
  const rate = rates[model];
  // Integer billionths of a dollar keep ties and tiny batch totals exact.
  const nanoUsd = (total.input - total.cached - total.written) * Math.round(rate.input * 1000)
    + total.cached * Math.round((rate.cached ?? 0) * 1000)
    + total.written * Math.round((rate.write ?? 0) * 1000)
    + (total.output ?? 0) * Math.round(rate.output * 1000);
  return { ...total, nanoUsd };
}
