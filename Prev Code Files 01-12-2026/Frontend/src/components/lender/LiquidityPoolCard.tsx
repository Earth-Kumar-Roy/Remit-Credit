import React, { useEffect, useRef, useState } from 'react';
import {
  Coins,
  ArrowDownToLine,
  ArrowUpFromLine,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  Lock,
  PieChart,
} from 'lucide-react';
import { useWallet } from '@/context/WalletContext';
import {
  LpPositionBreakdown,
  PoolStatsData,
  ProtocolConfigData,
} from '@/hooks/useBorrowerProfile';
import { KycStanding } from '@/hooks/useKycStatus';
import { useRemitContract } from '@/hooks/useRemitContract';
import { formatBps, formatUsdc, parseUsdcToStroops } from '@/utils/stroops';

interface LiquidityPoolCardProps {
  isConnected: boolean;
  hasActiveLoan?: boolean;
  kycStatus?: KycStanding;
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
  usdcBalance: bigint;
  lpDeposit: bigint;
  lpShares: bigint;
  lpPosition?: LpPositionBreakdown;
  onSuccess: () => Promise<void>;
}

const MIN_LP_SUPPLY_STROOPS = 1_000_000_000n; // 100.00 USDC minimum LP supply

export const LiquidityPoolCard: React.FC<LiquidityPoolCardProps> = ({
  isConnected,
  hasActiveLoan = false,
  kycStatus = 'UNVERIFIED',
  poolStats,
  config,
  usdcBalance,
  lpDeposit,
  lpShares,
  lpPosition,
  onSuccess,
}) => {
  const { setActivePage } = useWallet();
  const { depositLiquidity, withdrawLiquidity } = useRemitContract();
  const [tab, setTab] = useState<'deposit' | 'withdraw'>(
    hasActiveLoan ? 'withdraw' : 'deposit'
  );
  const [amountInput, setAmountInput] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null
  );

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

  const titleWords = ['Your', 'LP', 'Position', '&', 'Pro-Rata', 'Analytics'];
  const isKycVerified = isConnected && kycStatus === 'VERIFIED';

  useEffect(() => {
    if (hasActiveLoan && tab === 'deposit') {
      setTab('withdraw');
      setAmountInput('');
    }
  }, [hasActiveLoan, tab]);

  const utilizationPct =
    poolStats.totalLiquidity > 0n
      ? ((Number(poolStats.totalLent) / Number(poolStats.totalLiquidity)) * 100).toFixed(1)
      : '0.0';

  const idleRatioPct =
    poolStats.totalLiquidity > 0n
      ? ((Number(poolStats.availableLiquidity) / Number(poolStats.totalLiquidity)) * 100).toFixed(1)
      : '0.0';

  const poolSharePct =
    poolStats.totalShares > 0n
      ? ((Number(lpShares) / Number(poolStats.totalShares)) * 100).toFixed(2)
      : '0.00';

  // Pro-rata position analytics
  const shareValue = lpPosition ? lpPosition.shareValue : lpDeposit;
  const netSupplied = lpPosition ? lpPosition.netPrincipalDeposited : shareValue;
  const netPnl = lpPosition ? lpPosition.netProfitOrLoss : 0n;
  const lockedInLoans =
    lpPosition
      ? lpPosition.lockedInActiveLoans
      : poolStats.totalShares > 0n
      ? (lpShares * poolStats.totalLent) / poolStats.totalShares
      : 0n;
  const withdrawableNow =
    lpPosition
      ? lpPosition.withdrawableNow
      : poolStats.totalShares > 0n
      ? (lpShares * poolStats.availableLiquidity) / poolStats.totalShares
      : 0n;

  // Individual LP percentage metrics
  const netRoiPct =
    netSupplied > 0n
      ? ((Number(netPnl) / Number(netSupplied)) * 100).toFixed(2)
      : '0.00';
  const withdrawablePctOfPos =
    shareValue > 0n
      ? ((Number(withdrawableNow) / Number(shareValue)) * 100).toFixed(1)
      : '0.0';
  const deployedPctOfPos =
    shareValue > 0n
      ? ((Number(lockedInLoans) / Number(shareValue)) * 100).toFixed(1)
      : '0.0';

  const maxActionStroops =
    tab === 'deposit' ? (hasActiveLoan ? 0n : usdcBalance) : withdrawableNow;

  // Check if typed deposit amount is below the 100 USDC minimum
  let parsedInputStroops: bigint | null = null;
  if (amountInput.trim()) {
    try {
      parsedInputStroops = parseUsdcToStroops(amountInput);
    } catch {
      parsedInputStroops = null;
    }
  }

  const isDepositBelowMin =
    tab === 'deposit' &&
    amountInput.trim().length > 0 &&
    parsedInputStroops !== null &&
    parsedInputStroops < MIN_LP_SUPPLY_STROOPS;

  const isDepositBalanceBelowMin =
    isConnected &&
    isKycVerified &&
    tab === 'deposit' &&
    !hasActiveLoan &&
    usdcBalance < MIN_LP_SUPPLY_STROOPS;

  const handleFillMax = () => {
    const whole = maxActionStroops / 10_000_000n;
    const frac = (maxActionStroops % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
    setAmountInput(frac ? `${whole}.${frac}` : whole.toString());
    setStatusMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);

    try {
      if (!isConnected) {
        throw new Error('Connect your Freighter wallet first.');
      }

      if (!isKycVerified) {
        throw new Error(
          kycStatus === 'BANNED'
            ? 'Wallet is suspended due to hitting 6 overdue loan strikes.'
            : 'Complete SEP-12 KYC verification before supplying or withdrawing LP liquidity.'
        );
      }

      if (tab === 'deposit' && hasActiveLoan) {
        throw new Error('Repay your active loan before supplying liquidity to the LP vault.');
      }

      const stroops = parseUsdcToStroops(amountInput);
      if (tab === 'deposit' && stroops < MIN_LP_SUPPLY_STROOPS) {
        throw new Error('Minimum liquidity supply amount is 100.00 USDC.');
      }

      if (stroops > maxActionStroops) {
        throw new Error(
          tab === 'deposit'
            ? `Exceeds wallet USDC balance of ${formatUsdc(maxActionStroops)} USDC.`
            : `Exceeds your pro-rata withdrawable idle cash of ${formatUsdc(maxActionStroops)} USDC.`
        );
      }

      setIsSubmitting(true);
      if (tab === 'deposit') {
        await depositLiquidity(stroops);
        setStatusMsg({
          type: 'success',
          text: `Supplied ${formatUsdc(stroops)} USDC into the liquidity vault.`,
        });
      } else {
        const effectiveWithdrawStroops =
          poolStats.totalLent === 0n && stroops >= shareValue
            ? poolStats.totalLiquidity
            : stroops;

        await withdrawLiquidity(
          effectiveWithdrawStroops,
          poolStats.totalLiquidity,
          poolStats.totalShares,
          lpShares
        );
        setStatusMsg({
          type: 'success',
          text: `Withdrew ${formatUsdc(stroops)} USDC (pro-rata principal + yield) from the vault.`,
        });
      }

      setAmountInput('');
      await onSuccess();
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'LP transaction failed.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 text-[#1d2a1e]">
      {/* Uncovered Default Drawdown Notice */}
      {poolStats.uncoveredLpLoss > 0n && (
        <div className="flex items-start gap-3 rounded-2xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-4 text-xs shadow-[4px_4px_0_#1d2a1e]">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#8a5a17]" />
          <div>
            <div className="font-black text-[#1d2a1e]">
              Temporary Default Drawdown Active: {formatUsdc(poolStats.uncoveredLpLoss)} USDC
            </div>
            <p className="mt-1 text-[#344433]">
              A defaulted loan exceeded the First-Loss Backstop Reserve, temporarily reducing LP
              share values by <strong>{formatUsdc(poolStats.uncoveredLpLoss)} USDC</strong>. When
              the suspended borrower settles their rehabilitation payment (+50% penalty), LP
              capital and accrued default fees are reimbursed <strong>first</strong> before
              replenishing the Backstop.
            </p>
          </div>
        </div>
      )}

      {/* Global Vault Telemetry Slabs (5 Paper Cards) */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-4 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#5a6a5a]">
            <span>[01] TOTAL VAULT TVL</span>
            <span className="text-[#166534]">100%</span>
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-black text-[#1d2a1e]">
            ${formatUsdc(poolStats.totalLiquidity)}
          </div>
          <div className="rc-sans mt-1 text-[10px] font-bold text-[#5a6a5a]">
            IDLE + DEPLOYED USDC
          </div>
        </div>

        <div className="rounded-2xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-4 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#8a5a17]">
            <span>[02] ACTIVE LOANS</span>
            <span>{utilizationPct}%</span>
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-black text-[#8a5a17]">
            ${formatUsdc(poolStats.totalLent)}
          </div>
          <div className="rc-sans mt-1 text-[10px] font-bold text-[#4a5a4a]">
            UTILIZATION: {utilizationPct}%
          </div>
        </div>

        <div className="rounded-2xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-4 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#166534]">
            <span>[03] IDLE LIQUIDITY</span>
            <span>{idleRatioPct}%</span>
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-black text-[#166534]">
            ${formatUsdc(poolStats.availableLiquidity)}
          </div>
          <div className="rc-sans mt-1 text-[10px] font-bold text-[#4a5a4a]">
            AVAILABLE ({idleRatioPct}%)
          </div>
        </div>

        <div className="rounded-2xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-4 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#5a6a5a]">
            <span>[04] CUMULATIVE YIELD</span>
            <span className="text-[#8a5a17]">{formatBps(config.loanFeeBps)}</span>
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-black text-[#1d2a1e]">
            ${formatUsdc(poolStats.totalYieldEarned)}
          </div>
          <div className="rc-sans mt-1 text-[10px] font-bold text-[#5a6a5a]">REALIZED LP FEES</div>
        </div>

        <div className="rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] p-4 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#166534]">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5" />
              [05] BACKSTOP SHIELD
            </span>
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-black text-[#166534]">
            ${formatUsdc(poolStats.backstopReserve)}
          </div>
          <div className="rc-sans mt-1 text-[10px] font-bold text-[#344433]">
            {formatBps(config.remitFeeBps)} WIRE + {formatBps(config.backstopFeeBps)} FEE
          </div>
        </div>
      </div>

      {/* Personal LP Position & Pro-Rata Analytics Sheet */}
      <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] sm:p-8">
        <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
          ⌜ PERSONAL_LP_VAULT // PRO_RATA_SHARE: {poolSharePct}% ⌝
        </span>

        {/* Position Header */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 pb-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#fff3c4] shadow-[3px_3px_0_#1d2a1e]">
              <Coins className="h-6 w-6 text-[#8a5a17]" />
            </div>
            <div>
              <div className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#8a5a17]">
                ◈ INDIVIDUAL LP EQUITY &amp; YIELD TELEMETRY
              </div>
              <h3
                ref={headingRef}
                key={dropKey}
                className="mt-0.5 text-xl font-black text-[#1d2a1e]"
                aria-label="Your LP Position & Pro-Rata Analytics"
              >
                {titleWords.map((w, i) => (
                  <span
                    key={i}
                    className="rc-word mr-[0.24em]"
                    style={{ animationDelay: `${i * 0.14}s` }}
                  >
                    {w}
                  </span>
                ))}
              </h3>
              <p className="text-xs text-[#344433]">
                You own <strong className="text-[#166534]">{poolSharePct}%</strong> of total vault
                shares · Idle cash and active loans scale pro-rata with your pool share
              </p>
            </div>
          </div>

          {/* Highlighted Pool Ownership & Immediate Liquidity Badges */}
          <div className="rc-ledger flex flex-wrap items-center gap-4 rounded-2xl border-2 border-[#1d2a1e] px-4 py-3 font-mono shadow-[3px_3px_0_#1d2a1e]">
            <div>
              <div className="rc-sans flex items-center gap-1 text-[10px] font-black uppercase text-[#5a6a5a]">
                <PieChart className="h-3 w-3 text-[#166534]" />
                <span>Pool Ownership</span>
              </div>
              <div className="tabular-nums mt-0.5 text-lg font-black text-[#1d2a1e]">
                {poolSharePct}%
              </div>
            </div>

            <div className="h-8 w-px bg-[#1d2a1e]/30" />

            <div>
              <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
                Withdrawable Now ({withdrawablePctOfPos}%)
              </div>
              <div className="tabular-nums mt-0.5 text-lg font-black text-[#166534]">
                ${formatUsdc(withdrawableNow)} USDC
              </div>
            </div>
          </div>
        </div>

        {/* 4-Metric Individual LP Breakdown */}
        <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black uppercase text-[#5a6a5a]">
              <span>Net Principal Supplied</span>
              <span className="rounded border border-[#1d2a1e]/30 bg-white px-1.5 py-0.5 text-[#1d2a1e]">
                100% BASIS
              </span>
            </div>
            <div className="tabular-nums mt-1.5 text-lg font-black text-[#1d2a1e]">
              ${formatUsdc(netSupplied)} USDC
            </div>
            <div className="rc-sans mt-1 text-[10px] font-bold text-[#5a6a5a]">
              Your net deposited capital
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#eef5e9] p-4">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black uppercase text-[#166534]">
              <span>Total Share Entitlement</span>
              <span className="rounded border border-[#166534] bg-white px-1.5 py-0.5 font-black text-[#166534]">
                {poolSharePct}% POOL
              </span>
            </div>
            <div className="tabular-nums mt-1.5 text-lg font-black text-[#166534]">
              ${formatUsdc(shareValue)} USDC
            </div>
            <div className="rc-sans mt-1 text-[10px] font-bold text-[#4a5a4a]">
              Principal + pro-rata yield/loss
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#dff2d6] p-4">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black uppercase text-[#166534]">
              <span>Net Yield / Drawdown</span>
              <span
                className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-black ${
                  netPnl >= 0n
                    ? 'border-[#166534] bg-white text-[#166534]'
                    : 'border-rose-700 bg-[#ffe4d6] text-rose-800'
                }`}
              >
                {netPnl >= 0n ? (
                  <TrendingUp className="h-3 w-3" />
                ) : (
                  <TrendingDown className="h-3 w-3" />
                )}
                {netPnl >= 0n ? `+${netRoiPct}%` : `${netRoiPct}%`}
              </span>
            </div>
            <div
              className={`tabular-nums mt-1.5 text-lg font-black ${
                netPnl >= 0n ? 'text-[#166534]' : 'text-rose-800'
              }`}
            >
              {netPnl >= 0n ? `+$${formatUsdc(netPnl)}` : `-$${formatUsdc(-netPnl)}`} USDC
            </div>
            <div className="rc-sans mt-1 text-[10px] font-bold text-[#344433]">
              {netPnl >= 0n ? `Net return (${netRoiPct}%)` : 'Pending default recovery'}
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fff3c4] p-4">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black uppercase text-[#8a5a17]">
              <span>Deployed in Loans</span>
              <span className="inline-flex items-center gap-1 rounded border border-[#8a5a17] bg-white px-1.5 py-0.5 font-black text-[#8a5a17]">
                <Lock className="h-3 w-3" />
                {deployedPctOfPos}%
              </span>
            </div>
            <div className="tabular-nums mt-1.5 text-lg font-black text-[#8a5a17]">
              ${formatUsdc(lockedInLoans)} USDC
            </div>
            <div className="rc-sans mt-1 text-[10px] font-bold text-[#4a5a4a]">
              {deployedPctOfPos}% locked · {withdrawablePctOfPos}% idle
            </div>
          </div>
        </div>

        {/* SEP-12 KYC Required Notice */}
        {isConnected && !isKycVerified && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-3.5 text-xs font-bold text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e]">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-[#8a5a17]" />
              <span>
                {kycStatus === 'BANNED'
                  ? 'Account Suspended (6 Overdue Strikes): LP deposits and withdrawals are disabled.'
                  : 'SEP-12 KYC Required: Complete identity verification before supplying or withdrawing USDC in the LP Vault.'}
              </span>
            </div>
            {kycStatus !== 'BANNED' && (
              <button
                type="button"
                onClick={() => setActivePage('kyc')}
                className="rc-sans inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#f3c969] px-4 py-1.5 text-[11px] font-black uppercase tracking-wider text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Verify KYC Now</span>
              </button>
            )}
          </div>
        )}

        {/* Ongoing Loan Warning Banner */}
        {isConnected && isKycVerified && hasActiveLoan && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-3.5 text-xs font-bold text-[#8a5a17]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#8a5a17]" />
            <span>
              <strong>Active Loan Ongoing:</strong> You cannot supply new liquidity to the LP
              Vault while you have an active borrower loan. Settle your active loan in the
              Borrower Vault first.
            </span>
          </div>
        )}

        {/* Deposit / Withdraw Controls */}
        <div className="mt-6 border-t-2 border-dashed border-[#1d2a1e]/30 pt-5">
          <div className="rc-sans flex gap-2.5">
            <button
              type="button"
              disabled={!isKycVerified || hasActiveLoan}
              onClick={() => {
                setTab('deposit');
                setStatusMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] px-4 py-2 text-xs font-black uppercase tracking-wider transition disabled:cursor-not-allowed disabled:opacity-45 ${
                tab === 'deposit'
                  ? 'bg-[#166534] text-white shadow-[2px_2px_0_#1d2a1e]'
                  : 'bg-[#fffdf4] text-[#1d2a1e] hover:bg-[#eef5e9]'
              }`}
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              <span>Supply USDC</span>
            </button>

            <button
              type="button"
              disabled={!isKycVerified}
              onClick={() => {
                setTab('withdraw');
                setStatusMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] px-4 py-2 text-xs font-black uppercase tracking-wider transition disabled:cursor-not-allowed disabled:opacity-45 ${
                tab === 'withdraw'
                  ? 'bg-[#f3c969] text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e]'
                  : 'bg-[#fffdf4] text-[#1d2a1e] hover:bg-[#eef5e9]'
              }`}
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>Withdraw USDC</span>
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 max-w-lg space-y-4">
            <div>
              <div className="rc-sans mb-1.5 flex items-center justify-between text-xs font-bold">
                <span className="text-[#4a5a4a]">
                  {tab === 'deposit'
                    ? 'SUPPLY AMOUNT (MIN 100 USDC)'
                    : `WITHDRAW AMOUNT (${withdrawablePctOfPos}% IDLE CASH)`}
                </span>
                <button
                  type="button"
                  onClick={handleFillMax}
                  disabled={!isKycVerified || (tab === 'deposit' && hasActiveLoan)}
                  className="tabular-nums font-black text-[#166534] underline disabled:opacity-50"
                >
                  MAX: {formatUsdc(maxActionStroops)} USDC
                </button>
              </div>

              <div className="relative">
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={tab === 'deposit' ? '100.00' : '50.00'}
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setStatusMsg(null);
                  }}
                  disabled={!isKycVerified || isSubmitting || (tab === 'deposit' && hasActiveLoan)}
                  className="tabular-nums w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-4 py-3 pr-16 font-mono text-base font-black text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:opacity-50"
                />
                <span className="rc-sans pointer-events-none absolute inset-y-0 right-4 flex items-center text-xs font-black text-[#166534]">
                  USDC
                </span>
              </div>
            </div>

            {isDepositBelowMin && (
              <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-3 text-xs font-bold text-[#8a5a17]">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#8a5a17]" />
                <span>
                  Minimum liquidity supply deposit is <strong>100.00 USDC</strong>.
                </span>
              </div>
            )}

            {isDepositBalanceBelowMin && !isDepositBelowMin && (
              <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-3 text-xs font-bold text-[#8a5a17]">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#8a5a17]" />
                <span>
                  Minimum LP supply is <strong>100.00 USDC</strong> (your current wallet balance is{' '}
                  <strong>{formatUsdc(usdcBalance)} USDC</strong>).
                </span>
              </div>
            )}

            {statusMsg && (
              <div
                className={`flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] p-3 text-xs font-bold ${
                  statusMsg.type === 'error'
                    ? 'bg-[#ffe4d6] text-[#7f1d1d]'
                    : 'bg-[#dff2d6] text-[#166534]'
                }`}
              >
                {statusMsg.type === 'error' ? (
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#166534]" />
                )}
                <span>{statusMsg.text}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={
                !isConnected ||
                !isKycVerified ||
                isSubmitting ||
                !amountInput.trim() ||
                isDepositBelowMin ||
                (tab === 'deposit' && hasActiveLoan)
              }
              className="rc-sans inline-flex items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-6 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#d5d0be] disabled:text-[#6a7268] disabled:shadow-none"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {!isConnected
                  ? 'Connect Freighter Wallet'
                  : !isKycVerified
                  ? kycStatus === 'BANNED'
                    ? 'Account Suspended (6 Strikes)'
                    : 'Complete SEP-12 KYC First'
                  : tab === 'deposit'
                  ? hasActiveLoan
                    ? 'Settle Active Loan Before Depositing'
                    : 'Deposit USDC Liquidity'
                  : 'Withdraw Pro-Rata USDC'}
              </span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};