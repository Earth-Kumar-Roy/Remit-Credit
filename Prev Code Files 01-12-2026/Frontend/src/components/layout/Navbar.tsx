import React, { useEffect, useState } from 'react';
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
  Menu,
  X,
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

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Close mobile sidebar on Escape key and lock background scroll while open
  useEffect(() => {
    if (!isMobileMenuOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileMenuOpen(false);
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobileMenuOpen]);

  const handleNavigate = (page: AppPage) => {
    setActivePage(page);
    setIsMobileMenuOpen(false);
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b-2 border-[#1d2a1e] bg-[#f7f1de]/95 text-[#1d2a1e] backdrop-blur-md">
        <div className="mx-auto flex items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          {/* Brand Logo & Contract Link (Visible on both Mobile & Desktop) */}
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleNavigate('landing')}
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

          {/* Mobile Hamburger Trigger (3 Lines — Shown ONLY on < lg screens) */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={isMobileMenuOpen}
            className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition active:translate-y-0.5 lg:hidden"
          >
            <Menu className="h-5 w-5 stroke-[2.5]" />
            {address && kycStatus !== 'VERIFIED' && (
              <span
                className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-[#1d2a1e] ${
                  kycStatus === 'BANNED' ? 'bg-rose-600' : 'bg-[#f3c969]'
                }`}
              />
            )}
          </button>

          {/* Desktop Multi-Page Navigation Pills (Hidden on Mobile, Single-Line on Desktop) */}
          <nav className="hidden shrink-0 items-center gap-1 rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-1 shadow-[3px_3px_0_#1d2a1e] lg:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                    isActive
                      ? 'bg-[#166534] text-white shadow-[1px_1px_0_#1d2a1e]'
                      : 'text-[#344433] hover:bg-[#eef5e9] hover:text-[#1d2a1e]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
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

          {/* Desktop Wallet, KYC Badge & Balance Controls (Hidden on Mobile) */}
          <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap lg:flex">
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
                  onClick={() => handleNavigate('kyc')}
                  title="View SEP-12 KYC verification status"
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg border-2 border-[#1d2a1e] px-2.5 py-1 text-[11px] font-black shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 ${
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
                <div className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] px-2.5 py-1 font-mono text-[11px] font-bold shadow-[2px_2px_0_#1d2a1e]">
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

      {/* Mobile Slide-Over Sidebar Drawer */}
      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-[#1d2a1e]/60 backdrop-blur-xs transition-opacity"
            onClick={() => setIsMobileMenuOpen(false)}
          />

          {/* Tactile Editorial Paper Drawer */}
          <aside className="fixed inset-y-0 right-0 flex w-[84%] max-w-xs flex-col border-l-2 border-[#1d2a1e] bg-[#f7f1de] text-[#1d2a1e] shadow-[-6px_0_0_#1d2a1e]">
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b-2 border-[#1d2a1e] bg-[#fffdf4] px-4 py-3">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg border-2 border-[#1d2a1e] bg-black p-1">
                  <img
                    src="/Logo.png"
                    alt="RemitCredit"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div>
                  <div className="font-serif text-sm font-black leading-none text-[#1d2a1e]">
                    RemitCredit
                  </div>
                  <span className="font-mono text-[10px] font-bold uppercase text-[#8a5a17]">
                    {STELLAR_CONFIG.network}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[#1d2a1e] bg-[#f7f1de] text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] active:translate-y-0.5"
              >
                <X className="h-4 w-4 stroke-[2.5]" />
              </button>
            </div>

            {/* Scrollable Drawer Body */}
            <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
              {/* Wallet & Balance Card */}
              <div className="space-y-2.5 rounded-2xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-3.5 shadow-[3px_3px_0_#1d2a1e]">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-black uppercase tracking-wider text-[#5a6a5a]">
                    Wallet &amp; Ledger Sync
                  </span>
                  <button
                    type="button"
                    onClick={onRefresh}
                    disabled={isRefreshing}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1d2a1e] bg-[#f7f1de] px-2 py-1 text-[11px] font-bold text-[#1d2a1e] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isRefreshing ? 'animate-spin text-[#166534]' : ''}`}
                    />
                    <span>Sync</span>
                  </button>
                </div>

                {address ? (
                  <>
                    <div className="flex items-center justify-between rounded-xl border border-[#1d2a1e]/30 bg-[#eef5e9] px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#166534]" />
                        <span className="font-mono text-xs font-black text-[#1d2a1e]">
                          {shortenAddress(address, 6, 5)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          disconnect();
                          setIsMobileMenuOpen(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#1d2a1e]/30 bg-white px-2 py-0.5 text-[11px] font-bold text-rose-800 hover:bg-rose-50"
                      >
                        <LogOut className="h-3 w-3" />
                        <span>Exit</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between rounded-xl border border-[#1d2a1e]/30 bg-[#f7f1de] px-3 py-2 font-mono text-xs">
                      <span className="font-bold text-[#5a6a5a]">USDC Balance</span>
                      <span className="tabular-nums font-black text-[#166534]">
                        {formatUsdc(usdcBalance)} USDC
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleNavigate('kyc')}
                      className={`flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-[#1d2a1e] px-3 py-2 text-xs font-black shadow-[2px_2px_0_#1d2a1e] ${
                        kycStatus === 'VERIFIED'
                          ? 'bg-[#dff2d6] text-[#166534]'
                          : kycStatus === 'BANNED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-[#fff3c4] text-[#8a5a17]'
                      }`}
                    >
                      {kycStatus === 'VERIFIED' ? (
                        <>
                          <ShieldCheck className="h-4 w-4 text-[#166534]" />
                          <span>SEP-12 KYC Verified</span>
                        </>
                      ) : kycStatus === 'BANNED' ? (
                        <>
                          <Ban className="h-4 w-4 text-rose-700" />
                          <span>Account Suspended</span>
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="h-4 w-4 text-[#8a5a17]" />
                          <span>Complete SEP-12 KYC</span>
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      connect();
                      setIsMobileMenuOpen(false);
                    }}
                    disabled={isConnecting}
                    className="flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-2.5 text-xs font-black text-white shadow-[3px_3px_0_#1d2a1e] disabled:opacity-60"
                  >
                    <Wallet className="h-4 w-4" />
                    <span>{isConnecting ? 'Connecting...' : 'Connect Freighter'}</span>
                  </button>
                )}
              </div>

              {/* Navigation Links */}
              <div className="space-y-1.5">
                <div className="px-1 font-mono text-[10px] font-black uppercase tracking-wider text-[#5a6a5a]">
                  Protocol Pages
                </div>
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`flex w-full items-center justify-between rounded-xl border-2 px-3.5 py-2.5 text-sm font-bold transition ${
                        isActive
                          ? 'border-[#1d2a1e] bg-[#166534] text-white shadow-[3px_3px_0_#1d2a1e]'
                          : 'border-transparent bg-[#fffdf4]/80 text-[#1d2a1e] hover:border-[#1d2a1e]/40 hover:bg-[#eef5e9]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </span>
                      {item.id === 'kyc' && address && kycStatus !== 'VERIFIED' && (
                        <span
                          className={`h-2.5 w-2.5 rounded-full border border-[#1d2a1e] ${
                            kycStatus === 'BANNED' ? 'bg-rose-600' : 'bg-[#f3c969]'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Drawer Footer Contract Link */}
            <div className="border-t-2 border-dashed border-[#1d2a1e]/30 bg-[#fffdf4] px-4 py-3">
              <a
                href={getExplorerContractUrl()}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between font-mono text-[11px] font-bold text-[#4a5a4a] hover:text-[#166534]"
              >
                <span>Soroban Contract</span>
                <span>{shortenAddress(STELLAR_CONFIG.remitContractId, 6, 5)} ↗</span>
              </a>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};