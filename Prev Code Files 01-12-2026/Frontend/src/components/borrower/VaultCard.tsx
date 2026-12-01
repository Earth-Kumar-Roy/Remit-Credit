import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Droplets,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  SplitSquareVertical,
} from 'lucide-react';
import { STELLAR_CONFIG } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import {
  ActiveLoanData,
  BorrowerProfileData,
  PoolStatsData,
  ProtocolConfigData,
} from '@/hooks/useBorrowerProfile';
import { KycStanding } from '@/hooks/useKycStatus';
import { useRemitContract } from '@/hooks/useRemitContract';
import { formatBps, formatDueCountdown, formatUnixToIST, formatUsdc } from '@/utils/stroops';

interface VaultCardProps {
  isConnected: boolean;
  profile: BorrowerProfileData;
  activeLoan: ActiveLoanData | null;
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
  kycStatus: KycStanding;
  lpShares?: bigint;
  lpDeposit?: bigint;
  onOpenBorrow: () => void;
  onOpenRepay: (payFull?: boolean) => void;
  onRehabilitated?: () => Promise<void>;
}

/**
 * Mirrors on-chain `apply_overdue_penalties` in real time so strikes, accrued penalty fees,
 * and remaining debt update live every second once `dueAt` is passed.
 */
export function projectLiveLoanState(
  loan: ActiveLoanData,
  config: ProtocolConfigData,
  nowSecs: bigint
): {
  liveLatePeriods: number;
  liveTotalOwed: bigint;
  liveRemainingDebt: bigint;
  pendingPenaltyFee: bigint;
  effectiveDueAt: bigint;
  isDefaultedNow: boolean;
} {
  const periodSecs =
    loan.periodDurationSecs && loan.periodDurationSecs > 0n
      ? loan.periodDurationSecs
      : config.loanDurationSecs > 0n
      ? config.loanDurationSecs
      : 2_592_000n;
  let liveLatePeriods = loan.latePeriods;
  let liveTotalOwed = loan.totalOwed;
  let liveRemainingDebt = loan.remainingDebt;
  let effectiveDueAt = loan.dueAt;

  if (!loan.isDefaulted && loan.remainingDebt > 0n && nowSecs > effectiveDueAt && liveLatePeriods < 6) {
    const overdueSecs = nowSecs - effectiveDueAt;
    const newlyElapsed = Number(overdueSecs / periodSecs) + 1;
    const maxAddable = 6 - liveLatePeriods;
    const periodsToAdd = Math.min(newlyElapsed, maxAddable);

    if (periodsToAdd > 0) {
      const feePerPeriod = (loan.principal * BigInt(config.loanFeeBps)) / 10_000n;
      const addedFee = feePerPeriod * BigInt(periodsToAdd);

      liveLatePeriods += periodsToAdd;
      liveTotalOwed += addedFee;
      liveRemainingDebt += addedFee;
      effectiveDueAt += periodSecs * BigInt(periodsToAdd);
    }
  }

  return {
    liveLatePeriods,
    liveTotalOwed,
    liveRemainingDebt,
    pendingPenaltyFee: liveRemainingDebt - loan.remainingDebt,
    effectiveDueAt,
    isDefaultedNow: loan.isDefaulted || liveLatePeriods >= 6,
  };
}

