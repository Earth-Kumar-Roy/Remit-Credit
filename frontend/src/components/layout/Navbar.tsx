import React from 'react';
import {
  Wallet,
  LogOut,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Ban,
  LayoutDashboard,
  Landmark,
  History,
  UserCheck,
  Activity,
  Home,
  Send,
} from 'lucide-react';
import { STELLAR_CONFIG, getExplorerContractUrl } from '@/config/stellar';
import { AppPage, useWallet } from '@/context/WalletContext';
import { KycStanding } from '@/hooks/useKycStatus';
import { formatUsdc, shortenAddress } from '@/utils/stroops';

interface NavbarProps {
  usdcBalance: bigint;
  kycStatus: KycStanding;
  isRefreshing: boolean;
  onRefresh: () => void;
}

const NAV_ITEMS: { id: AppPage; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'landing', label: 'Overview', icon: Home },
  { id: 'remit', label: 'Send Remittance', icon: Send },
  { id: 'dashboard', label: 'Credit Vault', icon: LayoutDashboard },
  { id: 'pool', label: 'Liquidity Pool', icon: Landmark },
  { id: 'history', label: 'History', icon: History },
  { id: 'kyc', label: 'SEP-12 KYC', icon: UserCheck },
  { id: 'status', label: 'Protocol', icon: Activity },
];

export const Navbar: React.FC<NavbarProps> = ({
  usdcBalance,
  kycStatus,
  isRefreshing,
  onRefresh,
}) => {
  const {
    address,
    isConnecting,
    networkError,
    activePage,
    setActivePage,
    connect,
    disconnect,
  } = useWallet();

  return (
    <header className="sticky top-0 z-40 border-b-2 border-[#1d2a1e] bg-[#f7f1de]/95 text-[#1d2a1e] backdrop-blur-md">
      <div className="mx-auto flex flex-nowrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        {/* Brand Logo & Contract Link */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setActivePage('landing')}
            className="flex items-center gap-2.5 text-left transition hover:opacity-90"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 border-[#1d2a1e] bg-black p-1 shadow-[2px_2px_0_#1d2a1e]">
              <img
                src="/Logo.png"
                alt="RemitCredit Logo"
                className="h-full w-full object-contain brightness-110 contrast-115 saturate-125"
              />
            </div>
            <div className="whitespace-nowrap">
              <div className="flex items-center gap-1.5">
                <span className="font-serif text-base font-black tracking-tight text-[#1d2a1e]">
                  RemitCredit
                </span>
                <span className="rounded-full border border-[#8a5a17] bg-[#fff3c4] px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#8a5a17]">
                  {STELLAR_CONFIG.network}
                </span>
              </div>
              <a
                href={getExplorerContractUrl()}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="block font-mono text-[10px] font-bold text-[#4a5a4a] transition hover:text-[#166534]"
              >
                {shortenAddress(STELLAR_CONFIG.remitContractId, 5, 4)} ↗
              </a>
            </div>
          </button>
        </div>

        {/* Multi-Page Navigation Pills (Forced Single-Line Without Horizontal Scrollbar Overflow) */}
        <nav className="flex shrink-0 items-center gap-1 rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-1 shadow-[3px_3px_0_#1d2a1e]">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                  isActive
                    ? 'bg-[#166534] text-white shadow-[1px_1px_0_#1d2a1e]'
                    : 'text-[#344433] hover:bg-[#eef5e9] hover:text-[#1d2a1e]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden lg:inline">{item.label}</span>
                {item.id === 'kyc' && address && kycStatus !== 'VERIFIED' && (
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      kycStatus === 'BANNED' ? 'bg-rose-600' : 'bg-[#f3c969] ring-1 ring-[#1d2a1e]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Wallet, KYC Badge & Balance Controls */}
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            title="Sync on-chain state"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-[#166534]' : ''}`}
            />
          </button>

          {address ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {/* KYC Status Pill */}
              <button
                type="button"
                onClick={() => setActivePage('kyc')}
                title="View SEP-12 KYC verification status"
                className={`hidden shrink-0 items-center gap-1 rounded-lg border-2 border-[#1d2a1e] px-2.5 py-1 text-[11px] font-black shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 md:inline-flex ${
                  kycStatus === 'VERIFIED'
                    ? 'bg-[#dff2d6] text-[#166534]'
                    : kycStatus === 'BANNED'
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-[#fff3c4] text-[#8a5a17]'
                }`}
              >
                {kycStatus === 'VERIFIED' ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#166534]" />
                    <span>KYC Verified</span>
                  </>
                ) : kycStatus === 'BANNED' ? (
                  <>
                    <Ban className="h-3.5 w-3.5 shrink-0 text-rose-700" />
                    <span>Banned</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#8a5a17]" />
                    <span>Verify KYC</span>
                  </>
                )}
              </button>

              {/* Compact Single-Line Wallet USDC Balance */}
              <div className="hidden shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] px-2.5 py-1 font-mono text-[11px] font-bold shadow-[2px_2px_0_#1d2a1e] sm:inline-flex">
                <span className="text-[#5a6a5a]">BAL:</span>
                <span className="tabular-nums font-black text-[#166534]">
                  {formatUsdc(usdcBalance)} USDC
                </span>
              </div>

              {/* Connected Address Chip */}
              <div className="flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#1d2a1e] bg-[#eef5e9] px-2.5 py-1 text-xs font-black text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e]">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#166534]" />
                <span className="font-mono text-[11px]">{shortenAddress(address, 4, 4)}</span>
                <button
                  type="button"
                  onClick={disconnect}
                  title="Disconnect wallet"
                  className="rounded p-0.5 text-[#344433] transition hover:bg-[#d8ead0] hover:text-[#1d2a1e]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={connect}
              disabled={isConnecting}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-1.5 text-xs font-black text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:opacity-60"
            >
              <Wallet className="h-3.5 w-3.5 shrink-0" />
              <span>{isConnecting ? 'Connecting...' : 'Connect Freighter'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Network / Wallet Alert Banner */}
      {networkError && (
        <div className="border-t-2 border-[#1d2a1e] bg-[#ffe4d6] px-4 py-2 text-xs font-bold text-[#7f1d1d]">
          <div className="mx-auto flex max-w-7xl items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" />
            <span>{networkError}</span>
          </div>
        </div>
      )}
    </header>
  );
};
