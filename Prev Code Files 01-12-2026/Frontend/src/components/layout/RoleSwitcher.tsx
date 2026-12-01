import React from 'react';
import { ArrowDownLeft, Landmark, Radio } from 'lucide-react';
import { useWallet } from '@/context/WalletContext';

interface RoleSwitcherProps {
  keeperOnline: boolean;
}

export const RoleSwitcher: React.FC<RoleSwitcherProps> = ({ keeperOnline }) => {
  const { activeRole, setActiveRole, activePage, setActivePage } = useWallet();

  const handleSelectRole = (role: 'borrower' | 'lp') => {
    setActiveRole(role);
    setActivePage(role === 'borrower' ? 'dashboard' : 'pool');
  };

  return (
    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
      {/* Segmented Role & Page Switcher */}
      <div className="inline-flex rounded-2xl border-2 border-[#1d2a1e] bg-[#f7f1de] p-1 shadow-[4px_4px_0_#1d2a1e]">
        <button
          type="button"
          onClick={() => handleSelectRole('borrower')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider transition ${
            activePage === 'dashboard' || (activePage !== 'pool' && activeRole === 'borrower')
              ? 'bg-[#166534] text-white shadow-[2px_2px_0_#1d2a1e]'
              : 'text-[#344433] hover:bg-[#fffdf4] hover:text-[#1d2a1e]'
          }`}
        >
          <ArrowDownLeft className="h-4 w-4" />
          <span>Borrower &amp; Credit Vault</span>
        </button>

        <button
          type="button"
          onClick={() => handleSelectRole('lp')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider transition ${
            activePage === 'pool'
              ? 'bg-[#f3c969] text-[#1d2a1e] ring-1 ring-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e]'
              : 'text-[#344433] hover:bg-[#fffdf4] hover:text-[#1d2a1e]'
          }`}
        >
          <Landmark className="h-4 w-4" />
          <span>Liquidity Pool (LP)</span>
        </button>
      </div>

      {/* Relayer Status Pill */}
      <div className="inline-flex items-center gap-2 self-start rounded-full border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-1.5 font-mono text-xs font-bold text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e] sm:self-auto">
        <Radio
          className={`h-3.5 w-3.5 ${
            keeperOnline ? 'animate-pulse text-[#166534]' : 'text-rose-600'
          }`}
        />
        <span className="text-[#5a6a5a]">RELAYER:</span>
        <span className={keeperOnline ? 'font-black text-[#166534]' : 'font-black text-rose-700'}>
          {keeperOnline ? 'ONLINE' : 'OFFLINE'}
        </span>
      </div>
    </div>
  );
};