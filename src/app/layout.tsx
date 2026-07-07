import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CamForge — global camera intelligence",
  description:
    "Aggregate public-by-design camera feeds, monitor exposure on authorized assets, and analyze frames with an AI relay.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
