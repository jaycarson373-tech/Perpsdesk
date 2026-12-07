import type { Metadata } from "next";
import { Points } from "./points";

export const metadata: Metadata = { title: "Points – perps desk" };

export default function Page() {
  return <Points />;
}
