import type { IconName } from "@devdigest/ui";
import type { Risk } from "@devdigest/shared";

/** Risk icon by `kind` (AC-59); anything else gets `DEFAULT_RISK_ICON`. */
export const RISK_ICONS: Record<string, IconName> = {
  security: "Shield",
  dependency: "Layers",
  performance: "Zap",
};
export const DEFAULT_RISK_ICON: IconName = "AlertTriangle";

/** Icon color by severity (AC-58): high = danger, medium = warning, low = muted. */
export const SEVERITY_TONE: Record<Risk["severity"], string> = {
  high: "var(--crit)",
  medium: "var(--warn)",
  low: "var(--text-muted)",
};
