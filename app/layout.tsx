import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ship your first deployment | Benchwork",
  description: "Try a workshop signup, reserve a seat, and follow the waitlist in this public DevOps portfolio demo.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
