import type { Metadata } from 'next';
import { DM_Sans, IBM_Plex_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { SetaraSessionProvider } from '@/context/SetaraSessionContext';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-plus-jakarta',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-dm-sans',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-ibm-plex-mono',
});

export const metadata: Metadata = {
  title: 'SETARA — Platform Komunikasi Pelanggan & Kasir Tuli F&B',
  description:
    'Antarmuka pelanggan dan konsol kasir Tuli aksesibel untuk platform komunikasi AI SETARA dengan verifikasi transkrip, klarifikasi interaktif, dan persetujuan dua pihak berversi.',
  openGraph: {
    title: 'SETARA — Platform Komunikasi Pelanggan & Kasir Tuli F&B',
    description:
      'Pemesanan F&B berbasis suara atau teks dengan pemeriksaan transkrip, klarifikasi interaktif, dan persetujuan dua pihak.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`${plusJakartaSans.variable} ${dmSans.variable} ${ibmPlexMono.variable}`}
    >
      <body>
        <SetaraSessionProvider>{children}</SetaraSessionProvider>
      </body>
    </html>
  );
}
