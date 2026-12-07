"use client";

import { createContext, useContext, type ReactNode } from "react";
import { usePoll, type Poll } from "@/lib/client";
import type { DeskState } from "@/lib/types";

const Ctx = createContext<(Poll<DeskState> & { demo: boolean }) | null>(null);

/** One 5s poll of /api/state shared by the gate rail and every page. */
export function DeskProvider({ demo, children }: { demo: boolean; children: ReactNode }) {
  const poll = usePoll<DeskState>("state");
  return <Ctx.Provider value={{ ...poll, demo: poll.source ? poll.source === "demo" : demo }}>{children}</Ctx.Provider>;
}

export function useDesk() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDesk outside DeskProvider");
  return v;
}
