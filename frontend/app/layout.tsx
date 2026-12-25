import type { Metadata, Viewport } from 'next';
import { Outfit } from 'next/font/google';
import './globals.css';
import { AuthProvider, UserProvider } from '@/contexts';
import { NotFoundProvider } from '@/contexts/NotFoundContext';
import { I18nProvider } from '@/contexts/I18nContext';
import { Toaster } from '@/components/ui/sonner';
import { Providers } from '@/providers';
import { PWAProvider } from '@/providers/PWAProvider';
import { PerformanceProvider } from '@/components/PerformanceInitializer';
import { ThemeColorMeta } from '@/components/ThemeColorMeta';
import { ConditionalLayout } from '@/components/ConditionalLayout';
import { SkipToMainContent } from '@/components/SkipToMainContent';

const outfit = Outfit({ subsets: ['latin'], variable: '--font-outfit', display: 'swap' });

export const metadata: Metadata = {
  title: 'Tech News Agent',
  description: '技術資訊訂閱與管理平台',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Tech News Agent',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/favicon.svg',
    apple: [{ url: '/icons/icon-180x180.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f3fc' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0a14' },
  ],
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-TW" className={outfit.variable} suppressHydrationWarning>
      <head>
        {/* Favicon */}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/icons/icon-180x180.png" />

        {/* PWA meta tags */}
        <meta name="application-name" content="Tech News Agent" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="Tech News Agent" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="msapplication-config" content="/browserconfig.xml" />
        <meta name="msapplication-TileColor" content="#0b0a14" />
        <meta name="msapplication-tap-highlight" content="no" />
      </head>
      <body className="font-sans antialiased">
        <Providers>
          <I18nProvider>
            <PWAProvider>
              <NotFoundProvider>
                <AuthProvider>
                  <UserProvider>
                    {/* Dynamic theme-color meta tag update - Req 17.8 */}
                    <ThemeColorMeta />

                    {/* Performance optimization initialization */}
                    <PerformanceProvider />

                    {/* Skip to main content link for keyboard navigation - Req 15.4 */}
                    <SkipToMainContent />
                    <ConditionalLayout>{children}</ConditionalLayout>
                    <Toaster />
                  </UserProvider>
                </AuthProvider>
              </NotFoundProvider>
            </PWAProvider>
          </I18nProvider>
        </Providers>
      </body>
    </html>
  );
}
