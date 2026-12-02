import React from 'react';
import type { Metadata } from 'next';
import './globals.css';
import { PRE_HYDRATION_TOKEN_SCRUBBER_SCRIPT } from '../utils/token-scrubber';

export const metadata: Metadata = {
  title: 'Parul University IPR Portal',
  description: 'Intellectual Property Rights and Disclosure Management Portal',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon.png', sizes: '1024x1024', type: 'image/png' }
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }
    ]
  },
  manifest: '/site.webmanifest'
};

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        {/* Reference typefaces: Inter (UI) and Playfair Display (headings). */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=Playfair+Display:ital,wght@0,400..900;1,400..900&display=swap"
        />
        <script
          id="pre-hydration-token-scrubber"
          dangerouslySetInnerHTML={{ __html: PRE_HYDRATION_TOKEN_SCRUBBER_SCRIPT }}
        />
      </head>
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
