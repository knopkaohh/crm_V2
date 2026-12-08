import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { ToastProvider } from '@/components/ToastProvider'
import { NotificationListener } from '@/components/NotificationListener'
import { PushNotificationManager } from '@/components/PushNotificationManager'
import { BootSplashDismiss } from '@/components/BootSplashDismiss'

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
    <html lang="ru" suppressHydrationWarning>
      <body className={inter.className}>
        <div
          id="crm-boot"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 2147483646,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#171717',
            color: '#f3f4f6',
            fontFamily: 'sans-serif',
            textAlign: 'center',
            padding: 24,
          }}
        >
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#EDC147' }}>BIRKA MARKET</div>
            <p style={{ marginTop: 12 }}>Загружаем CRM…</p>
          </div>
        </div>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(localStorage.getItem('crm-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}try{if('serviceWorker'in navigator&&!sessionStorage.getItem('crm-sw-reset-2')){navigator.serviceWorker.getRegistrations().then(function(regs){if(!regs||!regs.length||!navigator.serviceWorker.controller)return;sessionStorage.setItem('crm-sw-reset-2','1');return Promise.all(regs.map(function(r){return r.unregister()})).then(function(){location.reload()})}).catch(function(){})}}catch(e){}setTimeout(function(){var n=document.getElementById('crm-boot');if(n)n.remove()},700);setTimeout(function(){var n=document.getElementById('crm-boot');if(!n)return;var p=n.querySelector('p');if(p)p.textContent='Страница открылась, но скрипты CRM не запустились. Обновите вкладку или откройте сайт в Safari без иконки с экрана «Домой».'},12000)})();`,
          }}
        />
        <noscript>
          <p style={{ padding: 24, fontFamily: 'sans-serif' }}>
            CRM Birka Market не открывается без JavaScript. Включите его в настройках браузера.
          </p>
        </noscript>
        <ToastProvider>
          <BootSplashDismiss />
          <NotificationListener />
          <PushNotificationManager />
          {children}
        </ToastProvider>
      </body>
    </html>
  )
}
