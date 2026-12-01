import React, { useEffect, useState } from 'react';
import {
  X,
  ArrowRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  Lock,
  Sparkles,
} from 'lucide-react';
import { projectLiveLoanState } from '@/components/borrower/VaultCard';
import {
  ActiveLoanData,
  BorrowerProfileData,
  PoolStatsData,
  ProtocolConfigData,
} from '@/hooks/useBorrowerProfile';
import { useRemitContract } from '@/hooks/useRemitContract';
import { formatBps, formatUnixToIST, formatUsdc, parseUsdcToStroops } from '@/utils/stroops';

interface BorrowModalProps {
  isOpen: boolean;
  mode: 'borrow' | 'repay';
  prefillFullRepay?: boolean;
  profile: BorrowerProfileData;
  activeLoan: ActiveLoanData | null;
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
  usdcBalance: bigint;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

const FIXED_LOAN_DURATION_SECS = 2_592_000; // Fixed 30-day loan maturity

function stroopsToInputString(stroops: bigint): string {
  if (stroops <= 0n) return '';
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

export const BorrowModal: React.FC<BorrowModalProps> = ({
  isOpen,
  mode,
  prefillFullRepay = false,
  profile,
  activeLoan,
  poolStats,
  config,
  usdcBalance,
  onClose,
  onSuccess,
}) => {
  const { requestLoan, repayDirect } = useRemitContract();
  const [amountInput, setAmountInput] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txDone, setTxDone] = useState<boolean>(false);
  const [titleDropKey, setTitleDropKey] = useState<number>(0);

  const nowSecs = BigInt(Math.floor(Date.now() / 1000));
  const liveLoan = activeLoan ? projectLiveLoanState(activeLoan, config, nowSecs) : null;

  const maxBorrowable =
    profile.maxCreditLimit < poolStats.availableLiquidity
      ? profile.maxCreditLimit
      : poolStats.availableLiquidity;

  const liveDebt = liveLoan ? liveLoan.liveRemainingDebt : 0n;
  const maxRepayable = liveLoan
    ? liveDebt < usdcBalance
      ? liveDebt
      : usdcBalance
    : 0n;

  const ceilingStroops = mode === 'borrow' ? maxBorrowable : maxRepayable;

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setTxDone(false);
    setTitleDropKey((k) => k + 1);

    if (mode === 'repay' && prefillFullRepay && ceilingStroops > 0n) {
      setAmountInput(stroopsToInputString(ceilingStroops));
    } else {
      setAmountInput('');
    }
  }, [isOpen, mode, prefillFullRepay, ceilingStroops]);

  if (!isOpen) return null;

  let parsedStroops = 0n;
  try {
    if (amountInput.trim()) {
      parsedStroops = parseUsdcToStroops(amountInput);
    }
  } catch {
    parsedStroops = 0n;
  }

  const feeBps = BigInt(config.loanFeeBps || 250);
  const originationFeeStroops =
    mode === 'borrow' && parsedStroops > 0n ? (parsedStroops * feeBps) / 10_000n : 0n;
  const totalRepaymentObligation = parsedStroops + originationFeeStroops;
  const perStrikePenaltyStroops =
    mode === 'borrow' && parsedStroops > 0n ? (parsedStroops * feeBps) / 10_000n : 0n;
  const maxSixStrikeDebtStroops = totalRepaymentObligation + perStrikePenaltyStroops * 6n;

  const estimatedDueUnix = Math.floor(Date.now() / 1000) + FIXED_LOAN_DURATION_SECS;

  const modalTitle =
    mode === 'borrow'
      ? 'Draw Instant USDC Credit'
      : prefillFullRepay
      ? 'Pay Full Loan at Once'
      : 'Direct Wallet Repayment';

  const handleSetFraction = (pct: bigint) => {
    const target = (ceilingStroops * pct) / 100n;
    setAmountInput(stroopsToInputString(target));
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    try {
      const stroops = parseUsdcToStroops(amountInput);
      if (stroops > ceilingStroops) {
        throw new Error(
          mode === 'borrow'
            ? `Amount exceeds available limit of ${formatUsdc(ceilingStroops)} USDC.`
            : `Amount exceeds max payable balance of ${formatUsdc(ceilingStroops)} USDC.`
        );
      }

      setIsSubmitting(true);
      if (mode === 'borrow') {
        await requestLoan(stroops, BigInt(FIXED_LOAN_DURATION_SECS));
      } else {
        await repayDirect(stroops);
      }

      setTxDone(true);
      await onSuccess();
      setTimeout(() => {
        setTxDone(false);
        setAmountInput('');
        onClose();
      }, 1100);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transaction rejected or failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="rc-human fixed inset-0 z-50 flex items-center justify-center bg-[#1d2a1e]/75 p-4 text-[#1d2a1e] backdrop-blur-sm">
      <style>{`
        .rc-human{font-family: Georgia,'Times New Roman',serif}
        .rc-sans{font-family: ui-sans-serif,system-ui,sans-serif}
        .rc-hand{font-family:'Segoe Print','Bradley Hand','Comic Sans MS',cursive}
        .rc-paper{background:#f7f1de;background-image:radial-gradient(#1d2a1e12 1px,transparent 1px);background-size:22px 22px}
        .rc-ledger{background:repeating-linear-gradient(#fffdf4 0,#fffdf4 31px,#cbd5c8 31px,#fffdf4 32px)}
        @keyframes rc-word{0%{transform:translateY(-42px) rotate(-6deg);opacity:0}25%{opacity:1}100%{transform:translateY(0) rotate(0deg);opacity:1}}
        .rc-word{display:inline-block;opacity:0;animation:rc-word 1.2s cubic-bezier(.2,.9,.3,1.2) forwards}
      `}</style>

      <div className="rc-paper relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e]">
        <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
          ⌜ TX_EXEC // {mode === 'borrow' ? 'BORROW_30D_V3' : 'REPAY_V3'} ⌝
        </span>

        <div className="mt-2 flex items-start justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
          <div>
            <div className="rc-sans flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-[#8a5a17]">
              <Sparkles className="h-3 w-3" />
              <span>{mode === 'borrow' ? 'SOROBAN 30-DAY CREDIT DRAW' : 'DIRECT VAULT SETTLEMENT'}</span>
            </div>
            <h3
              key={titleDropKey}
              className="mt-0.5 text-xl font-black tracking-tight text-[#1d2a1e]"
              aria-label={modalTitle}
            >
              {modalTitle.split(' ').map((w, i) => (
                <span
                  key={i}
                  className="rc-word mr-[0.24em]"
                  style={{ animationDelay: `${i * 0.14}s` }}
                >
                  {w}
                </span>
              ))}
            </h3>
            <p className="mt-0.5 text-xs text-[#344433]">
              {mode === 'borrow'
                ? '0% crypto collateral · Fixed 30-day maturity · Auto-repaid via remittance waterfall'
                : 'Settle active loan balance directly from your Freighter USDC wallet'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] p-1.5 text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:bg-[#ffe4d6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <div className="rc-sans mb-1.5 flex items-center justify-between text-[11px] font-black">
              <label htmlFor="modal-usdc-input" className="uppercase tracking-wider text-[#1d2a1e]">
                01 // Amount (USDC)
              </label>
              <button
                type="button"
                onClick={() => handleSetFraction(100n)}
                className="tabular-nums font-black text-[#166534] underline underline-offset-2 hover:opacity-80"
              >
                {mode === 'repay' ? 'FULL PAYOFF:' : 'MAX LIMIT:'} {formatUsdc(ceilingStroops)} USDC
              </button>
            </div>

            <div className="relative">
              <input
                id="modal-usdc-input"
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setErrorMsg(null);
                }}
                disabled={isSubmitting || txDone}
                className="tabular-nums w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-4 py-3 pr-16 font-mono text-lg font-black text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
              />
              <span className="rc-sans pointer-events-none absolute inset-y-0 right-4 flex items-center text-xs font-black text-[#166534]">
                USDC
              </span>
            </div>

            <div className="rc-sans mt-2 grid grid-cols-4 gap-1.5">
              {[25n, 50n, 75n, 100n].map((pct) => (
                <button
                  key={pct.toString()}
                  type="button"
                  onClick={() => handleSetFraction(pct)}
                  className="rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] py-1.5 text-[11px] font-black text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:bg-[#eef5e9]"
                >
                  {pct === 100n && mode === 'repay' ? '100% FULL' : `${pct.toString()}%`}
                </button>
              ))}
            </div>
          </div>

          {mode === 'borrow' ? (
            <>
              {/* Fixed 30-Day Maturity & Obligation Breakdown */}
              <div className="rc-ledger space-y-2.5 rounded-xl border-2 border-[#1d2a1e] p-3.5 font-mono text-xs shadow-[3px_3px_0_#1d2a1e]">
                <div className="flex items-center justify-between border-b border-dashed border-[#1d2a1e]/40 pb-2">
                  <span className="rc-sans inline-flex items-center gap-1.5 font-bold text-[#1d2a1e]">
                    <Lock className="h-3.5 w-3.5 text-[#166534]" />
                    FIXED MATURITY TERM
                  </span>
                  <span className="rounded-full border border-[#166534] bg-[#dff2d6] px-2.5 py-0.5 font-bold text-[#166534]">
                    30 DAYS (FIXED)
                  </span>
                </div>

                <div className="flex justify-between text-[#344433]">
                  <span>PRINCIPAL DRAWN (100%)</span>
                  <span className="tabular-nums font-bold text-[#1d2a1e]">
                    {formatUsdc(parsedStroops)} USDC
                  </span>
                </div>

                <div className="flex justify-between text-[#344433]">
                  <span>
                    ORIGINATION FEE ({formatBps(config.loanFeeBps)} · 80% LP / 20% BS)
                  </span>
                  <span className="tabular-nums font-bold text-[#8a5a17]">
                    +{formatUsdc(originationFeeStroops)} USDC
                  </span>
                </div>

                <div className="flex justify-between text-[#344433]">
                  <span>WATERFALL AUTO-REPAY</span>
                  <span className="tabular-nums font-bold text-[#166534]">
                    {formatBps(config.waterfallSplitBps)} on-time · 100% overdue
                  </span>
                </div>

                <div className="flex justify-between text-[#344433]">
                  <span className="inline-flex items-center gap-1">
                    <CalendarClock className="h-3.5 w-3.5 text-[#8a5a17]" />
                    MATURITY DUE (IST)
                  </span>
                  <span className="tabular-nums font-bold text-[#8a5a17]">
                    {formatUnixToIST(estimatedDueUnix)}
                  </span>
                </div>

                <div className="flex justify-between border-t-2 border-dashed border-[#1d2a1e]/40 pt-2 font-black text-[#1d2a1e]">
                  <span>TOTAL ON-TIME OBLIGATION</span>
                  <span className="tabular-nums text-[#166534]">
                    {formatUsdc(totalRepaymentObligation)} USDC
                  </span>
                </div>
              </div>

              {/* Overdue Strike Escalation Schedule */}
              <div className="space-y-1.5 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-3.5 text-xs text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e]">
                <div className="rc-sans flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#8a5a17]">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#8a5a17]" />
                  <span>Overdue Strike Escalation (6-Strike Guard)</span>
                </div>
                <p className="text-[11px] leading-relaxed text-[#344433]">
                  If unpaid after 30 days, each elapsed 30-day overdue period adds{' '}
                  <strong className="text-[#8a5a17]">+{formatBps(config.loanFeeBps)}</strong>{' '}
                  ({parsedStroops > 0n ? `+${formatUsdc(perStrikePenaltyStroops)} USDC` : '2.5% of principal'})
                  to your debt up to <strong>6 strikes</strong>
                  {parsedStroops > 0n
                    ? ` (max ${formatUsdc(maxSixStrikeDebtStroops)} USDC at Strike 6)`
                    : ''}
                  . At <strong>6/6 strikes</strong>, your wallet and SEP-12 ID are suspended until
                  rehabilitated with a <strong>+50% cure penalty</strong>.
                </p>
              </div>
            </>
          ) : (
            activeLoan &&
            liveLoan && (
              <div className="rc-ledger space-y-2 rounded-xl border-2 border-[#1d2a1e] p-3.5 font-mono text-xs shadow-[3px_3px_0_#1d2a1e]">
                <div className="flex justify-between text-[#344433]">
                  <span>INITIAL DUE (IST)</span>
                  <span className="tabular-nums font-bold text-[#8a5a17]">
                    {formatUnixToIST(activeLoan.dueAt)}
                  </span>
                </div>
                {liveLoan.liveLatePeriods > 0 && (
                  <div className="flex justify-between text-rose-700">
                    <span>OVERDUE STRIKES</span>
                    <span className="tabular-nums font-black">
                      {liveLoan.liveLatePeriods}/6 (+{formatUsdc(liveLoan.pendingPenaltyFee)} USDC)
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-[#344433]">
                  <span>LIVE REMAINING DEBT</span>
                  <span className="tabular-nums font-bold text-[#1d2a1e]">
                    {formatUsdc(liveDebt)} USDC
                  </span>
                </div>
                <div className="flex justify-between border-t-2 border-dashed border-[#1d2a1e]/40 pt-2 text-[#344433]">
                  <span>POST-PAYMENT DEBT</span>
                  <span className="tabular-nums font-black text-[#166534]">
                    {formatUsdc(liveDebt > parsedStroops ? liveDebt - parsedStroops : 0n)} USDC{' '}
                    {parsedStroops >= liveDebt ? '[CLOSED]' : ''}
                  </span>
                </div>
              </div>
            )
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#ffe4d6] p-3 text-xs font-bold text-[#7f1d1d]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              <span>{errorMsg}</span>
            </div>
          )}

          {txDone && (
            <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] p-3 font-mono text-xs font-black text-[#166534]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#166534]" />
              <span>CONFIRMED ON STELLAR TESTNET</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || txDone || !amountInput.trim()}
            className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#d5d0be] disabled:text-[#6a7268] disabled:shadow-none"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Sign in Freighter...</span>
              </>
            ) : (
              <>
                <span>
                  {mode === 'borrow'
                    ? 'Confirm 30-Day Credit Draw'
                    : parsedStroops >= liveDebt
                    ? 'Confirm & Close Full Loan'
                    : 'Confirm Direct Repayment'}
                </span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};