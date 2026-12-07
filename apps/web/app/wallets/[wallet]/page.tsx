import type { Metadata } from "next";
import { WalletDetail } from "./wallet";

type Props = { params: Promise<{ wallet: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `${(await params).wallet.toUpperCase()} – perps desk` };
}

export default async function Page({ params }: Props) {
  return <WalletDetail wallet={(await params).wallet} />;
}
