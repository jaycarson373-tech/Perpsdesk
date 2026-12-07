import type { Metadata } from "next";
import { Backtests } from "./backtests";

export const metadata: Metadata = { title: "Backtests – perps desk" };

export default function Page() {
  return <Backtests />;
}
