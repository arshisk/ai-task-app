import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AI Task Processing Platform',
  description: 'Submit and monitor AI text processing tasks',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
