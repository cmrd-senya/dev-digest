/* RunCostBadge — USD cost (+ tokens) of an agent run, or of a PR's runs.
   `compact` for tables/headers ("$0.012"), `full` for summary plates
   ("$ $0.014  8.2K→1.3K"). Missing data renders "—", never "$0.00". */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import { formatTokenPair, formatUsd, NO_DATA } from "./helpers";
import { s } from "./styles";

export interface RunCostBadgeProps {
  costUsd: number | null | undefined;
  tokensIn?: number | null;
  tokensOut?: number | null;
  variant: "compact" | "full";
  /** Extra tooltip line, e.g. "3 runs" on the PR list. */
  hint?: string;
}

export function RunCostBadge({ costUsd, tokensIn, tokensOut, variant, hint }: RunCostBadgeProps) {
  const t = useTranslations("prReview");

  if (costUsd == null) {
    return (
      <span className="mono" style={{ ...s.compact, ...s.noData }} title={t("cost.noData")} data-testid="run-cost">
        {NO_DATA}
      </span>
    );
  }

  const cost = formatUsd(costUsd);
  const tokens =
    tokensIn != null && tokensOut != null ? { in: tokensIn, out: tokensOut } : null;
  const title = [
    tokens
      ? t("cost.tooltip", {
          cost,
          tokensIn: tokens.in.toLocaleString("en-US"),
          tokensOut: tokens.out.toLocaleString("en-US"),
        })
      : cost,
    hint,
  ]
    .filter(Boolean)
    .join(" · ");

  if (variant === "compact") {
    return (
      <span className="mono" style={s.compact} title={title} data-testid="run-cost">
        {cost}
      </span>
    );
  }

  return (
    <span className="mono" style={s.full} title={title} data-testid="run-cost">
      <Icon.DollarSign size={12} style={s.icon} />
      <span>{cost}</span>
      {tokens && <span style={s.tokens}>{formatTokenPair(tokens.in, tokens.out)}</span>}
    </span>
  );
}
