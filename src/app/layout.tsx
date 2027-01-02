import type { Metadata } from 'next'
import { Inter, Archivo } from 'next/font/google'
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister'

const inter = Inter({ subsets: ['latin'], display: 'swap' })
const archivo = Archivo({ subsets: ['latin'], weight: ['900'], style: ['italic'], display: 'swap', variable: '--font-wordmark' })

export const metadata: Metadata = {
  title: 'Conform',
  description: 'ITP & SWMS Platform',
  manifest: '/manifest.json',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Conform' },
  icons: {
    icon: [{ url: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { url: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
}
export const viewport = { themeColor: '#163300' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.className} ${archivo.variable}`}>
      <body style={{ margin: 0, padding: 0, background: '#FFFBF5' }}>
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  )
}
