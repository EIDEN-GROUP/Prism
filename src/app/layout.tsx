import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import { I18nProvider } from "@/lib/i18n/client";
import { getLocale } from "@/lib/i18n/server";
import { TipProvider } from "@/components/ui/misc";
import "./globals.css";

const jakarta = localFont({ src: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2", weight: "200 800", variable: "--font-jakarta" });
const inter = localFont({ src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", weight: "100 900", variable: "--font-inter" });
const jetbrains = localFont({ src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2", weight: "100 800", variable: "--font-jetbrains", preload: false });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
  title: { default: "Prism by Eiden", template: "%s · Prism" },
  description: "See which ads bring paying customers, and follow up with every lead.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#f1f4f8" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${jakarta.variable} ${inter.variable} ${jetbrains.variable}`}>
      <body>
        <I18nProvider locale={locale}>
          <TipProvider>{children}</TipProvider>
        </I18nProvider>
        <Toaster
          position="bottom-right"
          toastOptions={{
            className: "!rounded-lg !border-0 !bg-card !text-ink !shadow-pop !font-sans",
          }}
        />
      </body>
    </html>
  );
}
