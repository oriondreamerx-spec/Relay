import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dawn · 晨光个人工作台",
  description: "Personal AI Workspace",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/favicon-64.png", sizes: "64x64", type: "image/png" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Dawn",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#FAF6F0",
};

const lightInitScript = `
(function() {
  try {
    var h = (new Date().getUTCHours() + 8) % 24;
    try {
      var fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23' });
      var parsed = parseInt(fmt.format(new Date()), 10);
      if (!isNaN(parsed)) h = parsed % 24;
    } catch (e2) {}
    var mood = (h >= 5 && h < 12) ? 'morning' : (h >= 12 && h < 18 ? 'afternoon' : 'evening');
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
