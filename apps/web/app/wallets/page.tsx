import type { Metadata } from "next";
import { Wallets } from "./wallets";

export const metadata: Metadata = { title: "Wallets – perps desk" };

export default function Page() {
  return <Wallets />;
}
