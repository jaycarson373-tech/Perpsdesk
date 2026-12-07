import type { ReactNode } from "react";
import { toneUsd, usdSigned } from "@/lib/format";

export function Panel({ title, aside, children, className = "", bodyClass = "" }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`panel min-w-0 ${className}`}>
      <div className="panel-head">
        <h2>{title}</h2>
        {aside && <div className="text-2xs text-dim">{aside}</div>}
      </div>
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <h1 className="text-[1.375rem] font-[680] leading-none tracking-tight [font-stretch:78%] md:text-[1.625rem]">{title}</h1>
      {children && <div className="text-xs text-dim">{children}</div>}
    </div>
  );
}

export function Money({ v, className = "" }: { v: number; className?: string }) {
  return <span className={`num ${toneUsd(v)} ${className}`}>{usdSigned(v)}</span>;
}

export function ModeTag({ mode }: { mode: "profit" | "points" | null }) {
  if (mode === "profit") return <span className="chip border-up/50 text-up">profit</span>;
  if (mode === "points") return <span className="chip border-amber/50 text-amber">points</span>;
  return <span className="text-faint">{"–"}</span>;
}

export function Note({ children, tone: t = "dim" }: { children: ReactNode; tone?: "dim" | "error" }) {
  return <p className={`px-3.5 py-6 text-center text-[0.8125rem] ${t === "error" ? "text-down" : "text-dim"}`}>{children}</p>;
}

export function LoadState({ loading, error, empty, emptyText }: { loading: boolean; error?: string; empty: boolean; emptyText: string }) {
  if (error && empty) return <Note tone="error">{error}</Note>;
  if (loading && empty) return <Note>Loading from the desk</Note>;
  if (empty) return <Note>{emptyText}</Note>;
  return null;
}

export function ErrorBanner({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <div role="alert" className="mb-4 rounded-md border border-down/50 bg-down/10 px-3.5 py-2.5 text-[0.8125rem] text-down">
      {error}
    </div>
  );
}
