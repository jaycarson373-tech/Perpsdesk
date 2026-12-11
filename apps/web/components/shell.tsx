"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ago } from "@/lib/format";
import { useNow } from "@/lib/client";
import { useDesk } from "./desk-provider";
import { KillSwitch } from "./kill-switch";

const NAV = [
  { href: "/", label: "Overview", short: "Overview" },
  { href: "/wallets", label: "Wallets", short: "Wallets" },
  { href: "/opportunities", label: "Opportunities", short: "Opps" },
  { href: "/suites", label: "Suites", short: "Suites" },
  { href: "/accounts", label: "Accounts", short: "Accounts" },
  { href: "/fsvzo", label: "FSVZO signals", short: "FSVZO" },
  { href: "/points", label: "Points", short: "Points" },
  { href: "/optimizer", label: "Optimiser", short: "Optimise" },
  { href: "/backtests", label: "Backtests", short: "Tests" },
  { href: "/settings", label: "Settings", short: "Settings" },
];

type GateTone = "safe" | "hot" | "halt" | "idle";

function Gate({ name, value, tone, first, last }: { name: string; value: string; tone: GateTone; first?: boolean; last?: boolean }) {
  const shape = first
    ? "[clip-path:polygon(0_0,calc(100%-9px)_0,100%_50%,calc(100%-9px)_100%,0_100%)]"
    : last
      ? "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,9px_50%)]"
      : "[clip-path:polygon(0_0,calc(100%-9px)_0,100%_50%,calc(100%-9px)_100%,0_100%,9px_50%)]";
  const color =
    tone === "hot" ? "bg-hot text-white" : tone === "halt" ? "bg-amber text-[#1a1406]" : tone === "safe" ? "bg-raised text-text" : "bg-panel text-dim";
  return (
    <li className={`${shape} ${color} -ml-1.5 first:ml-0 flex min-w-0 flex-col justify-center py-1 ${first ? "pl-3" : "pl-5"} ${last ? "pr-3" : "pr-5"}`}>
      <span className={`whitespace-nowrap text-2xs leading-tight ${tone === "safe" || tone === "idle" ? "text-dim" : "opacity-80"}`}>{name}</span>
      <span className="text-[0.8125rem] font-[620] leading-tight whitespace-nowrap [font-stretch:85%]">{value}</span>
    </li>
  );
}

/** The execution chain as a pipeline: an order only reaches a venue when every gate is open. */
function GateRail() {
  const { data } = useDesk();
  const m = data?.mode;
  const live = !!m && m.liveTrading && !m.dryRun;
  return (
    <ol aria-label="Execution gates" className="flex min-w-0 items-stretch">
      <Gate first name="Market data" value={m ? (m.mock ? "mock" : "live feeds") : "–"} tone={!m ? "idle" : m.mock ? "safe" : "hot"} />
      <Gate name="Execution" value={m ? (m.liveTrading ? "live enabled" : "paper") : "–"} tone={!m ? "idle" : m.liveTrading ? "hot" : "safe"} />
      <Gate name="Dry run" value={m ? (m.dryRun ? "on" : "off") : "–"} tone={!m ? "idle" : m.dryRun ? "safe" : "hot"} />
      <Gate name="Strategies" value={m ? (m.killSwitch ? "halted" : "running") : "–"} tone={!m ? "idle" : m.killSwitch ? "halt" : "safe"} />
      <Gate last name="Orders go to" value={m ? (live ? "LIVE venues" : "paper ledger") : "–"} tone={!m ? "idle" : live ? "hot" : "safe"} />
    </ol>
  );
}

function Freshness() {
  const { updatedAt, error, demo, source } = useDesk();
  const now = useNow();
  const stale = updatedAt ? now - updatedAt > 15_000 : false;
  return (
    <div className="flex items-center gap-2 text-2xs text-dim">
      {(demo || source === "demo") && (
        <span className="rounded-[3px] border border-amber/70 px-1.5 py-px font-[600] text-amber" title="No DESK_API_URL set: generated data, nothing is trading.">
          Demo data
        </span>
      )}
      <span className="flex items-center gap-1.5 whitespace-nowrap">
        <span aria-hidden className={`inline-block size-1.5 rounded-full ${error || stale ? "bg-down" : "bg-up pulse-dot"}`} />
        {error ? "Worker unreachable" : updatedAt ? `updated ${ago(updatedAt, now)} ago` : "connecting"}
      </span>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[176px_1fr]">
      <aside className="hidden md:flex md:sticky md:top-0 md:h-dvh flex-col border-r border-line bg-panel">
        <Link href="/" className="block px-4 pt-4 pb-5">
          <span className="block text-[1.0625rem] font-[720] tracking-tight [font-stretch:75%]">perps desk</span>
          <span className="block text-2xs text-dim">funding, spread, MM, FSVZO</span>
        </Link>
        <nav aria-label="Pages" className="flex flex-col">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={isActive(n.href) ? "page" : undefined}
              className={`border-l-2 px-4 py-2 text-[0.8125rem] ${isActive(n.href) ? "border-amber bg-raised font-[600] text-text" : "border-transparent text-dim hover:text-text"}`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <p className="mt-auto px-4 pb-4 text-2xs leading-relaxed text-faint">Refreshes every 5s while this tab is open.</p>
      </aside>

      <div className="min-w-0 pb-20 md:pb-0">
        <header className="sticky top-0 z-20 border-b border-line bg-ink/95 backdrop-blur supports-[backdrop-filter]:bg-ink/80">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 md:px-5">
            <Link href="/" className="text-[0.9375rem] font-[720] [font-stretch:75%] md:hidden">perps desk</Link>
            <div className="order-3 w-full scroll-x md:order-none md:w-auto md:flex-1">
              <GateRail />
            </div>
            <div className="ml-auto flex items-center gap-3">
              <Freshness />
              <KillSwitch size="sm" />
            </div>
          </div>
        </header>
        <main className="px-3 py-4 md:px-5 md:py-5">{children}</main>
      </div>

      <nav aria-label="Pages" className="scroll-x fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel/95 backdrop-blur pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            aria-current={isActive(n.href) ? "page" : undefined}
            className={`min-w-[4.5rem] flex-1 shrink-0 border-t-2 py-2.5 text-center text-[0.6875rem] ${isActive(n.href) ? "border-amber font-[650] text-text" : "border-transparent text-dim"}`}
          >
            {n.short}
          </Link>
        ))}
      </nav>
    </div>
  );
}
