import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "FridgeBud",
  description: "Household food inventory and meal planning",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    // Opaque status bar: iOS starts the app below it. "black-translucent"
    // drew the app under the clock and mis-sized the viewport, leaving a gap
    // under the bottom navigation on iPhone home-screen installs.
    statusBarStyle: "black",
    title: "FridgeBud",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#09090b",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
      </head>
      <body className="font-sans antialiased bg-zinc-950 text-white">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
