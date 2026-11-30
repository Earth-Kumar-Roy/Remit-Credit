import React from 'react';
import { ArrowRight, Ban, ShieldAlert } from 'lucide-react';
import { useWallet } from '@/context/WalletContext';
import { KycCustomerRecord, KycStanding } from '@/hooks/useKycStatus';

interface KycBannerProps {
  kycStatus: KycStanding;
  kycRecord?: KycCustomerRecord | null;
  onOpenQuickVerify?: () => void;
}

export const KycBanner: React.FC<KycBannerProps> = ({
  kycStatus,
  onOpenQuickVerify,
}) => {
  const { address, setActivePage } = useWallet();

  // Do not display any banner when wallet is disconnected or already SEP-12 verified
  if (!address || kycStatus === 'VERIFIED') return null;

  if (kycStatus === 'BANNED') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#1d2a1e] bg-[#ffe4d6] px-5 py-3.5 text-[#1d2a1e] shadow-[4px_4px_0_#1d2a1e]">
        <div className="flex items-center gap-3 text-xs font-medium">
          <Ban className="h-5 w-5 shrink-0 text-rose-700" />
          <span>
            <strong className="font-black text-rose-900">
              SEP-12 Account Suspended (6 Overdue Strikes):
            </strong>{' '}
            Remittances, borrowing, LP operations, and multi-wallet re-registration are blocked on
            this identity nullifier until rehabilitated (+50% cure penalty).
          </span>
        </div>
        <span className="rounded-full border border-rose-700 bg-white px-2.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wider text-rose-800">
          NULLIFIER_SUSPENDED
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#1d2a1e] bg-[#fff3c4] px-5 py-3.5 text-[#1d2a1e] shadow-[4px_4px_0_#1d2a1e]">
      <div className="flex items-center gap-3 text-xs font-medium">
        <ShieldAlert className="h-5 w-5 shrink-0 text-[#8a5a17]" />
        <span>
          <strong className="font-black text-[#8a5a17]">SEP-12 KYC Required:</strong> Complete your
          one-time salted ID binding (1 human = 1 wallet) to unlock cross-border remittances, 50%
          LTV instant USDC credit draws, and LP vault access.
        </span>
      </div>
      <button
        type="button"
        onClick={() => (onOpenQuickVerify ? onOpenQuickVerify() : setActivePage('kyc'))}
        className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-1.5 font-sans text-xs font-black uppercase tracking-wider text-white shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[3px_3px_0_#1d2a1e]"
      >
        <span>Verify Identity</span>
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};