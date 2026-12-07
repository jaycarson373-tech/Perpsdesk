"use client";

import { useEffect, useRef, useState } from "react";
import { usdSigned } from "@/lib/format";

/** Single-series equity line with a crosshair tooltip. The zero line is the reference: above = made money. */
export function EquityChart({ points }: { points: { t: number; v: number }[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number>();
  const [W, setW] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Draw at the container's real pixel width so axis text stays 11px on a phone.
  const H = W < 520 ? 200 : 240, P = { l: 60, r: 12, t: 12, b: 24 };
  if (points.length < 2) return <p className="px-3.5 py-6 text-center text-[0.8125rem] text-dim">Not enough equity samples to draw a curve (runs shorter than 2 minutes).</p>;

  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const vs = points.map((p) => p.v);
  const lo = Math.min(0, ...vs), hi = Math.max(0, ...vs);
  const pad = (hi - lo || 1) * 0.08;
  const y0 = lo - pad, y1 = hi + pad;
  const x = (t: number) => P.l + ((t - t0) / (t1 - t0 || 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const last = points[points.length - 1];
  const ticks = [y1 - pad, (y0 + y1) / 2, y0 + pad];
  const h = hover !== undefined ? points[hover] : undefined;
  const fmtT = (t: number) => new Date(t).toISOString().slice(11, 16);

  function move(clientX: number) {
    const svg = ref.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const tx = t0 + (((clientX - r.left) / r.width) * W - P.l) / (W - P.l - P.r) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i].t - tx) < Math.abs(points[best].t - tx)) best = i;
    setHover(best);
  }

  return (
    <div ref={box} className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-none select-none"
        role="img"
        aria-label={`Equity curve from ${usdSigned(points[0].v)} to ${usdSigned(last.v)}`}
        onPointerMove={(e) => move(e.clientX)}
        onPointerDown={(e) => move(e.clientX)}
        onPointerLeave={() => setHover(undefined)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={1} />
            <text x={P.l - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--color-dim)" fontFamily="var(--font-mono)">{usdSigned(v)}</text>
          </g>
        ))}
        <line x1={P.l} x2={W - P.r} y1={y(0)} y2={y(0)} stroke="var(--color-line-strong)" strokeDasharray="3 3" strokeWidth={1} />
        <text x={P.l} y={H - 6} fontSize={11} fill="var(--color-dim)" fontFamily="var(--font-mono)">{fmtT(t0)} UTC</text>
        <text x={W - P.r} y={H - 6} textAnchor="end" fontSize={11} fill="var(--color-dim)" fontFamily="var(--font-mono)">{fmtT(t1)}</text>
        <path d={d} fill="none" stroke={last.v >= 0 ? "var(--color-up)" : "var(--color-down)"} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(last.t)} cy={y(last.v)} r={4} fill={last.v >= 0 ? "var(--color-up)" : "var(--color-down)"} stroke="var(--color-panel)" strokeWidth={2} />
        {h && (
          <g>
            <line x1={x(h.t)} x2={x(h.t)} y1={P.t} y2={H - P.b} stroke="var(--color-dim)" strokeWidth={1} />
            <circle cx={x(h.t)} cy={y(h.v)} r={4.5} fill="var(--color-text)" stroke="var(--color-panel)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-1 rounded border border-line-strong bg-raised px-2 py-1 text-2xs shadow-lg"
          style={{ left: `${(x(h.t) / W) * 100}%`, transform: `translateX(${x(h.t) > W / 2 ? "calc(-100% - 8px)" : "8px"})` }}
        >
          <div className="num text-dim">{new Date(h.t).toISOString().slice(0, 16).replace("T", " ")}</div>
          <div className={`num ${h.v >= 0 ? "text-up" : "text-down"}`}>{usdSigned(h.v)}</div>
        </div>
      )}
    </div>
  );
}
