"use client";

import { useEffect, useState } from "react";
import { postDesk } from "@/lib/client";
import { useDesk } from "./desk-provider";

/** Two-step: first tap arms, second tap within 4s sends. Sends an explicit on/off (not a toggle) so retries are safe. */
export function KillSwitch({ size = "md" }: { size?: "sm" | "md" }) {
  const { data, refresh } = useDesk();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const halted = data?.mode.killSwitch ?? false;

  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  async function fire() {
    if (!armed) return setArmed(true);
    setBusy(true);
    setErr(undefined);
    try {
      await postDesk("kill", { on: !halted });
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setArmed(false);
    }
  }

  const label = halted ? (armed ? "Confirm resume" : "Resume trading") : armed ? "Confirm stop" : "Stop trading";
  const pad = size === "sm" ? "min-h-8 px-2.5 text-xs" : "";
  const style = halted
    ? armed ? "bg-up text-ink border-up" : "border-up/60 text-up"
    : armed ? "bg-hot text-white border-hot" : "border-hot/70 text-hot";

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button type="button" className={`btn ${pad} ${style}`} onClick={fire} disabled={busy || !data} aria-live="polite">
        <span aria-hidden className="inline-block size-2 rounded-[1px] bg-current" />
        {busy ? "Sending" : label}
      </button>
      {err && <span className="max-w-64 text-right text-2xs text-down">{err}</span>}
    </span>
  );
}
