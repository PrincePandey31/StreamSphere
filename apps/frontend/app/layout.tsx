import type { Metadata } from "next";
import "./globals.css";
import Providers from "../components/providers";
export const metadata: Metadata = {
  title: "StreamSphere",
  description: "Discover your next watch. Synthetic streaming assessment.",
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
