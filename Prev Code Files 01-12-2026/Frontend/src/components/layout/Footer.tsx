import React from 'react';
import { ExternalLink } from 'lucide-react';
import { STELLAR_CONFIG, getExplorerContractUrl } from '@/config/stellar';
import { AppPage, useWallet } from '@/context/WalletContext';
import { shortenAddress } from '@/utils/stroops';

interface FooterProps {
  keeperOnline: boolean;
}

const FOOTER_LINKS: { id: AppPage; label: string }[] = [
  { id: 'landing', label: 'Overview' },
  { id: 'remit', label: 'Send Remittance' },
  { id: 'dashboard', label: 'Credit Vault' },
  { id: 'pool', label: 'Liquidity Pool' },
  { id: 'history', label: 'Account History' },
  { id: 'kyc', label: 'SEP-12 KYC' },
  { id: 'status', label: 'Protocol Status' },
];

export const Footer: React.FC<FooterProps> = ({ keeperOnline }) => {
  const { setActivePage } = useWallet();

  return (
    <footer className="mt-auto border-t-2 border-[#1d2a1e] bg-[#f7f1de] text-[#1d2a1e]">
      <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-4 py-8 sm:px-6 lg:flex-row lg:items-center lg:px-8">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg border-2 border-[#1d2a1e] bg-black p-1 shadow-[2px_2px_0_#1d2a1e]">
              <img
                src="/Logo.png"
                alt="RemitCredit Logo"
                className="h-full w-full object-contain brightness-110 contrast-115 saturate-125"
              />
            </div>
            <span className="font-serif text-base font-black text-[#1d2a1e]">
              RemitCredit Protocol
            </span>
            <span className="rounded-full border border-[#166534] bg-[#dff2d6] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#166534]">
              Soroban v3 · SEP-12 / SEP-31
            </span>
          </div>
          <p className="text-xs font-medium text-[#4a5a4a]">
            Undercollateralized cross-border remittance credit lines on Stellar Testnet.
          </p>
        </div>

        {/* Navigation Links */}
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-bold text-[#344433]">
          {FOOTER_LINKS.map((link) => (
            <button
              key={link.id}
              type="button"
              onClick={() => setActivePage(link.id)}
              className="underline-offset-4 transition hover:text-[#166534] hover:underline"
            >
              {link.label}
            </button>
          ))}
        </div>

        {/* Contract & Keeper Status */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <a
            href={getExplorerContractUrl(STELLAR_CONFIG.remitContractId)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[#1d2a1e]/60 bg-[#fffdf4] px-2.5 py-1 font-mono font-bold text-[#1d2a1e] transition hover:border-[#166534] hover:text-[#166534]"
          >
            {shortenAddress(STELLAR_CONFIG.remitContractId, 6, 5)}
            <ExternalLink className="h-3 w-3" />
          </a>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] px-3 py-1 font-mono text-[11px] font-black shadow-[2px_2px_0_#1d2a1e] ${
              keeperOnline
                ? 'bg-[#dff2d6] text-[#166534]'
                : 'bg-[#ffe4d6] text-[#8a5a17]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                keeperOnline ? 'bg-[#166534]' : 'bg-rose-600'
              }`}
            />
            {keeperOnline ? 'Keeper Synced' : 'Keeper Offline'}
          </span>
        </div>
      </div>
    </footer>
  );
};