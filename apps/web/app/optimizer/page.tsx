import type { Metadata } from "next";
import { Optimizer } from "./optimizer";

export const metadata: Metadata = { title: "Optimiser – perps desk" };

export default function Page() {
  return <Optimizer />;
}
