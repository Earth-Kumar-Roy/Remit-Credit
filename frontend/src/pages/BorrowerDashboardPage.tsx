import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cpu,
  History,
  Landmark,
  Layers,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { BorrowModal } from '@/components/borrower/BorrowModal';
import { CreditScoreGauge } from '@/components/borrower/CreditScoreGauge';
import { VaultCard } from '@/components/borrower/VaultCard';
import { getExplorerContractUrl, STELLAR_CONFIG } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import {
  ActiveLoanData,
  BorrowerProfileData,
  PoolStatsData,
  ProtocolConfigData,
} from '@/hooks/useBorrowerProfile';
import { KycStanding } from '@/hooks/useKycStatus';
import { formatBps, formatUnixToIST, formatUsdc } from '@/utils/stroops';

interface BorrowerDashboardPageProps {
  profile: BorrowerProfileData;
  activeLoan: ActiveLoanData | null;
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
  usdcBalance: bigint;
  lpDeposit?: bigint;
  lpShares?: bigint;
  kycStatus: KycStanding;
  keeperOnline: boolean;
  onRefreshAll: () => Promise<void>;
}

interface DroppingHeadingProps {
  lines: string[];
  className?: string;
  wordClassName?: string;
  as?: 'h1' | 'h2' | 'h3';
}

const DroppingHeading: React.FC<DroppingHeadingProps> = ({
  lines,
  className = '',
  wordClassName = '',
  as: Tag = 'h2',
}) => {
  const ref = useRef<HTMLHeadingElement | null>(null);
  const wasVisible = useRef(false);
  const [animKey, setAnimKey] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting ?? false;
        if (visible && !wasVisible.current) setAnimKey((k) => k + 1);
        wasVisible.current = visible;
      },
      { threshold: 0.25 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  let globalIndex = 0;

  return (
    <Tag ref={ref} key={animKey} className={className} aria-label={lines.join(' ')}>
      {lines.map((line, lineIdx) => (
        <span key={lineIdx} className="block">
          {line.split(' ').map((word, wordIdx) => {
            const delay = globalIndex * 0.14;
            globalIndex += 1;
            return (
              <span
                key={`${lineIdx}-${wordIdx}`}
                className={`rc-word mr-[0.24em] ${wordClassName}`}
                style={{ animationDelay: `${delay}s` }}
              >
                {word}
              </span>
            );
          })}
        </span>
      ))}
    </Tag>
  );
};

