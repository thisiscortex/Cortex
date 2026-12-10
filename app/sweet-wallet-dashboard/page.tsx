import type { Metadata } from 'next';
import SweetWalletDashboardClient from './SweetWalletDashboardClient';

export const metadata: Metadata = {
  title: 'Web3Intelligence Earning Dashboard',
  description: 'Read-only Sweet referral revenue, provider fees, and Hyperliquid rewards.',
};

export default function SweetWalletDashboardPage() {
  return <SweetWalletDashboardClient />;
}
