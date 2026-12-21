import type { IntentSource, PrIntentRecord } from "@devdigest/shared";
import { formatTokenPair, formatUsd, NO_DATA } from "../../../../../_components/RunCostBadge/helpers";
import { SHORT_SHA } from "./constants";

/** First 7 characters of a sha; null when there is none (legacy intent). */
export function shortSha(sha: string | null | undefined): string | null {
  return sha ? sha.slice(0, SHORT_SHA) : null;
}

/** AC-79: `used` counts truncated sources too (they were read). */
export function sourceCounts(sources: IntentSource[]): { used: number; unavailable: number } {
  let used = 0;
  let unavailable = 0;
  for (const s of sources) {
    if (s.status === "unavailable") unavailable++;
    else used++;
  }
  return { used, unavailable };
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** AC-78: Re-derive tooltip with the model, tokens and cost of the last derivation. */
export function usageTooltip(intent: PrIntentRecord, t: Translate): string {
  const model = intent.provider && intent.model ? `${intent.provider}/${intent.model}` : (intent.model ?? NO_DATA);
  const tokens = intent.usage ? formatTokenPair(intent.usage.tokens_in, intent.usage.tokens_out) : NO_DATA;
  const cost = formatUsd(intent.usage?.cost_usd ?? null);
  return t("rederiveTooltip", { model, tokens, cost });
}
