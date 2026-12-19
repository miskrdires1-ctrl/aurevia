import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Order at your table',
  description: 'Browse the menu, order and call your waiter — powered by AUREVIA.',
};

export default function GuestLayout({ children }: { children: React.ReactNode }) {
  return children;
}
