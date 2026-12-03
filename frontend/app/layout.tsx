import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { ToastProvider } from '@/components/ToastProvider'
import { NotificationListener } from '@/components/NotificationListener'
import { PushNotificationManager } from '@/components/PushNotificationManager'

const inter = Inter({ subsets: ['latin', 'cyrillic'] })

export const viewport: Viewport = {
  themeColor: '#333333',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export const metadata: Metadata = {
  title: 'CRM Birka Market',
  description: 'Система управления продажами и производством',
  applicationName: 'Birka CRM',
  icons: {
    icon: [{ url: '/icon.svg', type: 'image/svg+xml' }],
    apple: [{ url: '/apple-touch-icon.svg', type: 'image/svg+xml', sizes: '180x180' }],
  },
  appleWebApp: {
    capable: true,
    title: 'Birka CRM',
    statusBarStyle: 'default',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="ru">
      <body className={inter.className}>
        <noscript>
          <p style={{ padding: 24, fontFamily: 'sans-serif' }}>
            CRM Birka Market не открывается без JavaScript. Включите его в настройках браузера.
          </p>
        </noscript>
        <ToastProvider>
          <NotificationListener />
          <PushNotificationManager />
          {children}
        </ToastProvider>
      </body>
    </html>
  )
}
