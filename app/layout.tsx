import type { Metadata, Viewport } from "next";
import "@fontsource/anton/400.css";
import "@fontsource/courier-prime/400.css";
import "@fontsource/courier-prime/700.css";
import "./globals.css";
import InAppNotice from "@/components/InAppNotice";

export const metadata: Metadata = {
  title: "Airmail Photobooth · two cities, one strip",
  description: "A photobooth for long-distance besties. Open a booth, send the link, get one strip.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4efe4",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <InAppNotice />
        {children}
      </body>
    </html>
  );
}
