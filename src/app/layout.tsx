import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { BottomNav } from "@/components/bottom-nav";
import { getMyTier } from "@/utils/profile/get-tier";
import { navLinksFor } from "@/utils/profile/nav-links";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Sports Tracker",
  description: "Track and analyze your fitness journey",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const tier = await getMyTier();

  return (
    <html lang="en" className="dark">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased pb-16 bg-background`}
      >
        <main className="min-h-screen">
          {children}
        </main>
        <BottomNav links={navLinksFor(tier)} />
      </body>
    </html>
  );
}
