import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Lock, Umbrella, AlertTriangle } from 'lucide-react';
import { PoolStatsData, ProtocolConfigData } from '@/hooks/useBorrowerProfile';
import { computeRatioPct } from '@/utils/formatters';
import { formatBps, formatUsdc } from '@/utils/stroops';

interface BackstopMetricsCardProps {
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
}

export const BackstopMetricsCard: React.FC<BackstopMetricsCardProps> = ({
  poolStats,
  config,
}) => {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const wasVisible = useRef(false);
  const [dropKey, setDropKey] = useState(0);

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

  const titleWords = ['First-Loss', 'Backstop', 'Reserve'];

  const coveragePct =
    poolStats.totalLent > 0n
      ? computeRatioPct(poolStats.backstopReserve, poolStats.totalLent)
      : 100;

  const lpYieldShareBps = Math.max(0, 10_000 - config.backstopFeeBps);
  const hasUncoveredLoss = poolStats.uncoveredLpLoss > 0n;

  return (
    <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 text-[#1d2a1e] shadow-[6px_6px_0_#1d2a1e]">
      <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
        ⌜ FIRST_LOSS_RESERVE // LP_CAPITAL_SHIELD ⌝
      </span>

      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[3px_3px_0_#1d2a1e]">
            <Umbrella className="h-6 w-6 text-[#166534]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3
                ref={headingRef}
                key={dropKey}
                className="text-lg font-black text-[#1d2a1e]"
                aria-label="First-Loss Backstop Reserve"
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
              </h3>
              {hasUncoveredLoss ? (
                <span className="rc-sans inline-flex items-center gap-1 rounded-full border border-[#1d2a1e] bg-[#fff3c4] px-2.5 py-0.5 text-[10px] font-black text-[#8a5a17]">
                  <AlertTriangle className="h-3 w-3" />
                  {formatUsdc(poolStats.uncoveredLpLoss)} USDC PRIORITY LP RECOVERY PENDING
                </span>
              ) : (
                <span className="rc-sans rounded-full border border-[#166534] bg-[#dff2d6] px-2.5 py-0.5 text-[10px] font-black text-[#166534]">
                  LP PRINCIPAL SHIELD ACTIVE
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#344433]">
              Funded by {formatBps(config.remitFeeBps)} capped remittance fees &amp;{' '}
              {formatBps(config.backstopFeeBps)} of realized loan fees to absorb defaults before LP
              capital is impacted
            </p>
          </div>
        </div>

        <div className="text-right font-mono">
          <div className="rc-sans text-[10px] font-black uppercase tracking-wider text-[#5a6a5a]">
            RESERVE BALANCE
          </div>
          <div className="tabular-nums text-2xl font-black text-[#166534]">
            ${formatUsdc(poolStats.backstopReserve)} USDC
          </div>
        </div>
      </div>

      {/* Coverage Bar & Fee Allocation Breakdown */}
      <div className="mt-5 grid grid-cols-1 gap-4 border-t-2 border-dashed border-[#1d2a1e]/30 pt-4 font-mono sm:grid-cols-3">
        <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-3.5">
          <div className="rc-sans flex items-center justify-between text-[11px] font-bold text-[#4a5a4a]">
            <span>ACTIVE DEBT COVERAGE</span>
            <ShieldCheck className="h-3.5 w-3.5 text-[#166534]" />
          </div>
          <div className="tabular-nums mt-1 text-lg font-black text-[#1d2a1e]">{coveragePct}%</div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full border border-[#1d2a1e] bg-white">
            <div
              className="h-full rounded-full bg-[#166534] transition-all duration-500"
              style={{ width: `${Math.min(100, coveragePct)}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#eef5e9] p-3.5">
          <div className="rc-sans flex items-center justify-between text-[11px] font-bold text-[#166534]">
            <span>LP YIELD SHARE</span>
            <Lock className="h-3.5 w-3.5 text-[#166534]" />
          </div>
          <div className="tabular-nums mt-1 text-lg font-black text-[#166534]">
            {formatBps(lpYieldShareBps)}
          </div>
          <div className="rc-sans mt-1 text-[10px] font-bold text-[#4a5a4a]">
            OF {formatBps(config.loanFeeBps)} LOAN FEE
          </div>
        </div>

        <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fff3c4] p-3.5">
          <div className="rc-sans flex items-center justify-between text-[11px] font-bold text-[#8a5a17]">
            <span>BACKSTOP FEE SOURCES</span>
            <ShieldCheck className="h-3.5 w-3.5 text-[#8a5a17]" />
          </div>
          <div className="tabular-nums mt-1 text-lg font-black text-[#8a5a17]">
            {formatBps(config.remitFeeBps)} + {formatBps(config.backstopFeeBps)}
          </div>
          <div className="rc-sans mt-1 text-[10px] font-bold text-[#4a5a4a]">
            REMIT FEE + LOAN FEE CUT
          </div>
        </div>
      </div>
    </div>
  );
};