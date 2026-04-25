import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { Providers } from "@/components/pavement/providers";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PavementAI — Inspección de Pavimento con IA",
  description: "Sistema de inspección de pavimento potenciado por NVIDIA NIM Cloud API. Análisis de video con IA para detección de daños viales.",
  keywords: ["pavement", "inspection", "AI", "NVIDIA NIM", "road damage", "pavimento", "inspección"],
  authors: [{ name: "PavementAI" }],
  icons: {
    icon: "https://z-cdn.chatglm.cn/z-ai/static/logo.svg",
  },
  openGraph: {
    title: "PavementAI — Inspección de Pavimento con IA",
    description: "Sistema de inspección de pavimento potenciado por NVIDIA NIM Cloud API",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
