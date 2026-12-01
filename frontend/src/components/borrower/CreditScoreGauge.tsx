
import React, { useEffect, useRef, useState } from 'react';
import { Award, Ban, CheckCircle2, Clock, TrendingUp } from 'lucide-react';
import { STELLAR_CONFIG } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import { BorrowerProfileData, ProtocolConfigData } from '@/hooks/useBorrowerProfile';
import { formatUsdc } from '@/utils/stroops';

interface CreditScoreGaugeProps {
  profile: BorrowerProfileData;
  config: ProtocolConfigData;
}

interface BorrowerRiskData {
  volatility_score: number;
  consistency_grade: string;
}

export const CreditScoreGauge: React.FC<CreditScoreGaugeProps> = ({
  profile,
  config,
}) => {
  const { address } = useWallet();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const wasVisible = useRef(false);
  const [dropKey, setDropKey] = useState(0);
  const [riskData, setRiskData] = useState<BorrowerRiskData | null>(null);

  useEffect(() => {
    const el = headingRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting ?? false;
        if (visible && !wasVisible.current) setDropKey((k) => k + 1);
        wasVisible.current = visible;
      },
      { threshold: 0.25 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!address) {
      setRiskData(null);
      return;
    }
    let cancelled = false;
    fetch(`${STELLAR_CONFIG.keeperApiUrl}/risk/metrics/${address}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setRiskData(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [address, profile.remittanceCycles]);

  const titleWords = ['Cash-Flow', 'Credit', 'Score'];

  const minScore = 250;
  const maxScore = 850;
  const clampedScore = Math.min(maxScore, Math.max(minScore, profile.creditScore));
  const pct = (clampedScore - minScore) / (maxScore - minScore);

  const radius = 78;
  const circumference = Math.PI * radius;
  const dashOffset = circumference * (1 - pct);

  const isEligible =
    profile.isKycVerified &&
    !profile.hasDefaulted &&
    profile.remittanceCycles >= config.minCyclesRequired;

  const cycleProgressPct = Math.min(
    100,
    Math.round((profile.remittanceCycles / Math.max(1, config.minCyclesRequired)) * 100)
  );

  let tierLabel = 'TIER 0 · BUILDING HISTORY';
  let strokeColor = '#8a5a17';
  if (profile.hasDefaulted) {
    tierLabel = 'TIER 0 · 6-STRIKE BANNED';
    strokeColor = '#be123c';
  } else if (profile.creditTier >= 4) {
    tierLabel = `TIER 4 · MAX ($${formatUsdc(config.tier4Cap, 0)} CAP)`;
    strokeColor = '#166534';
  } else if (profile.creditTier === 3) {
    tierLabel = `TIER 3 · PRIME ($${formatUsdc(config.tier3Cap, 0)} CAP)`;
    strokeColor = '#15803d';
  } else if (profile.creditTier === 2) {
    tierLabel = `TIER 2 · GROWTH ($${formatUsdc(config.tier2Cap, 0)} CAP)`;
    strokeColor = '#166534';
  } else if (profile.creditTier === 1) {
    tierLabel = `TIER 1 · STARTER ($${formatUsdc(config.tier1Cap, 0)} CAP)`;
    strokeColor = '#8a5a17';
  }

  const consistencyDisplay =
    riskData && riskData.consistency_grade !== 'UNRATED'
      ? `${riskData.consistency_grade} (CoV ${riskData.volatility_score.toFixed(2)})`
      : profile.remittanceCycles > 0
      ? 'A+ (ACTIVE)'
      : 'UNRATED';

  return (
    <div className="rc-paper relative flex flex-col justify-between overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 text-[#1d2a1e] shadow-[6px_6px_0_#1d2a1e]">
      <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
        ⌜ UNDERWRITING_MATRIX ⌝
      </span>

      <div className="mt-2 flex items-start justify-between gap-3">
        <div>
          <div className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
            ◈ CASH-FLOW TELEMETRY
          </div>
          <h2
            ref={headingRef}
            key={dropKey}
            className="mt-0.5 text-xl font-black text-[#1d2a1e]"
            aria-label="Cash-Flow Credit Score"
          >
            {titleWords.map((w, i) => (
              <span
                key={i}
                className="rc-word mr-[0.24em]"
                style={{ animationDelay: `${i * 0.16}s` }}
              >
                {w}
              </span>
            ))}
          </h2>
          <p className="mt-0.5 text-xs text-[#344433]">
            Rolling 8-inflow underwriting &amp; consistency risk grade
          </p>
        </div>

        {profile.hasDefaulted ? (
          <span className="rc-sans inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#ffe4d6] px-2.5 py-1 text-[10px] font-black text-rose-800 shadow-[2px_2px_0_#1d2a1e]">
            <Ban className="h-3.5 w-3.5" />
            BANNED (6/6)
          </span>
        ) : isEligible ? (
          <span className="rc-sans inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#dff2d6] px-2.5 py-1 text-[10px] font-black text-[#166534] shadow-[2px_2px_0_#1d2a1e]">
            <CheckCircle2 className="h-3.5 w-3.5" />
            TIER {profile.creditTier} ACTIVE
          </span>
        ) : (
          <span className="rc-sans inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-2.5 py-1 text-[10px] font-black text-[#8a5a17] shadow-[2px_2px_0_#1d2a1e]">
            <Clock className="h-3.5 w-3.5" />
            {profile.remittanceCycles}/{config.minCyclesRequired} CYCLES
          </span>
        )}
      </div>

      {/* Semi-Circular Paper Ledger Gauge */}
      <div className="rc-ledger my-5 flex flex-col items-center rounded-2xl border-2 border-[#1d2a1e] py-5 shadow-[4px_4px_0_#1d2a1e]">
        <div className="relative h-28 w-48">
          <svg viewBox="0 0 200 110" className="h-full w-full overflow-visible">
            <path
              d="M 22 96 A 78 78 0 0 1 178 96"
              fill="none"
              stroke="#d6d0bc"
              strokeWidth="13"
              strokeLinecap="round"
            />
            <path
              d="M 22 96 A 78 78 0 0 1 178 96"
              fill="none"
              stroke={strokeColor}
              strokeWidth="13"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-all duration-700 ease-out"
            />
          </svg>

          <div className="absolute inset-x-0 bottom-0 flex flex-col items-center text-center">
            <span className="tabular-nums text-4xl font-black tracking-tight text-[#1d2a1e]">
              {clampedScore}
            </span>
            <span className="rc-sans mt-1 inline-flex items-center gap-1 text-[10px] font-black tracking-wider text-[#8a5a17]">
              <Award className="h-3.5 w-3.5 text-[#8a5a17]" />
              {tierLabel}
            </span>
          </div>
        </div>
      </div>

      {/* Cycle Eligibility Bar & Ledger Sub-Blocks */}
      <div className="space-y-3 border-t-2 border-dashed border-[#1d2a1e]/30 pt-4">
        <div className="flex items-center justify-between rounded-lg border border-dashed border-[#1d2a1e]/40 bg-white px-3 py-1.5 font-mono text-[11px]">
          <span className="font-bold text-[#5a6a5a]">CASH-FLOW CONSISTENCY:</span>
          <span className="font-black text-[#166534]">{consistencyDisplay}</span>
        </div>

        <div>
          <div className="rc-sans mb-1.5 flex items-center justify-between text-[11px] font-bold">
            <span className="uppercase text-[#5a6a5a]">CYCLE THRESHOLD</span>
            <span className="tabular-nums font-black text-[#166534]">
              {profile.remittanceCycles}/{config.minCyclesRequired} ({cycleProgressPct}%)
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#1d2a1e] bg-white">
            <div
              className="h-full rounded-full bg-[#166534] transition-all duration-500"
              style={{ width: `${cycleProgressPct}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 pt-1 font-mono">
          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-2.5">
            <div className="text-[9px] font-bold uppercase tracking-wider text-[#5a6a5a]">
              8-AVG INFLOW
            </div>
            <div className="tabular-nums mt-0.5 text-xs font-black text-[#1d2a1e]">
              ${formatUsdc(profile.avgCycleAmount)}
            </div>
          </div>
          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#dff2d6] p-2.5">
            <div className="text-[9px] font-bold uppercase tracking-wider text-[#166534]">
              NET VOLUME
            </div>
            <div className="tabular-nums mt-0.5 text-xs font-black text-[#166534]">
              ${formatUsdc(profile.totalRemitted)}
            </div>
          </div>
          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fff3c4] p-2.5">
            <div className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-[#8a5a17]">
              <TrendingUp className="h-3 w-3 text-[#8a5a17]" />
              REPAID
            </div>
            <div className="tabular-nums mt-0.5 text-xs font-black text-[#1d2a1e]">
              {profile.loansRepaidCount} {profile.loansRepaidCount === 1 ? 'LOAN' : 'LOANS'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
