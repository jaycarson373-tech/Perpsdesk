import type { AccountRow, Mode } from "@/lib/types";

const STYLE: Record<Mode, string> = {
  off: "border-line-strong text-faint",
  paper: "border-line-strong text-dim",
  testnet: "border-amber/50 text-amber",
  live: "border-hot/70 text-hot",
};

/** Requested mode on the ladder; marked with "→ paper" when the account can't actually run at that mode yet. */
export function ModeChip({ a }: { a: Pick<AccountRow, "mode" | "effectiveMode" | "modeReason" | "active"> }) {
  const downgraded = a.active && a.mode !== a.effectiveMode && a.mode !== "off";
  return (
    <span className={`chip ${STYLE[a.mode]}`} title={a.modeReason ?? (a.active ? `orders go to ${a.effectiveMode}` : "not trading")}>
      {a.mode}
      {downgraded && <span className="text-faint">→ {a.effectiveMode}</span>}
    </span>
  );
}

/** Jay's venue priority (docs/BUILD_PLAN.md), then everything else alphabetically. */
const PRIORITY = ["imperial", "real", "pacifica", "variational", "txflow", "lighter", "hyperliquid", "nado", "risex", "popdex", "extended", "paradex", "backpack", "perpl"];
export const byVenuePriority = (a: string, b: string) => {
  const ia = PRIORITY.indexOf(a), ib = PRIORITY.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
};
