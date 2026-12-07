import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/chivo-mono/wght.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import { DeskProvider } from "@/components/desk-provider";
import { Shell } from "@/components/shell";
import { isDemo } from "@/lib/env";

// Reads server env at request time (demo vs live), so never prerender.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "perps desk",
  description: "Perp DEX desk: funding arb, spread arb, market making, FSVZO signals, accounts and points.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#0d1416", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">
        <DeskProvider demo={isDemo()}>
          <Shell>{children}</Shell>
        </DeskProvider>
      </body>
    </html>
  );
}