export const VaultCard: React.FC<VaultCardProps> = ({
  isConnected,
  profile,
  activeLoan,
  poolStats,
  config,
  kycStatus,
  lpShares = 0n,
  lpDeposit = 0n,
  onOpenBorrow,
  onOpenRepay,
  onRehabilitated,
}) => {
  const { address, setActivePage } = useWallet();
  const { rehabilitateAccount } = useRemitContract();
  const [nowSecs, setNowSecs] = useState<bigint>(() => BigInt(Math.floor(Date.now() / 1000)));
  const [isRehabbing, setIsRehabbing] = useState<boolean>(false);
  const [rehabError, setRehabError] = useState<string | null>(null);
  const slashTriggeredRef = useRef<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const wasHeadingVisible = useRef(false);
  const [headingDropKey, setHeadingDropKey] = useState(0);

  useEffect(() => {
    const el = headingRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting ?? false;
        if (visible && !wasHeadingVisible.current) setHeadingDropKey((k) => k + 1);
        wasHeadingVisible.current = visible;
      },
      { threshold: 0.25 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setNowSecs(BigInt(Math.floor(Date.now() / 1000)));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const headingWords = ['Undercollateralized', 'Credit', 'Vault'];
  const isKycOk = kycStatus === 'VERIFIED';
  const isBanned = kycStatus === 'BANNED' || profile.hasDefaulted;
  const hasPoolLiquidity = poolStats.availableLiquidity > 0n;
  const hasActiveLpPosition = lpShares > 0n;

  const liveLoan = activeLoan ? projectLiveLoanState(activeLoan, config, nowSecs) : null;

  // Automatically trigger keeper `slash_default` on-chain the moment 6 overdue strikes are reached
  useEffect(() => {
    if (!address || !activeLoan || !liveLoan?.isDefaultedNow || isBanned) return;
    const loanKey = `${address}:${activeLoan.originatedAt.toString()}`;
    if (slashTriggeredRef.current === loanKey) return;
    slashTriggeredRef.current = loanKey;

    fetch(`${STELLAR_CONFIG.keeperApiUrl}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wallet: address,
        check_overdue: true,
      }),
    })
      .then(async (res) => {
        if (res.ok && onRehabilitated) {
          await onRehabilitated();
        }
      })
      .catch(() => {
        slashTriggeredRef.current = null;
      });
  }, [address, activeLoan, liveLoan?.isDefaultedNow, isBanned, onRehabilitated]);

  const defaultedDebt = profile.defaultedDebtOwed ?? 0n;
  const rehabPenalty = (defaultedDebt * 5_000n) / 10_000n;
  const totalCurePayment = defaultedDebt + rehabPenalty;

  const handleLiftBan = async () => {
    setRehabError(null);
    setIsRehabbing(true);
    try {
      await rehabilitateAccount();
      if (onRehabilitated) {
        await onRehabilitated();
      }
    } catch (err) {
      setRehabError(err instanceof Error ? err.message : 'Failed to lift account suspension.');
    } finally {
      setIsRehabbing(false);
    }
  };

  const cooldownEndsAt = profile.lastRepaidTs + config.postRepayCooldownSecs;
  const cooldownRemaining =
    profile.lastRepaidTs > 0n && nowSecs < cooldownEndsAt
      ? Number(cooldownEndsAt - nowSecs)
      : 0;

  const effectiveMaxBorrow =
    profile.maxCreditLimit < poolStats.availableLiquidity
      ? profile.maxCreditLimit
      : poolStats.availableLiquidity;

  const isEligible =
    isConnected &&
    isKycOk &&
    !isBanned &&
    !hasActiveLpPosition &&
    !profile.needsCleanCycle &&
    cooldownRemaining === 0 &&
    profile.remittanceCycles >= config.minCyclesRequired &&
    effectiveMaxBorrow > 0n &&
    !activeLoan;

  const repaidAmount =
    activeLoan && liveLoan ? liveLoan.liveTotalOwed - liveLoan.liveRemainingDebt : 0n;

  const repaymentPct =
    activeLoan && liveLoan && liveLoan.liveTotalOwed > 0n
      ? Number((repaidAmount * 100n) / liveLoan.liveTotalOwed)
      : 0;

  const dueInfo =
    activeLoan && liveLoan
      ? liveLoan.liveLatePeriods > 0
        ? {
            isOverdue: true,
            label: `OVERDUE · STRIKE ${liveLoan.liveLatePeriods}/6`,
          }
        : formatDueCountdown(activeLoan.dueAt)
      : null;

  return (
    <div className="rc-paper relative flex flex-col justify-between overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 text-[#1d2a1e] shadow-[6px_6px_0_#1d2a1e]">
      <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
        ⌜ VAULT_EXECUTION_CORE ⌝
      </span>
      <span className="pointer-events-none absolute right-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#8a5a17]">
        [+]
      </span>

      <div className="mt-2">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#8a5a17]">
              ◈ ZERO-COLLATERAL CREDIT FACILITY
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <h2
                ref={headingRef}
                key={headingDropKey}
                className="text-xl font-black text-[#1d2a1e]"
                aria-label="Undercollateralized Credit Vault"
              >
                {headingWords.map((w, i) => (
                  <span
                    key={i}
                    className="rc-word mr-[0.24em]"
                    style={{ animationDelay: `${i * 0.16}s` }}
                  >
                    {w}
                  </span>
                ))}
              </h2>
              {isKycOk && (
                <span className="rc-sans inline-flex items-center gap-1 rounded-full border border-[#166534] bg-[#dff2d6] px-2.5 py-0.5 text-[10px] font-black text-[#166534]">
                  <ShieldCheck className="h-3 w-3" />
                  SEP-12 BOUND
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#344433]">
              0% upfront crypto collateral · Backed by rolling 8-remittance average (50% LTV) &amp; LP Vault
            </p>
          </div>

          <div className="rc-sans flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-3 py-1 text-[11px] font-black text-[#8a5a17] shadow-[2px_2px_0_#1d2a1e]">
            <SplitSquareVertical className="h-3.5 w-3.5" />
            {formatBps(config.waterfallSplitBps)} SPLIT
          </div>
        </div>

        {/* Primary Credit Limit / Active Debt Ledger Box */}
        <div className="rc-ledger mt-5 rounded-2xl border-2 border-[#1d2a1e] p-4 shadow-[4px_4px_0_#1d2a1e]">
          {activeLoan && liveLoan ? (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rc-sans text-[11px] font-black uppercase tracking-wider text-[#8a5a17]">
                  ● ACTIVE LOAN · REMAINING DEBT
                </span>
                <div className="flex items-center gap-1.5 font-mono">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                      liveLoan.liveLatePeriods > 0
                        ? 'border-rose-700 bg-[#ffe4d6] text-rose-800'
                        : 'border-[#1d2a1e]/40 bg-white text-[#1d2a1e]'
                    }`}
                  >
                    <AlertTriangle className="h-3 w-3" />
                    STRIKES: {liveLoan.liveLatePeriods}/6
                  </span>
                  {dueInfo && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[10px] font-bold ${
                        dueInfo.isOverdue || liveLoan.isDefaultedNow
                          ? 'border-rose-700 bg-[#ffe4d6] text-rose-800'
                          : 'border-[#8a5a17] bg-[#fff3c4] text-[#8a5a17]'
                      }`}
                    >
                      <Clock className="h-3 w-3" />
                      {dueInfo.label}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-baseline gap-2.5">
                <div className="tabular-nums text-3xl font-black text-[#1d2a1e]">
                  {formatUsdc(liveLoan.liveRemainingDebt)}{' '}
                  <span className="rc-sans text-sm font-black text-[#166534]">USDC</span>
                </div>
                {liveLoan.pendingPenaltyFee > 0n && (
                  <span className="rounded-md border border-rose-700 bg-[#ffe4d6] px-2 py-0.5 font-mono text-[10px] font-black text-rose-800">
                    +{formatUsdc(liveLoan.pendingPenaltyFee)} USDC LATE FEE
                  </span>
                )}
              </div>

              {/* Explicit Due Date & Principal Breakdown Matrix */}
              <div className="grid grid-cols-1 gap-2 rounded-xl border border-dashed border-[#1d2a1e]/50 bg-white p-3 font-mono text-xs sm:grid-cols-2">
                <div>
                  <div className="text-[10px] font-bold uppercase text-[#5a6a5a]">
                    PRINCIPAL + FEES ({liveLoan.liveLatePeriods} STRIKES)
                  </div>
                  <div className="tabular-nums mt-0.5 font-black text-[#1d2a1e]">
                    {formatUsdc(activeLoan.principal)} +{' '}
                    {formatUsdc(liveLoan.liveTotalOwed - activeLoan.principal)} ={' '}
                    {formatUsdc(liveLoan.liveTotalOwed)} USDC
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1 text-[10px] font-bold uppercase text-[#8a5a17]">
                    <CalendarClock className="h-3.5 w-3.5" />
                    {liveLoan.liveLatePeriods > 0
                      ? 'NEXT STRIKE WINDOW (IST)'
                      : '30-DAY MATURITY (IST)'}
                  </div>
                  <div className="tabular-nums mt-0.5 font-black text-[#1d2a1e]">
                    {formatUnixToIST(liveLoan.effectiveDueAt)}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between font-mono text-[11px] text-[#344433]">
                  <span>REPAID VIA WATERFALL / DIRECT</span>
                  <span className="tabular-nums font-black text-[#166534]">
                    {formatUsdc(repaidAmount)} / {formatUsdc(liveLoan.liveTotalOwed)} USDC (
                    {repaymentPct}%)
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#1d2a1e] bg-white">
                  <div
                    className="h-full rounded-full bg-[#166534] transition-all duration-500"
                    style={{ width: `${Math.min(100, repaymentPct)}%` }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div>
              <div className="rc-sans flex items-center justify-between text-[11px] font-bold">
                <span className="uppercase tracking-wider text-[#5a6a5a]">
                  AVAILABLE CREDIT CEILING
                </span>
                <span className="font-black text-[#166534]">
                  FEE: {formatBps(config.loanFeeBps)} · TERM: FIXED 30D
                </span>
              </div>

              <div className="tabular-nums mt-1.5 text-3xl font-black text-[#166534]">
                {formatUsdc(effectiveMaxBorrow)}{' '}
                <span className="rc-sans text-sm font-bold text-[#4a5a4a]">USDC</span>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[10px] font-bold text-[#1d2a1e]">
                <span className="rounded-md border border-[#1d2a1e]/40 bg-white px-2 py-0.5">
                  T1: ${formatUsdc(config.tier1Cap, 0)}
                </span>
                <span className="rounded-md border border-[#1d2a1e]/40 bg-white px-2 py-0.5">
                  T2: ${formatUsdc(config.tier2Cap, 0)}
                </span>
                <span className="rounded-md border border-[#1d2a1e]/40 bg-white px-2 py-0.5">
                  T3: ${formatUsdc(config.tier3Cap, 0)}
                </span>
                <span className="rounded-md border border-[#8a5a17] bg-[#fff3c4] px-2 py-0.5 text-[#8a5a17]">
                  T4 MAX: ${formatUsdc(config.tier4Cap, 0)}
                </span>
                <span className="rounded-md border border-[#166534] bg-[#dff2d6] px-2 py-0.5 text-[#166534]">
                  LP IDLE: ${formatUsdc(poolStats.availableLiquidity)}
                </span>
              </div>

              {!hasPoolLiquidity && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#1d2a1e]/40 bg-[#eef5e9] p-2.5 text-[11px] text-[#1d2a1e]">
                  <Droplets className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#166534]" />
                  <span>
                    <strong>LP Vault Liquidity is 0.00 USDC:</strong> Incoming remittances still
                    credit your wallet and build your score, but Liquidity Providers must supply
                    USDC in the{' '}
                    <button
                      type="button"
                      onClick={() => setActivePage('pool')}
                      className="font-black text-[#166534] underline"
                    >
                      Liquidity Pool
                    </button>{' '}
                    before zero-collateral credit draws can be funded.
                  </span>
                </div>
              )}

              <p className="mt-2.5 text-xs text-[#344433]">
                When active, on-time incoming remittances deduct{' '}
                <span className="font-bold text-[#8a5a17]">
                  {formatBps(config.waterfallSplitBps)}
                </span>{' '}
                of your total loan obligation, while overdue remittances automatically clear{' '}
                <span className="font-bold text-[#166534]">100%</span> of remaining debt.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Action Footer */}
      <div className="mt-5">
        {!isConnected ? (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] px-4 py-3 font-mono text-xs font-bold text-[#344433]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#8a5a17]" />
            <span>Connect your Freighter wallet to view credit eligibility and draw USDC.</span>
          </div>
        ) : isBanned ? (
          <div className="space-y-3 rounded-xl border-2 border-[#1d2a1e] bg-[#ffe4d6] p-4 text-xs text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e]">
            <div className="flex items-start gap-2">
              <Ban className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              <div>
                <div className="font-black text-rose-900">
                  Account &amp; SEP-12 Identity Suspended (6 Overdue Strikes)
                </div>
                <p className="mt-1 text-[#344433]">
                  To lift this ban and reimburse LP / First-Loss Backstop reserves, settle your
                  defaulted balance plus a <strong>50% rehabilitation fee</strong>. Your credit
                  history will reset to Tier 0 (0 cycles).
                </p>
                {defaultedDebt > 0n && (
                  <div className="tabular-nums mt-2 rounded-lg border border-[#1d2a1e]/40 bg-white px-3 py-2 font-mono text-[11px]">
                    DEBT: <strong>{formatUsdc(defaultedDebt)} USDC</strong> + 50% PENALTY:{' '}
                    <strong>{formatUsdc(rehabPenalty)} USDC</strong> ={' '}
                    <span className="font-black text-rose-800">
                      {formatUsdc(totalCurePayment)} USDC
                    </span>
                  </div>
                )}
              </div>
            </div>

            {rehabError && (
              <div className="rounded-lg border border-rose-700 bg-white px-3 py-2 text-[11px] font-bold text-rose-800">
                {rehabError}
              </div>
            )}

            <button
              type="button"
              onClick={handleLiftBan}
              disabled={isRehabbing}
              className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#f3c969] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRehabbing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Signing Rehabilitation Settlement...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {totalCurePayment > 0n
                      ? `Lift Ban & Reset Credit (${formatUsdc(totalCurePayment)} USDC)`
                      : 'Lift Ban & Reset Credit'}
                  </span>
                </>
              )}
            </button>
          </div>
        ) : activeLoan && liveLoan ? (
          <div className="rc-sans grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onOpenRepay(true)}
              className="inline-flex items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>Pay Full ({formatUsdc(liveLoan.liveRemainingDebt)} USDC)</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenRepay(false)}
              className="inline-flex items-center justify-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-white px-4 py-3 text-xs font-black uppercase tracking-wider text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e] transition hover:bg-[#eef5e9]"
            >
              <span>Partial / Custom</span>
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
        ) : !isKycOk ? (
          <button
            type="button"
            onClick={() => setActivePage('kyc')}
            className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#f3c969] px-4 py-3 text-xs font-black uppercase tracking-wider text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
          >
            <ShieldAlert className="h-4 w-4 text-[#8a5a17]" />
            <span>Complete SEP-12 KYC to Unlock Borrowing</span>
          </button>
        ) : hasActiveLpPosition ? (
          <div className="space-y-2.5 rounded-xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-3.5 text-xs text-[#1d2a1e]">
            <div className="flex items-start gap-2">
              <Droplets className="mt-0.5 h-4 w-4 shrink-0 text-[#166534]" />
              <span>
                You currently hold <strong>{formatUsdc(lpDeposit)} USDC</strong> in the LP Vault.
                Borrowing is disabled while supplying liquidity — withdraw your LP funds instead.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActivePage('pool')}
              className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5"
            >
              <Droplets className="h-4 w-4" />
              <span>Withdraw Your LP Liquidity ({formatUsdc(lpDeposit)} USDC)</span>
            </button>
          </div>
        ) : profile.needsCleanCycle ? (
          <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] px-4 py-3 text-xs font-bold text-[#8a5a17]">
            <Clock className="h-4 w-4 shrink-0 text-[#8a5a17]" />
            <span>
              Previous loan was repaid late. Complete <strong>1 clean remittance cycle</strong> to
              unlock your next borrow.
            </span>
          </div>
        ) : cooldownRemaining > 0 ? (
          <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#eef5e9] px-4 py-3 font-mono text-xs font-bold text-[#166534]">
            <Clock className="h-4 w-4 shrink-0 text-[#166534]" />
            <span>
              POST-REPAYMENT COOLDOWN: UNLOCKS IN <strong>{cooldownRemaining}S</strong>
            </span>
          </div>
        ) : !hasPoolLiquidity ? (
          <button
            type="button"
            onClick={() => setActivePage('pool')}
            className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-4 py-3 text-xs font-black uppercase tracking-wider text-[#8a5a17] shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
          >
            <Droplets className="h-4 w-4 text-[#8a5a17]" />
            <span>LP Pool Empty (0 USDC) · Supply Liquidity First</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenBorrow}
            disabled={!isEligible}
            className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-3.5 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#d5d0be] disabled:text-[#6a7268] disabled:shadow-none"
          >
            <Sparkles className="h-4 w-4" />
            <span>
              {isEligible
                ? `Draw Instant USDC Credit (Up to ${formatUsdc(effectiveMaxBorrow)} USDC)`
                : `Complete ${config.minCyclesRequired} Remittance Cycles (${profile.remittanceCycles}/${config.minCyclesRequired})`}
            </span>
          </button>
        )}
      </div>
    </div>
  );
};