export const BorrowerDashboardPage: React.FC<BorrowerDashboardPageProps> = ({
  profile,
  activeLoan,
  poolStats,
  config,
  usdcBalance,
  lpDeposit = 0n,
  lpShares = 0n,
  kycStatus,
  keeperOnline,
  onRefreshAll,
}) => {
  const { address, setActivePage } = useWallet();
  const [modalState, setModalState] = useState<{
    mode: 'borrow' | 'repay' | null;
    prefillFullRepay: boolean;
  }>({ mode: null, prefillFullRepay: false });

  const shortContractId =
    STELLAR_CONFIG.remitContractId.length > 12
      ? `${STELLAR_CONFIG.remitContractId.slice(0, 6)}...${STELLAR_CONFIG.remitContractId.slice(-6)}`
      : STELLAR_CONFIG.remitContractId;

  const effectiveMaxBorrow =
    profile.maxCreditLimit < poolStats.availableLiquidity
      ? profile.maxCreditLimit
      : poolStats.availableLiquidity;

  const utilizationPct =
    poolStats.totalLiquidity > 0n
      ? Number((poolStats.totalLent * 100n) / poolStats.totalLiquidity)
      : 0;

  return (
    <div className="rc-human space-y-8 pb-12 text-[#1d2a1e]">
      <style>{`
        .rc-human{font-family: Georgia,'Times New Roman',serif}
        .rc-sans{font-family: ui-sans-serif,system-ui,sans-serif}
        .rc-hand{font-family:'Segoe Print','Bradley Hand','Comic Sans MS',cursive}
        .rc-paper{background:#f7f1de;background-image:radial-gradient(#1d2a1e12 1px,transparent 1px);background-size:22px 22px}
        .rc-ledger{background:repeating-linear-gradient(#fffdf4 0,#fffdf4 31px,#cbd5c8 31px,#fffdf4 32px)}
        .rc-tape{position:relative}.rc-tape:before{content:'';position:absolute;top:-11px;left:50%;transform:translateX(-50%) rotate(-3deg);width:92px;height:24px;background:#d9c98a99;border-left:1px dashed #a99a5a;border-right:1px dashed #a99a5a}
        .rc-stamp{border:2.5px solid #166534;color:#166534;border-radius:9999px;transform:rotate(-8deg)}
        @keyframes rc-word{0%{transform:translateY(-42px) rotate(-6deg);opacity:0}25%{opacity:1}100%{transform:translateY(0) rotate(0deg);opacity:1}}
        .rc-word{display:inline-block;opacity:0;animation:rc-word 1.2s cubic-bezier(.2,.9,.3,1.2) forwards}
      `}</style>

      {/* Architectural Paper Vault Header */}
      <section className="rc-paper relative overflow-hidden rounded-[28px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-3">
          <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
            ⌜ SEC_03 // BORROWER_CREDIT_VAULT ⌝
          </span>
          <span className="rc-stamp px-2.5 py-0.5 font-mono text-[10px] font-black">
            0% COLLATERAL ✓
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="rc-sans flex flex-wrap items-center gap-2 text-[11px] font-black uppercase tracking-widest">
              <span className="text-[#8a5a17]">◈ UNDERCOLLATERALIZED CREDIT ENGINE</span>
              <span className="text-[#5a6a5a]">//</span>
              <span className="text-[#166534]">50% ROLLING 8-INFLOW LTV</span>
            </div>
            <DroppingHeading
              as="h1"
              lines={['Borrower Credit Vault & Cash-Flow Underwriting']}
              className="text-2xl font-black tracking-tight text-[#1d2a1e] sm:text-4xl"
            />
            <p className="max-w-2xl text-xs leading-relaxed text-[#344433] sm:text-sm">
              Draw instant USDC liquidity with{' '}
              <span className="font-bold text-[#166534]">0% upfront crypto collateral</span>,
              backed by your verified SEP-31 remittance stream and settled automatically via the{' '}
              <span className="font-bold text-[#8a5a17]">
                {formatBps(config.waterfallSplitBps)}
              </span>{' '}
              repayment waterfall.
            </p>
          </div>

          <div className="rc-sans flex flex-wrap items-center gap-2.5 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] px-3 py-1 font-bold shadow-[2px_2px_0_#1d2a1e] ${
                keeperOnline
                  ? 'bg-[#dff2d6] text-[#166534]'
                  : 'bg-[#fff3c4] text-[#8a5a17]'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  keeperOnline ? 'animate-pulse bg-[#166534]' : 'bg-[#8a5a17]'
                }`}
              />
              {keeperOnline ? 'KEEPER_SYNC: ONLINE' : 'KEEPER_SYNC: STANDBY'}
            </span>

            <a
              href={getExplorerContractUrl()}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border-2 border-[#1d2a1e] bg-white px-3 py-1 font-mono font-bold text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:text-[#166534]"
            >
              <Cpu className="h-3.5 w-3.5 text-[#166534]" />
              <span>{shortContractId}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        {/* 4 Tactonic Ledger Telemetry Slabs */}
        <div className="mt-6 grid grid-cols-2 gap-3.5 border-t-2 border-dashed border-[#1d2a1e]/30 pt-5 lg:grid-cols-4">
          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-3.5 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#5a6a5a]">
              <span>[01] WALLET USDC</span>
              <span className="text-[#166534]">+</span>
            </div>
            <div className="tabular-nums mt-1 text-xl font-black text-[#1d2a1e]">
              ${formatUsdc(usdcBalance)}
            </div>
            <div className="rc-sans mt-0.5 text-[10px] font-bold text-[#5a6a5a]">LIQUID BALANCE</div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] p-3.5 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#166534]">
              <span>[02] DRAWABLE LIMIT</span>
              <span>+</span>
            </div>
            <div className="tabular-nums mt-1 text-xl font-black text-[#166534]">
              ${formatUsdc(effectiveMaxBorrow)}
            </div>
            <div className="rc-sans mt-0.5 text-[10px] font-black text-[#8a5a17]">
              TIER {profile.creditTier} · 50% AVG LTV
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-3.5 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#8a5a17]">
              <span>[03] ROLLING 8-AVG</span>
              <span>+</span>
            </div>
            <div className="tabular-nums mt-1 text-xl font-black text-[#1d2a1e]">
              ${formatUsdc(profile.avgCycleAmount)}
            </div>
            <div className="rc-sans mt-0.5 text-[10px] font-bold text-[#4a5a4a]">
              {profile.remittanceCycles} VERIFIED CYCLES
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-3.5 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#166534]">
              <span>[04] POOL LIQUIDITY</span>
              <span>+</span>
            </div>
            <div className="tabular-nums mt-1 text-xl font-black text-[#1d2a1e]">
              ${formatUsdc(poolStats.availableLiquidity)}
            </div>
            <div className="rc-sans mt-0.5 text-[10px] font-bold text-[#4a5a4a]">
              UTILIZATION: {utilizationPct}%
            </div>
          </div>
        </div>
      </section>

      {/* Primary Underwriting & Credit Vault Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <CreditScoreGauge profile={profile} config={config} />
        </div>
        <div className="lg:col-span-7">
          <VaultCard
            isConnected={Boolean(address)}
            profile={profile}
            activeLoan={activeLoan}
            poolStats={poolStats}
            config={config}
            kycStatus={kycStatus}
            lpShares={lpShares}
            lpDeposit={lpDeposit}
            onOpenBorrow={() => {
              if (kycStatus !== 'VERIFIED') {
                setActivePage('kyc');
                return;
              }
              setModalState({ mode: 'borrow', prefillFullRepay: false });
            }}
            onOpenRepay={(payFull = false) =>
              setModalState({ mode: 'repay', prefillFullRepay: payFull })
            }
            onRehabilitated={onRefreshAll}
          />
        </div>
      </div>

      {/* Borrower Underwriting Rules & Quick Route Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Active Underwriting Telemetry */}
        <div className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-dashed border-[#1d2a1e]/30 pb-3.5">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-[#8a5a17]" />
              <DroppingHeading
                as="h3"
                lines={['On-Chain Underwriting & Waterfall Mechanics']}
                className="text-base font-black text-[#1d2a1e]"
              />
            </div>
            <span className="rc-sans rounded-full border border-[#166534] bg-[#dff2d6] px-2.5 py-0.5 text-[10px] font-black text-[#166534]">
              SOROBAN_V3_RULES
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-3.5">
              <div className="rc-sans flex items-center gap-1.5 text-[10px] font-black uppercase text-[#166534]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                On-Time Waterfall ({formatBps(config.waterfallSplitBps)})
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#344433]">
                Incoming remittances before{' '}
                <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">due_at</code>{' '}
                route{' '}
                <strong className="text-[#1d2a1e]">{formatBps(config.waterfallSplitBps)}</strong>{' '}
                of total debt to the pool and forward the rest directly to your wallet.
              </p>
            </div>

            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-3.5">
              <div className="rc-sans flex items-center gap-1.5 text-[10px] font-black uppercase text-[#8a5a17]">
                <Clock className="h-3.5 w-3.5" />
                Overdue Sweep &amp; 6-Strike Guard
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#344433]">
                Overdue remittances sweep <strong className="text-[#1d2a1e]">100%</strong> of
                remaining debt. Each missed 30-day period adds +{formatBps(config.loanFeeBps)} up
                to 6 strikes.
              </p>
            </div>

            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-3.5">
              <div className="rc-sans flex items-center gap-1.5 text-[10px] font-black uppercase text-[#166534]">
                <Sparkles className="h-3.5 w-3.5" />
                4-Tier Progressive Caps
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#344433]">
                T1 <strong className="text-[#1d2a1e]">${formatUsdc(config.tier1Cap, 0)}</strong> ·
                T2 <strong className="text-[#1d2a1e]">${formatUsdc(config.tier2Cap, 0)}</strong> ·
                T3 <strong className="text-[#1d2a1e]">${formatUsdc(config.tier3Cap, 0)}</strong> ·
                T4 <strong className="text-[#166534]">${formatUsdc(config.tier4Cap, 0)}</strong>{' '}
                capped at 50% of rolling 8-inflow average.
              </p>
            </div>

            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-3.5">
              <div className="rc-sans flex items-center gap-1.5 text-[10px] font-black uppercase text-[#8a5a17]">
                <CalendarClock className="h-3.5 w-3.5" />
                Last Remittance &amp; Repayment
              </div>
              <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-[#344433]">
                Inflow:{' '}
                <span className="font-bold text-[#1d2a1e]">
                  {profile.lastRemittanceTs > 0n
                    ? formatUnixToIST(profile.lastRemittanceTs)
                    : 'No inflows yet'}
                </span>
                <br />
                Repaid:{' '}
                <span className="font-bold text-[#166534]">
                  {profile.lastRepaidTs > 0n
                    ? formatUnixToIST(profile.lastRepaidTs)
                    : `${profile.loansRepaidCount} loans closed`}
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Right: Dedicated Navigation Shortcuts to Send Remittance, History & LP Pool */}
        <div className="rc-paper flex flex-col justify-between rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] lg:col-span-5">
          <div>
            <div className="flex items-center justify-between border-b-2 border-dashed border-[#1d2a1e]/30 pb-3.5">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#166534]" />
                <h3 className="rc-sans text-sm font-black uppercase tracking-wider text-[#1d2a1e]">
                  Protocol Modules
                </h3>
              </div>
              <span className="font-mono text-[10px] font-bold text-[#5a6a5a]">DIRECT_ROUTES</span>
            </div>

            <div className="mt-4 space-y-3">
              <button
                type="button"
                onClick={() => setActivePage('remit')}
                className="group flex w-full items-center justify-between rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-3.5 text-left shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:bg-[#fff3c4]"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1d2a1e] bg-[#fff3c4] text-[#8a5a17]">
                    <Send className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="rc-sans text-xs font-black text-[#1d2a1e]">
                      Send Cross-Border Remittance
                    </div>
                    <div className="text-[11px] text-[#4a5a4a]">
                      Trigger SEP-31 wire or atomic USDC transfer
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#1d2a1e] transition group-hover:translate-x-0.5" />
              </button>

              <button
                type="button"
                onClick={() => setActivePage('history')}
                className="group flex w-full items-center justify-between rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-3.5 text-left shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:bg-[#eef5e9]"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1d2a1e] bg-[#eef5e9] text-[#166534]">
                    <History className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="rc-sans text-xs font-black text-[#1d2a1e]">
                      Account Ledger &amp; Waterfall History
                    </div>
                    <div className="text-[11px] text-[#4a5a4a]">
                      Audit IST receipts, splits &amp; CSV exports
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#1d2a1e] transition group-hover:translate-x-0.5" />
              </button>

              <button
                type="button"
                onClick={() => setActivePage('pool')}
                className="group flex w-full items-center justify-between rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-3.5 text-left shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:bg-[#dff2d6]"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#1d2a1e] bg-[#dff2d6] text-[#166534]">
                    <Landmark className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="rc-sans text-xs font-black text-[#1d2a1e]">
                      USDC Liquidity Pool &amp; Backstop
                    </div>
                    <div className="text-[11px] text-[#4a5a4a]">
                      Inspect TVL, LP yield &amp; First-Loss Reserve
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#1d2a1e] transition group-hover:translate-x-0.5" />
              </button>
            </div>
          </div>

          <div className="rc-sans mt-4 flex items-center justify-between border-t-2 border-dashed border-[#1d2a1e]/30 pt-3 text-[10px] font-black text-[#4a5a4a]">
            <span className="inline-flex items-center gap-1 text-[#166534]">
              <ShieldCheck className="h-3.5 w-3.5" />
              SEP-12 / SEP-31 VERIFIED
            </span>
            <span className="inline-flex items-center gap-1 text-[#8a5a17]">
              <Activity className="h-3.5 w-3.5" />
              0% COLLATERAL VAULT
            </span>
          </div>
        </div>
      </div>

      {/* Borrow / Direct Repayment Modal */}
      <BorrowModal
        isOpen={modalState.mode !== null}
        mode={modalState.mode || 'borrow'}
        prefillFullRepay={modalState.prefillFullRepay}
        profile={profile}
        activeLoan={activeLoan}
        poolStats={poolStats}
        config={config}
        usdcBalance={usdcBalance}
        onClose={() => setModalState({ mode: null, prefillFullRepay: false })}
        onSuccess={onRefreshAll}
      />
    </div>
  );
};