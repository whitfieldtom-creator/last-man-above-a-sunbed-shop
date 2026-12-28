import type { Metadata, Viewport } from "next";
import Image from "next/image";
import localFont from "next/font/local";
import "./globals.css";
import Ticker from "./Ticker";

// The fonts live in ./fonts (see the README there) rather than being fetched from
// Google at build time, so a deploy can't fail because Google's servers didn't answer.
// The CSS variable names are the ones globals.css already uses.
const teko = localFont({
  variable: "--font-teko",
  display: "swap",
  src: [
    { path: "./fonts/teko-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/teko-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/teko-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
});

const plexSans = localFont({
  variable: "--font-plex-sans",
  display: "swap",
  src: [
    { path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
});

const plexMono = localFont({
  variable: "--font-plex-mono",
  display: "swap",
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
  ],
});

// Only used for the BIG MONEY BONUS GAME banner.
const bangers = localFont({
  variable: "--font-bangers",
  display: "swap",
  src: [{ path: "./fonts/bangers-latin-400-normal.woff2", weight: "400", style: "normal" }],
});

export const metadata: Metadata = {
  title: "Last Man Above A Sunbed Shop",
  description: "Last Man Standing + Score Predictor",
  icons: { apple: "/apple-touch-icon.png" },
  // What iPhones use when the game is added to the Home Screen.
  appleWebApp: { capable: true, title: "Sunbed Shop", statusBarStyle: "black" },
};

export const viewport: Viewport = {
  themeColor: "#0b1210",
};

// The header/ticker query the DB on every request.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${teko.variable} ${plexSans.variable} ${plexMono.variable} ${bangers.variable}`}>
      <body>
        <header className="site-header">
          <p className="eyebrow">Last Man Standing · Score Predictor</p>
          <div className="site-title-row">
            <Image src="/sunbed-icon.png" alt="" width={480} height={232} className="header-icon" priority />
            <h1 className="site-title">Last Man Above A Sunbed Shop</h1>
          </div>
        </header>
        <Ticker />
        <div className="site-content">{children}</div>
      </body>
    </html>
  );
}
