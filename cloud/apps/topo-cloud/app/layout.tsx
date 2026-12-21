import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import './globals.css'

export const metadata: Metadata = {
  title: 'Topo Cloud',
  robots: { index: false, follow: false },
  manifest: '/manifest.webmanifest',
  // iOS shows a web push with the home-screen icon and title, so these brand every notification.
  icons: { apple: '/apple-touch-icon.png', icon: '/icon-192.png' },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black',
    title: 'Topo'
  }
}

export const viewport: Viewport = { themeColor: '#14110f' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  )
}
