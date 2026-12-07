import type { Metadata } from "next";
import { serverEnv } from "@/lib/env";
import { Fsvzo } from "./fsvzo";

export const metadata: Metadata = { title: "FSVZO signals – perps desk" };

export default function Page() {
  const base = serverEnv().DESK_API_URL;
  // The webhook URL is public by design (TradingView calls it); the shared secret never leaves the worker.
  return <Fsvzo webhookUrl={base ? `${base}/webhook/tradingview` : undefined} />;
}
