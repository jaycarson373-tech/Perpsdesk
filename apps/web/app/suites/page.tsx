import type { Metadata } from "next";
import { Suites } from "./suites";

export const metadata: Metadata = { title: "Suites – perps desk" };

export default function Page() {
  return <Suites />;
}
