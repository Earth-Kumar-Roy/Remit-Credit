import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Fingerprint,
  Landmark,
  RotateCw,
  ShieldCheck,
  Sliders,
  SplitSquareVertical,
  Terminal,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { getExplorerContractUrl, STELLAR_CONFIG } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import { PoolStatsData, ProtocolConfigData } from '@/hooks/useBorrowerProfile';
import { KycStanding } from '@/hooks/useKycStatus';
import { formatBps, formatUsdc } from '@/utils/stroops';
import { MintingModal } from '@/components/faucet/minting';

interface LandingPageProps {
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
  kycStatus: KycStanding;
  onRefreshAll?: () => Promise<void> | void;
}

interface DroppingHeadingProps {
  lines: string[];
  className?: string;
  wordClassName?: string;
  triggerKey?: number;
}

/**
 * Drops each word from above when scrolled into view (or when `triggerKey` increments).
 */
const DroppingHeading: React.FC<DroppingHeadingProps> = ({
  lines,
  className = '',
  wordClassName = '',
  triggerKey = 0,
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
        if (visible && !wasVisible.current) {
          setAnimKey((k) => k + 1);
        }
        wasVisible.current = visible;
      },
      { threshold: 0.25 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const combinedKey = `${animKey}-${triggerKey}`;
  let globalIndex = 0;

  return (
    <h2 ref={ref} key={combinedKey} className={className} aria-label={lines.join(' ')}>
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
    </h2>
  );
};

export const LandingPage: React.FC<LandingPageProps> = ({
  poolStats,
  config,
  kycStatus,
  onRefreshAll,
}) => {
  const { address, isConnecting, connect, setActivePage } = useWallet();
  const [simMonthlyInflow, setSimMonthlyInflow] = useState(400);
  const [simCycles, setSimCycles] = useState(6);
  const [simLoansRepaid, setSimLoansRepaid] = useState(1);
  const [dropKey, setDropKey] = useState(0);
  const heroRef = useRef<HTMLElement | null>(null);
  const wasHeroVisible = useRef(false);

  // Ledger page flip state (false = Page 1 Pool Ledger, true = Page 2 Infrastructure & Risk Sheet)
  const [pageTurned, setPageTurned] = useState(false);

  // Interactive crate state (false = Closed Crate, true = Opened Crate)
  const [crateOpen, setCrateOpen] = useState(false);

  // Hero tagline drops on initial load + whenever user scrolls back to hero
  useEffect(() => {
    const el = heroRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting ?? false;
        if (visible && !wasHeroVisible.current) setDropKey((k) => k + 1);
        wasHeroVisible.current = visible;
      },
      { threshold: 0.35 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const quoteWords = ['Verified', 'Cash', 'Flows.', 'Auditable', 'Credit.', 'Financial', 'Inclusion.'];

  const waterfallRepayRatio = Number(config.waterfallSplitBps || 4000) / 10_000;
  const waterfallDirectRatio = Math.max(0, 1 - waterfallRepayRatio);
  const simRepayAmount = simMonthlyInflow * waterfallRepayRatio;
  const simFamilyAmount = simMonthlyInflow * waterfallDirectRatio;

  const t1Cap = Number(config.tier1Cap) / 10_000_000 || 50;
  const t2Cap = Number(config.tier2Cap) / 10_000_000 || 100;
  const t3Cap = Number(config.tier3Cap) / 10_000_000 || 200;
  const t4Cap = Number(config.tier4Cap) / 10_000_000 || 400;

  let simTier = 0;
  let simTierLabel = 'TIER 0 [LOCKED · < 3 CYCLES]';
  let simHardCap = 0;

  if (simCycles >= config.minCyclesRequired) {
    if (simLoansRepaid >= 4 && simCycles >= 15 && simMonthlyInflow >= t4Cap) {
      simTier = 4;
      simTierLabel = 'TIER 4 [SOVEREIGN MAX]';
      simHardCap = t4Cap;
    } else if (simLoansRepaid >= 2 && simCycles >= 10 && simMonthlyInflow >= t3Cap) {
      simTier = 3;
      simTierLabel = 'TIER 3 [ESTABLISHED]';
      simHardCap = t3Cap;
    } else if (simLoansRepaid >= 1 && simCycles >= 6 && simMonthlyInflow >= t2Cap) {
      simTier = 2;
      simTierLabel = 'TIER 2 [VERIFIED STREAM]';
      simHardCap = t2Cap;
    } else {
      simTier = 1;
      simTierLabel = 'TIER 1 [UNLOCKED]';
      simHardCap = t1Cap;
    }
  }

  const simCreditLimit = simTier > 0 ? Math.min(simMonthlyInflow * 0.5, simHardCap) : 0;
  const borrowedLabel = formatUsdc(poolStats.totalLent, 0);
  const shortContractId =
    STELLAR_CONFIG.remitContractId.length > 12
      ? `${STELLAR_CONFIG.remitContractId.slice(0, 6)}...${STELLAR_CONFIG.remitContractId.slice(-6)}`
      : STELLAR_CONFIG.remitContractId;

  return (
    <div className="rc-human space-y-14 pb-14 text-[#1d2a1e]">
      <MintingModal onRefreshAll={onRefreshAll} />

      <style>{`
        .rc-human{font-family: Georgia,'Times New Roman',serif}
        .rc-sans{font-family: ui-sans-serif,system-ui,sans-serif}
        .rc-hand{font-family:'Segoe Print','Bradley Hand','Comic Sans MS',cursive}
        .rc-paper{background:#f7f1de;background-image:radial-gradient(#1d2a1e12 1px,transparent 1px);background-size:22px 22px}
        .rc-ledger{background:repeating-linear-gradient(#fffdf4 0,#fffdf4 31px,#cbd5c8 31px,#fffdf4 32px)}
        .rc-tape{position:relative}.rc-tape:before{content:'';position:absolute;top:-11px;left:50%;transform:translateX(-50%) rotate(-3deg);width:92px;height:24px;background:#d9c98a99;border-left:1px dashed #a99a5a;border-right:1px dashed #a99a5a}
        .rc-stamp{border:2.5px solid #166534;color:#166534;border-radius:9999px;transform:rotate(-8deg)}
        @keyframes rc-drop{0%{transform:translateY(-70px) rotate(-8deg);opacity:0}18%{opacity:1}70%{transform:translateY(118px) rotate(5deg);opacity:1}100%{transform:translateY(148px) rotate(3deg);opacity:0}}
        @keyframes rc-float{0%,100%{transform:translateY(0) rotate(-1deg)}50%{transform:translateY(-6px) rotate(1deg)}}
        .rc-drop{animation:rc-drop 2.6s ease-in forwards}.rc-float{animation:rc-float 5s ease-in-out infinite}
        .rc-range{accent-color:#166534}
        @keyframes rc-word{0%{transform:translateY(-42px) rotate(-6deg);opacity:0}25%{opacity:1}100%{transform:translateY(0) rotate(0deg);opacity:1}}
        .rc-word{display:inline-block;opacity:0;animation:rc-word 1.2s cubic-bezier(.2,.9,.3,1.2) forwards}
        @keyframes rc-underline{from{stroke-dashoffset:130}to{stroke-dashoffset:0}}
        .rc-underline{stroke-dasharray:130;animation:rc-underline 1.1s ease .9s forwards}

        /* Interactive 3D Book Page Flip */
        .rc-book-stage{perspective:1600px}
        .rc-sheet{transition:transform .65s cubic-bezier(.22,.85,.32,1), opacity .35s ease;transform-origin:left center}

        /* Interactive Crate Open / Close Transitions */
        .rc-crate-lid{
          transform-origin:top center;
          transition:transform .65s cubic-bezier(.22,.9,.32,1.15), box-shadow .5s ease;
        }
        .rc-crate-lid-closed{transform:perspective(750px) rotateX(0deg)}
        .rc-crate-lid-opened{transform:perspective(750px) rotateX(-118deg)}
        .rc-crate-content{
          transition:opacity .45s ease, transform .55s cubic-bezier(.22,.9,.32,1.1);
        }
      `}</style>

      {/* SECTION 00: ARCHITECTURAL HERO MONOLITH */}
      <section
        ref={heroRef}
        className="rc-paper relative overflow-hidden rounded-[28px] border-2 border-[#1d2a1e] shadow-[8px_8px_0_#1d2a1e]"
      >
        {/* Top Institutional Telemetry Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 px-5 py-4 sm:px-8">
          <div className="flex items-center gap-4">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-black p-2 shadow-[4px_4px_0_#1d2a1e] sm:h-24 sm:w-24">
              <img
                src="/Logo.png"
                alt="RemitCredit Emblem"
                className="h-full w-full object-contain brightness-110 contrast-115 saturate-125"
              />
            </div>
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-[#166534]/50 bg-[#d8ead0] px-3 py-0.5">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#166534]" />
                <span className="rc-sans text-[10px] font-black uppercase tracking-wider text-[#166534]">
                  SOROBAN V3 · SEP-12 &amp; SEP-31 NATIVE INFRASTRUCTURE
                </span>
              </div>
              <p className="rc-sans mt-1 text-2xl font-black tracking-tight sm:text-3xl">
                RemitCredit
              </p>
              <p className="rc-sans text-xs font-bold uppercase tracking-wider text-[#4a5a4a]">
                Cross-Border Cash-Flow Underwriting &amp; Credit Rail
              </p>
            </div>
          </div>
          <div className="rc-sans flex flex-wrap items-center gap-2 text-[11px] font-black uppercase tracking-widest">
            <span className="rounded-lg border border-[#1d2a1e]/30 bg-white px-2.5 py-1">
              NETWORK // {STELLAR_CONFIG.network}
            </span>
            <span className="rounded-lg border border-[#166534] bg-[#dff2d6] px-2.5 py-1 text-[#166534]">
              COLLATERAL: 0.00% CRYPTO
            </span>
          </div>
        </div>

        {/* Dropping Underwritten Credit Ticket */}
        <div
          className="pointer-events-none absolute right-6 top-28 z-10 hidden h-40 w-28 overflow-hidden sm:block"
          aria-hidden
        >
          <div
            key={dropKey}
            className="rc-drop absolute left-2 top-0 w-24 rounded-sm border-2 border-[#166534] bg-[#d8ead0] px-2 py-2 text-center shadow-[3px_3px_0_#1d2a1e]"
          >
            <p className="rc-sans text-[9px] font-black uppercase text-[#166534]">CREDIT LINE</p>
            <p className="rc-sans text-sm font-black">$ {simCreditLimit.toFixed(0)}</p>
            <p className="rc-sans text-[9px] font-bold">USDC · 50% LTV</p>
          </div>
          <p className="rc-sans absolute bottom-1 w-full text-center text-[9px] font-black uppercase text-[#5a6a5a]">
            ↓ SETTLED ↓
          </p>
        </div>

        <div className="grid lg:grid-cols-[1.18fr_.82fr]">
          {/* LEFT COLUMN — Bold Product Thesis */}
          <div className="rc-ledger relative px-5 py-8 sm:px-9 sm:py-10">
            <div className="rc-sans inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-[#8a5a17]">
              <span>◈ FINANCIAL INFRASTRUCTURE LAYER</span>
              <span>//</span>
              <span>BEHAVIORAL UNDERWRITING</span>
            </div>

            <h1
              key={dropKey}
              className="mt-3 text-[40px] font-black leading-[1.03] tracking-tight sm:text-6xl"
              aria-label="Verified Cash Flows. Auditable Credit. Financial Inclusion."
            >
              {quoteWords.map((w, i) => (
                <span
                  key={i}
                  className="rc-word mr-[0.22em] text-[#166534]"
                  style={{ animationDelay: `${i * 0.18}s` }}
                >
                  {w}
                </span>
              ))}
              <svg
                className="mt-1.5 block h-3 w-64 max-w-full"
                viewBox="0 0 220 10"
                preserveAspectRatio="none"
                aria-hidden
              >
                <path
                  className="rc-underline"
                  d="M3 7 Q60 2 110 6 T217 4"
                  fill="none"
                  stroke="#166534"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
              </svg>
            </h1>

            <div className="mt-4 rounded-xl border-l-4 border-[#166534] bg-[#eef5e9] px-4 py-3">
              <p className="rc-sans text-xs font-black uppercase tracking-wider text-[#166534]">
                Establishing Creditworthiness Through Verified Financial Behavior
              </p>
              <p className="mt-1 text-[15px] leading-relaxed text-[#1d2a1e]">
                We are building open financial infrastructure that allows remittance-dependent
                households to establish auditable creditworthiness through verified financial
                behavior—converting SEP-31 settlement velocity and cash-flow consistency into
                accessible USDC credit while household deliveries always settle first.
              </p>
            </div>

            <div className="mt-2 flex items-center gap-4">
              <button
                type="button"
                onClick={() => setDropKey((k) => k + 1)}
                className="rc-sans text-xs font-black uppercase tracking-wider text-[#166534] underline underline-offset-4 hover:text-[#1d2a1e]"
              >
                ↺ Replay Underwriting Drop
              </button>
            </div>

            {/* Primary Product Action CTAs */}
            <div className="mt-6 flex flex-wrap gap-3">
              {!address ? (
                <button
                  type="button"
                  onClick={connect}
                  disabled={isConnecting}
                  className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-6 py-3.5 text-xs font-black uppercase tracking-wider text-white shadow-[4px_4px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[5px_6px_0_#1d2a1e]"
                >
                  <Wallet className="h-4 w-4" />
                  <span>
                    {isConnecting ? 'Connecting Freighter…' : 'Launch App · Connect Freighter'}
                  </span>
                </button>
              ) : kycStatus !== 'VERIFIED' ? (
                <button
                  type="button"
                  onClick={() => setActivePage('kyc')}
                  className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-6 py-3.5 text-xs font-black uppercase tracking-wider text-white shadow-[4px_4px_0_#1d2a1e] transition hover:-translate-y-0.5"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Complete SEP-12 KYC</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActivePage('dashboard')}
                  className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-6 py-3.5 text-xs font-black uppercase tracking-wider text-white shadow-[4px_4px_0_#1d2a1e] transition hover:-translate-y-0.5"
                >
                  <span>Open Credit Vault</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setActivePage('remit')}
                className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-white px-5 py-3.5 text-xs font-black uppercase tracking-wider text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:bg-[#eef5e9]"
              >
                <span>SEP-31 Settlement Rail</span>
              </button>

              <button
                type="button"
                onClick={() => setActivePage('pool')}
                className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-5 py-3.5 text-xs font-black uppercase tracking-wider text-[#8a5a17] shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
              >
                <Landmark className="h-3.5 w-3.5" />
                <span>Supply Liquidity</span>
              </button>
            </div>

            <p className="rc-sans mt-5 text-[11px] font-bold uppercase tracking-wider text-[#5a6a5a]">
              ◈ Underwritten by verified payment velocity &amp; CoV cash-flow consistency · Zero
              static collateral locks
            </p>
          </div>

          {/* RIGHT COLUMN — Interactive 2-Page State Ledger */}
          <div className="rc-book-stage relative border-t-2 border-[#1d2a1e] bg-[#fffdf4] px-5 py-7 sm:px-7 lg:border-l-2 lg:border-t-0">
            <div className="flex items-center justify-between">
              <p className="rc-sans text-[11px] font-black uppercase tracking-widest">
                {pageTurned ? 'Page 02 · Risk & Protocol Specs' : 'Page 01 · Live Vault Telemetry'}
              </p>
              <span className="rc-stamp px-2 py-0.5 font-mono text-[10px] font-black">
                SOROBAN_V3 ✓
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setPageTurned((prev) => !prev)}
                className="rc-sans inline-flex items-center gap-1.5 rounded-full border border-[#1d2a1e] bg-[#f7f1de] px-3 py-1 text-xs font-bold text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5"
              >
                <RotateCw className="h-3 w-3" />
                <span>{pageTurned ? 'Flip to Live Telemetry' : 'Flip to Risk Specs'}</span>
              </button>
              <span className="rc-sans text-[10px] font-bold text-[#5a6a5a]">
                {pageTurned ? '2 / 2' : '1 / 2'}
              </span>
            </div>

            {!pageTurned ? (
              /* PAGE 01: Live Pool Telemetry */
              <div className="rc-sheet mt-4 space-y-3">
                <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-4 shadow-[3px_3px_0_#1d2a1e]">
                  <p className="rc-sans text-[10px] font-black uppercase tracking-wider text-[#166534]">
                    TOTAL LIQUIDITY VAULT TVL
                  </p>
                  <p className="tabular-nums mt-0.5 text-3xl font-black">
                    ${formatUsdc(poolStats.totalLiquidity, 0)} <span className="text-sm">USDC</span>
                  </p>
                  <p className="rc-sans mt-1 text-[11px] font-bold text-[#344433]">
                    Available idle capacity: ${formatUsdc(poolStats.availableLiquidity, 0)} USDC
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">ACTIVE DRAWS</p>
                    <p className="tabular-nums text-xl font-black">${borrowedLabel}</p>
                  </div>
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">4-TIER CAPS</p>
                    <p className="tabular-nums text-xl font-black">
                      ${formatUsdc(config.tier1Cap, 0)}–${formatUsdc(config.tier4Cap, 0)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">WATERFALL SPLIT</p>
                    <p className="tabular-nums text-xl font-black">
                      {formatBps(config.waterfallSplitBps)} /{' '}
                      {formatBps(10000 - config.waterfallSplitBps)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">UNDERWRITING</p>
                    <p className="text-lg font-black">50% · 8-Inflow</p>
                  </div>
                </div>
                <p className="rc-sans text-center text-[11px] font-bold text-[#5a6a5a]">
                  Real-time Soroban RPC state · Auditable on Stellar Expert
                </p>
              </div>
            ) : (
              /* PAGE 02: On-Chain Contract & Risk Seal */
              <div className="rc-sheet mt-4 space-y-3">
                <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-4 shadow-[3px_3px_0_#1d2a1e]">
                  <p className="rc-sans text-[10px] font-black uppercase tracking-wider text-[#8a5a17]">
                    SOROBAN INFRASTRUCTURE SEAL
                  </p>
                  <p className="mt-0.5 font-mono text-base font-black text-[#1d2a1e]">
                    {shortContractId}
                  </p>
                  <p className="rc-sans mt-1 text-[11px] font-bold text-[#5a6a5a]">
                    Immutable Rust bytecode on Stellar Testnet
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">CREDIT TENOR</p>
                    <p className="text-lg font-black">Fixed 30 Days</p>
                  </div>
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">RISK ENGINE</p>
                    <p className="text-lg font-black">CoV Volatility</p>
                  </div>
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">SYBIL GUARD</p>
                    <p className="text-lg font-black">SEP-12 SHA-256</p>
                  </div>
                  <div className="rounded-lg border border-dashed border-[#1d2a1e]/50 bg-white p-3 text-[#1d2a1e]">
                    <p className="rc-sans text-[10px] font-black text-[#5a6a5a]">STRIKE ENGINE</p>
                    <p className="text-lg font-black">6 Strikes (+50%)</p>
                  </div>
                </div>
                <p className="rc-sans text-center text-[11px] font-bold text-[#5a6a5a]">
                  Flip back to Page 01 to inspect live liquidity metrics
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* TESTNET SETUP & CLI FUNDING BANNER */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] bg-[#fff3c4] p-5 shadow-[6px_6px_0_#1d2a1e] sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-[#1d2a1e] bg-white p-2.5 shadow-[2px_2px_0_#1d2a1e]">
              <Terminal className="h-6 w-6 text-[#8a5a17]" />
            </div>
            <div>
              <div className="rc-sans inline-flex items-center gap-1.5 rounded-full border border-[#8a5a17] bg-white px-2.5 py-0.5 text-[10px] font-black uppercase text-[#8a5a17]">
                ⚠️ TESTNET ENVIRONMENT · MINT TEST USDC FIRST
              </div>
              <h2 className="mt-1 text-xl font-black text-[#1d2a1e]">
                New Wallets Initialize at 0.00 USDC — Fund Testnet USDC via Soroban CLI
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#344433] sm:text-sm">
                Before settling cross-border wires (min 100 USDC), supplying LP liquidity (min 100
                USDC), or drawing credit, verify your Freighter wallet is on{' '}
                <strong>Stellar Testnet</strong> and funded with Testnet USDC.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActivePage('status')}
            className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-5 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
          >
            <span>Open Telemetry &amp; CLI Setup →</span>
          </button>
        </div>
      </section>

      {/* SECTION 01: ATOMIC SETTLEMENT ROUTER (INTERACTIVE CRATE) */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-5 shadow-[6px_6px_0_#1d2a1e] sm:p-7">
        <div className="grid items-center gap-8 lg:grid-cols-2">
          <div>
            <div className="rc-sans flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-[#166534]">
              <Activity className="h-3.5 w-3.5" />
              <span>EXECUTION CORE // SEC-01</span>
            </div>
            <DroppingHeading
              lines={['Atomic Remittance Waterfall & Settlement Router']}
              className="mt-1 text-3xl font-black leading-tight sm:text-4xl"
            />
            <p className="mt-3 leading-relaxed text-[#344433]">
              Every SEP-31 transfer executes inside a single Soroban ledger close (~5s finality).
              Household payouts are prioritized first, while active credit obligations are
              automatically amortized—sweeping 100% only if past{' '}
              <code className="rounded bg-[#eef5e9] px-1 font-mono text-xs text-[#166534]">
                due_at
              </code>
              .
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setCrateOpen((prev) => !prev)}
                className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#f3c969] px-5 py-2.5 text-xs font-black uppercase tracking-wider shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:bg-[#f6d482]"
              >
                <span>{crateOpen ? '◼ Seal Settlement Crate' : '◻ Unpack Waterfall Split'}</span>
              </button>
              <span className="rc-sans text-xs font-bold text-[#5a6a5a]">
                Split: {formatBps(10000 - config.waterfallSplitBps)} direct /{' '}
                {formatBps(config.waterfallSplitBps)} repay
              </span>
            </div>
          </div>

          {/* Interactive Single Crate Stage */}
          <div className="flex flex-col items-center">
            <p className="rc-sans mb-3 text-center text-[11px] font-black uppercase tracking-widest text-[#166534]">
              {crateOpen
                ? '◻ Crate Unpacked — Click Crate to Seal Shut'
                : '◼ Crate Sealed — Click Crate to Inspect Atomic Split'}
            </p>

            <div
              role="button"
              tabIndex={0}
              onClick={() => setCrateOpen((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setCrateOpen((prev) => !prev);
                }
              }}
              aria-label={crateOpen ? 'Close remittance crate' : 'Open remittance crate'}
              className="group relative mx-auto w-full max-w-md cursor-pointer select-none pt-4"
            >
              {/* Animated Crate Lid */}
              <div
                className={`rc-crate-lid relative z-20 mx-auto h-11 w-[88%] rounded-t-md border-2 border-b-0 border-[#1d2a1e] bg-[#b98a3e] text-center text-xs font-black leading-10 text-[#1d2a1e] shadow-sm ${
                  crateOpen ? 'rc-crate-lid-opened' : 'rc-crate-lid-closed'
                }`}
              >
                {crateOpen ? 'SEP-31 · UNPACKED ✓' : 'SEP-31 · VERIFIED INFLOW ↑'}
              </div>

              {/* Crate Body */}
              <div className="relative min-h-[208px] overflow-hidden rounded-b-xl border-2 border-[#1d2a1e] bg-[#d9b06a] p-5 shadow-[6px_6px_0_#1d2a1e] transition group-hover:shadow-[8px_8px_0_#1d2a1e]">
                {!crateOpen ? (
                  <div className="rc-crate-content flex flex-col items-center justify-center py-8 text-center">
                    <p className="text-lg font-black text-[#1d2a1e]">
                      100.00+ USDC Verified Wire
                    </p>
                    <p className="rc-hand mt-1 text-base text-[#344433]">
                      click crate to inspect atomic waterfall split.
                    </p>
                  </div>
                ) : (
                  <div className="rc-crate-content grid grid-cols-2 gap-3 pt-1">
                    <div className="rc-tape rounded bg-[#dff2d6] p-3 text-[#1d2a1e] shadow">
                      <p className="rc-sans text-[10px] font-black text-[#166534]">
                        → HOUSEHOLD ({formatBps(10000 - config.waterfallSplitBps)})
                      </p>
                      <p className="tabular-nums text-xl font-black">
                        ${(100 * waterfallDirectRatio).toFixed(2)}
                      </p>
                      <p className="text-xs">Delivered first. Zero detour.</p>
                    </div>
                    <div className="rc-tape rounded bg-[#fff3c4] p-3 text-[#1d2a1e] shadow">
                      <p className="rc-sans text-[10px] font-black text-[#8a5a17]">
                        → CREDIT REPAY ({formatBps(config.waterfallSplitBps)})
                      </p>
                      <p className="tabular-nums text-xl font-black">
                        ${(100 * waterfallRepayRatio).toFixed(2)}
                      </p>
                      <p className="text-xs">Auto-amortized (100% if overdue).</p>
                    </div>
                    <p className="col-span-2 pt-1 text-center text-xs font-bold text-[#1d2a1e]">
                      Backstop Cut: {formatBps(config.remitFeeBps)} · cap $
                      {formatUsdc(config.remitFeeCap, 0)} · ~5s finality
                    </p>
                  </div>
                )}
              </div>

              {/* Credit Stamp Badge Pops Out When Opened */}
              <div
                className={`absolute -bottom-3 left-8 z-30 rounded-sm border-2 border-[#166534] bg-[#d8ead0] px-3 py-1 text-center text-[11px] font-black text-[#166534] shadow transition-all duration-500 ${
                  crateOpen
                    ? 'translate-y-0 scale-100 opacity-100'
                    : 'pointer-events-none translate-y-2 scale-90 opacity-0'
                }`}
              >
                +1 VERIFIED INFLOW INDEXED
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 02: THREE CRYPTOGRAPHIC PILLARS */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-5 shadow-[6px_6px_0_#1d2a1e] sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="rc-sans text-[11px] font-black uppercase tracking-widest text-[#8a5a17]">
              IMMUTABLE PROTOCOL ARCHITECTURE // SEC-02
            </div>
            <DroppingHeading
              lines={['Three Cryptographic Pillars of Cash-Flow Credit']}
              className="mt-1 text-3xl font-black"
            />
          </div>
          <a
            href={getExplorerContractUrl()}
            target="_blank"
            rel="noreferrer"
            className="rc-sans inline-flex items-center gap-1 text-xs font-black uppercase tracking-wider text-[#166534] underline"
          >
            <span>Inspect Soroban Bytecode</span>
            <ArrowUpRight className="h-4 w-4" />
          </a>
        </div>

        <div className="mt-6 grid gap-5 md:grid-cols-3">
          <article className="rc-tape -rotate-1 rounded-sm border-2 border-[#1d2a1e]/25 bg-[#dff2d6] p-5 shadow-[4px_4px_0_#1d2a1e22]">
            <div className="flex items-center justify-between">
              <span className="rc-sans text-xs font-black text-[#166534]">PILLAR 01</span>
              <Fingerprint className="h-4 w-4 text-[#166534]" />
            </div>
            <h3 className="mt-2 text-xl font-black">SEP-12 Identity Nullifiers</h3>
            <p className="mt-2 text-[15px] leading-relaxed">
              Whitelisted Anchors verify government IDs off-chain and bind a salted SHA-256
              identity nullifier on-chain (1 human = 1 credit vault)—preventing multi-wallet
              farming and pausing accounts after 6 overdue strikes until cured.
            </p>
          </article>

          <article className="rc-tape rotate-1 rounded-sm border-2 border-[#1d2a1e]/25 bg-[#fff3c4] p-5 shadow-[4px_4px_0_#1d2a1e22]">
            <div className="flex items-center justify-between">
              <span className="rc-sans text-xs font-black text-[#8a5a17]">PILLAR 02</span>
              <TrendingUp className="h-4 w-4 text-[#8a5a17]" />
            </div>
            <h3 className="mt-2 text-xl font-black">Cash-Flow Risk &amp; Scoring</h3>
            <p className="mt-2 text-[15px] leading-relaxed">
              Verified remittance inflows compute a rolling 8-transfer mean and Coefficient of
              Variation (CoV) consistency score at 50% LTV. After {config.minCyclesRequired}{' '}
              cycles, borrowers unlock Tier 1 (${formatUsdc(config.tier1Cap, 0)}) up to Tier 4 ($
              {formatUsdc(config.tier4Cap, 0)}).
            </p>
          </article>

          <article className="rc-tape -rotate-1 rounded-sm border-2 border-[#1d2a1e]/25 bg-[#ffe4d6] p-5 shadow-[4px_4px_0_#1d2a1e22]">
            <div className="flex items-center justify-between">
              <span className="rc-sans text-xs font-black text-[#8a5a17]">PILLAR 03</span>
              <SplitSquareVertical className="h-4 w-4 text-[#8a5a17]" />
            </div>
            <h3 className="mt-2 text-xl font-black">Deterministic Waterfall Rail</h3>
            <p className="mt-2 text-[15px] leading-relaxed">
              Incoming SEP-31 wires repay active loans atomically inside{' '}
              <code className="font-mono text-xs">send_remittance()</code>. Any default drawdown is
              reimbursed to LPs first with 100% of accrued strike fees upon account rehabilitation.
            </p>
          </article>
        </div>
      </section>

      {/* SECTION 03: ALGORITHMIC UNDERWRITING & WATERFALL SIMULATOR */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-5 shadow-[6px_6px_0_#1d2a1e] sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
          <div>
            <div className="rc-sans inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-[#166534]">
              <Sliders className="h-3.5 w-3.5" />
              <span>ALGORITHMIC UNDERWRITING ENGINE // SEC-03</span>
            </div>
            <DroppingHeading
              lines={['Interactive Credit Capacity & Waterfall Simulator']}
              className="mt-1 text-3xl font-black"
            />
          </div>
          <span className="rc-sans rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-3.5 py-1 text-xs font-black text-white shadow-[2px_2px_0_#1d2a1e]">
            {simTierLabel}
          </span>
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-7">
          <div className="space-y-5 lg:col-span-4">
            <label className="block rounded-xl border border-dashed border-[#1d2a1e]/40 bg-white p-3.5">
              <span className="rc-sans flex justify-between text-xs font-black uppercase">
                <span>01 // Rolling 8-Inflow Average</span>
                <b className="text-sm text-[#166534]">${simMonthlyInflow} USDC</b>
              </span>
              <input
                type="range"
                min={50}
                max={1200}
                step={25}
                value={simMonthlyInflow}
                onChange={(e) => setSimMonthlyInflow(Number(e.target.value))}
                className="rc-range mt-2 w-full"
              />
            </label>

            <label className="block rounded-xl border border-dashed border-[#1d2a1e]/40 bg-white p-3.5">
              <span className="rc-sans flex justify-between text-xs font-black uppercase">
                <span>02 // Verified Settlement Cycles</span>
                <b className="text-sm text-[#1d2a1e]">{simCycles} Cycles</b>
              </span>
              <input
                type="range"
                min={1}
                max={20}
                value={simCycles}
                onChange={(e) => setSimCycles(Number(e.target.value))}
                className="rc-range mt-2 w-full"
              />
            </label>

            <label className="block rounded-xl border border-dashed border-[#1d2a1e]/40 bg-white p-3.5">
              <span className="rc-sans flex justify-between text-xs font-black uppercase">
                <span>03 // Completed Credit Cycles</span>
                <b className="text-sm text-[#8a5a17]">{simLoansRepaid} Repaid</b>
              </span>
              <input
                type="range"
                min={0}
                max={6}
                value={simLoansRepaid}
                onChange={(e) => setSimLoansRepaid(Number(e.target.value))}
                className="rc-range mt-2 w-full"
              />
            </label>

            <p className="rc-sans text-[11px] font-bold uppercase tracking-wider text-[#5a6a5a]">
              FORMULA: MIN(ROLLING_8_AVG × 50%, TIER_HARD_CAP)
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-5 shadow-[4px_4px_0_#1d2a1e] lg:col-span-3">
            <div>
              <p className="rc-sans text-[11px] font-black uppercase tracking-widest text-[#166534]">
                UNDERWRITTEN CREDIT CAPACITY
              </p>
              <p className="rc-float tabular-nums mt-2 text-5xl font-black text-[#166534]">
                ${simCreditLimit.toFixed(2)} <span className="text-base text-[#1d2a1e]">USDC</span>
              </p>
              <p className="mt-1.5 text-sm font-medium text-[#344433]">
                {simTier > 0
                  ? `50% LTV on $${simMonthlyInflow} rolling average · capped at $${simHardCap} (Tier ${simTier})`
                  : `Complete ${config.minCyclesRequired} verified cycles to unlock Tier 1`}
              </p>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-xl border border-[#1d2a1e]/30 bg-white p-3">
                <b className="rc-sans block text-[10px] uppercase text-[#8a5a17]">
                  {formatBps(config.waterfallSplitBps)} → Auto-Repay
                </b>
                <span className="tabular-nums text-base font-black text-[#1d2a1e]">
                  ${simRepayAmount.toFixed(2)}
                </span>
              </div>
              <div className="rounded-xl border border-[#1d2a1e]/30 bg-white p-3">
                <b className="rc-sans block text-[10px] uppercase text-[#166534]">
                  {formatBps(10000 - config.waterfallSplitBps)} → Household
                </b>
                <span className="tabular-nums text-base font-black text-[#1d2a1e]">
                  ${simFamilyAmount.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 04: INSTITUTIONAL GUARDRAILS & LIVE CONTRACT PARAMETERS */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-5 shadow-[6px_6px_0_#1d2a1e] sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="rc-sans text-[11px] font-black uppercase tracking-widest text-[#8a5a17]">
              ON-CHAIN RISK ENGINE // SEC-04
            </div>
            <DroppingHeading
              lines={['Institutional Guardrails & Live Contract Parameters']}
              className="mt-1 text-2xl font-black sm:text-3xl"
            />
          </div>
          <button
            type="button"
            onClick={() => setActivePage('status')}
            className="rc-sans inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#166534] underline"
          >
            <Cpu className="h-4 w-4" />
            <span>Full Risk Telemetry &amp; CLI →</span>
          </button>
        </div>

        <div className="rc-paper mt-4 overflow-x-auto rounded-xl border-2 border-[#1d2a1e]">
          <table className="rc-sans w-full text-left text-sm">
            <thead>
              <tr className="border-b-2 border-[#1d2a1e] bg-[#fffdf4]">
                <th className="px-4 py-3 text-xs font-black uppercase">Parameter Specification</th>
                <th className="px-4 py-3 text-xs font-black uppercase">Live On-Chain Value</th>
                <th className="px-4 py-3 text-xs font-black uppercase">Contract Enforcement</th>
                <th className="px-4 py-3 text-right text-xs font-black uppercase">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dashed divide-[#1d2a1e]/30">
              <tr>
                <td className="px-4 py-3 font-bold">Borrower Credit Tenor</td>
                <td className="px-4 py-3">Fixed 30 Days</td>
                <td className="px-4 py-3 font-mono text-xs">
                  borrow(beneficiary, principal, 2_592_000)
                </td>
                <td className="px-4 py-3 text-right font-black text-[#166534]">ENFORCED</td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-bold">Remittance Backstop Fee</td>
                <td className="px-4 py-3">
                  {formatBps(config.remitFeeBps)} (Capped at ${formatUsdc(config.remitFeeCap, 0)}{' '}
                  USDC)
                </td>
                <td className="px-4 py-3">First-Loss Reserve Capitalization</td>
                <td className="px-4 py-3 text-right font-black text-[#166534]">ACTIVE</td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-bold">Credit Fee &amp; Yield Split</td>
                <td className="px-4 py-3">
                  {formatBps(config.loanFeeBps)} Flat ({formatBps(10000 - config.backstopFeeBps)}{' '}
                  LP Yield)
                </td>
                <td className="px-4 py-3">Pro-Rata Share Yield Distribution</td>
                <td className="px-4 py-3 text-right font-black text-[#166534]">ACTIVE</td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-bold">Default &amp; LP Recovery</td>
                <td className="px-4 py-3">6 Overdue Strikes (+50% Cure Penalty)</td>
                <td className="px-4 py-3">LPs Reimbursed Principal + 100% Strike Fees First</td>
                <td className="px-4 py-3 text-right font-black text-[#8a5a17]">SYBIL_LOCKED</td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-bold">Stellar Anchor Rails</td>
                <td className="px-4 py-3">SEP-12 KYC &amp; SEP-31 Settlement</td>
                <td className="px-4 py-3">Salted SHA-256 Identity Nullifier</td>
                <td className="px-4 py-3 text-right font-black">TESTNET_READY</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="rc-sans mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[#1d2a1e]/50 bg-white px-4 py-3 text-xs text-[#1d2a1e]">
          <span className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="h-4 w-4 text-[#166534]" /> Deployed &amp; verified on Stellar
            Soroban Testnet ({shortContractId})
          </span>
          <a
            href={getExplorerContractUrl()}
            target="_blank"
            rel="noreferrer"
            className="font-black text-[#166534] underline"
          >
            Verify Contract Bytecode on Stellar Expert ↗
          </a>
        </div>
      </section>
    </div>
  );
};
