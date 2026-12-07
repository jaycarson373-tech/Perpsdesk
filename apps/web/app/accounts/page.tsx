import type { Metadata } from "next";
import { Accounts } from "./accounts";

export const metadata: Metadata = { title: "Accounts – perps desk" };

export default function Page() {
  return <Accounts />;
}
