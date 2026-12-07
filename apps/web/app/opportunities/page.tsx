import type { Metadata } from "next";
import { Opportunities } from "./opportunities";

export const metadata: Metadata = { title: "Opportunities – perps desk" };

export default function Page() {
  return <Opportunities />;
}
