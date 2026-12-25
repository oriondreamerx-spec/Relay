import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Relay · 晨光手账 Pro",
  description: "AI 原生个人事务中枢：晨光手账、7 态灵动岛、等待雷达与事项脉络",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Relay",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#FAF8F4",
};

const lightInitScript = `
(function() {
  try {
    var saved = localStorage.getItem('relay-light-mood');
    var mood = saved;
    if (mood !== 'morning' && mood !== 'afternoon' && mood !== 'evening') {
      var h = new Date().getHours();
      mood = (h >= 5 && h < 12) ? 'morning' : (h >= 12 && h < 18 ? 'afternoon' : 'evening');
    }
    document.documentElement.setAttribute('data-light', mood);
    document.documentElement.setAttribute('data-theme', 'light');
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" data-light="morning" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: lightInitScript }} />
      </head>
      <body className="relative overflow-x-hidden min-h-screen">{children}</body>
    </html>
  );
}
