import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Globe2,
  Loader2,
  Lock,
  Receipt,
  Send,
  ShieldCheck,
  SplitSquareVertical,
  Wallet,
} from 'lucide-react';
import {
  Address,
  Contract,
  Horizon,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';
import { STELLAR_CONFIG, getExplorerTxUrl } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import { KycStanding } from '@/hooks/useKycStatus';
import { formatBps, formatUsdc, parseUsdcToStroops } from '@/utils/stroops';

interface AnchorSimulatorProps {
  keeperOnline: boolean;
  kycStatus?: KycStanding;
  usdcBalance?: bigint;
  remitFeeBps?: number;
  remitFeeCap?: bigint;
  waterfallSplitBps?: number;
  onSettled: () => Promise<void>;
}

const DEFAULT_FEE_CAP_STROOPS = 150_000_000n; // 15.00 USDC max fee cap in v3 contract
const MIN_REMITTANCE_USDC = 100;

/**
 * Computes the exact gross stroops to pass into `send_remittance` so that after the contract
 * deducts `min(floor(gross * feeBps / 10_000), feeCap)`, the recipient receives the full
 * `targetNetStroops` entered by the sender.
 */
function calculateGrossForExactNet(
  targetNetStroops: bigint,
  feeBps: bigint = 200n,
  feeCapStroops: bigint = DEFAULT_FEE_CAP_STROOPS
): {
  grossStroops: bigint;
  feeStroops: bigint;
  actualNetStroops: bigint;
  isFeeCapped: boolean;
} {
  if (targetNetStroops <= 0n) {
    return { grossStroops: 0n, feeStroops: 0n, actualNetStroops: 0n, isFeeCapped: false };
  }

  // Case A: Fee hits the max fee cap (e.g., 15.00 USDC)
  const cappedGross = targetNetStroops + feeCapStroops;
  if ((cappedGross * feeBps) / 10_000n >= feeCapStroops) {
    return {
      grossStroops: cappedGross,
      feeStroops: feeCapStroops,
      actualNetStroops: targetNetStroops,
      isFeeCapped: true,
    };
  }

  // Case B: Uncapped proportional fee (gross = ceil(targetNet * 10_000 / (10_000 - feeBps)))
  const netRatio = 10_000n - feeBps;
  let gross = (targetNetStroops * 10_000n + (netRatio - 1n)) / netRatio;
  let fee = (gross * feeBps) / 10_000n;
  while (gross - fee < targetNetStroops) {
    gross += 1n;
    fee = (gross * feeBps) / 10_000n;
  }

  return {
    grossStroops: gross,
    feeStroops: fee,
    actualNetStroops: gross - fee,
    isFeeCapped: false,
  };
}

export const AnchorSimulator: React.FC<AnchorSimulatorProps> = ({
  keeperOnline,
  kycStatus = 'UNVERIFIED',
  usdcBalance,
  remitFeeBps = 200,
  remitFeeCap = DEFAULT_FEE_CAP_STROOPS,
  waterfallSplitBps = 4000,
  onSettled,
}) => {
  const { address, isConnecting, connect, signTx, setActivePage } = useWallet();
  const [beneficiary, setBeneficiary] = useState<string>('');
  const [amountUsdc, setAmountUsdc] = useState<string>('100');
  const [stepLabel, setStepLabel] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [receipt, setReceipt] = useState<{
    txHash: string;
    totalDebitedUsdc: number;
    feeUsdc: number;
    netDeliveredUsdc: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  const titleWords = ['SEP-31', 'Cross-Border', 'Remittance', 'Corridor'];
  const isKycVerified = Boolean(address) && kycStatus === 'VERIFIED';

  useEffect(() => {
    if (address && beneficiary.trim().toUpperCase() === address.trim().toUpperCase()) {
      setBeneficiary('');
    }
  }, [address, beneficiary]);

  const cleanBeneficiary = beneficiary.trim().toUpperCase();
  const isSelfTransfer =
    Boolean(address) &&
    cleanBeneficiary.length > 0 &&
    cleanBeneficiary === address!.trim().toUpperCase();

  const parsedNetAmount = Number(amountUsdc);
  const isBelowMinimum =
    amountUsdc.trim().length > 0 &&
    (!Number.isFinite(parsedNetAmount) || parsedNetAmount < MIN_REMITTANCE_USDC);
  const validPreview = Number.isFinite(parsedNetAmount) && parsedNetAmount >= MIN_REMITTANCE_USDC;

  let quoteGrossStroops = 0n;
  let quoteFeeStroops = 0n;
  let quoteNetStroops = 0n;
  let quoteCapped = false;

  if (validPreview) {
    try {
      const targetNetStroops = parseUsdcToStroops(amountUsdc);
      const calc = calculateGrossForExactNet(
        targetNetStroops,
        BigInt(remitFeeBps),
        remitFeeCap > 0n ? remitFeeCap : DEFAULT_FEE_CAP_STROOPS
      );
      quoteGrossStroops = calc.grossStroops;
      quoteFeeStroops = calc.feeStroops;
      quoteNetStroops = calc.actualNetStroops;
      quoteCapped = calc.isFeeCapped;
    } catch {
      // Ignore partial decimal typing
    }
  }

  // Only check wallet balance when a wallet is actually connected
  const insufficientBalance =
    Boolean(address) &&
    typeof usdcBalance === 'bigint' &&
    quoteGrossStroops > 0n &&
    quoteGrossStroops > usdcBalance;

  const waterfallRepayPct = Math.round(waterfallSplitBps / 100);
  const waterfallDirectPct = Math.max(0, 100 - waterfallRepayPct);

  const handleAtomicRemittance = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setReceipt(null);

    if (!address) {
      setErrorMsg('Connect your Freighter wallet to send a cross-border remittance.');
      return;
    }

    if (!isKycVerified) {
      setErrorMsg(
        kycStatus === 'BANNED'
          ? 'Your wallet is suspended due to hitting 6 overdue strikes.'
          : 'Complete SEP-12 KYC verification before sending cross-border remittances.'
      );
      return;
    }

    if (!cleanBeneficiary || cleanBeneficiary.length !== 56 || !cleanBeneficiary.startsWith('G')) {
      setErrorMsg('Enter a valid 56-character Stellar recipient address (G...).');
      return;
    }

    if (cleanBeneficiary === address.trim().toUpperCase()) {
      setErrorMsg('Self-remittance is not allowed. Enter a different recipient Stellar address.');
      return;
    }

    if (!Number.isFinite(parsedNetAmount) || parsedNetAmount < MIN_REMITTANCE_USDC) {
      setErrorMsg(`Minimum remittance amount is ${MIN_REMITTANCE_USDC.toFixed(2)} USDC.`);
      return;
    }

    if (insufficientBalance) {
      setErrorMsg(
        `Insufficient wallet balance: quote requires ${formatUsdc(quoteGrossStroops)} USDC (you have ${formatUsdc(usdcBalance!)} USDC).`
      );
      return;
    }

    setIsSending(true);
    try {
      const targetNetStroops = parseUsdcToStroops(amountUsdc);
      const { grossStroops, feeStroops, actualNetStroops } = calculateGrossForExactNet(
        targetNetStroops,
        BigInt(remitFeeBps),
        remitFeeCap > 0n ? remitFeeCap : DEFAULT_FEE_CAP_STROOPS
      );

      setStepLabel('Sign atomic remittance in Freighter...');
      const horizon = new Horizon.Server(STELLAR_CONFIG.horizonUrl);
      const sorobanServer = new rpc.Server(STELLAR_CONFIG.rpcUrl);
      const sourceAccount = await horizon.loadAccount(address);

      const remitContract = new Contract(STELLAR_CONFIG.remitContractId);
      const sendOp = remitContract.call(
        'send_remittance',
        new Address(address).toScVal(),
        new Address(cleanBeneficiary).toScVal(),
        nativeToScVal(grossStroops, { type: 'i128' })
      );

      const rawTx = new TransactionBuilder(sourceAccount, {
        fee: '100000',
        networkPassphrase: STELLAR_CONFIG.networkPassphrase,
      })
        .addOperation(sendOp)
        .setTimeout(120)
        .build();

      const preparedTx = await sorobanServer.prepareTransaction(rawTx);
      const signResult = await signTx(preparedTx.toXDR());
      const signedXdr =
        typeof signResult === 'string' ? signResult : signResult?.signedTxXdr;

      if (!signedXdr) {
        throw new Error('Freighter signature rejected or cancelled.');
      }

      const signedTx = TransactionBuilder.fromXDR(signedXdr, STELLAR_CONFIG.networkPassphrase);
      const sendResult = await sorobanServer.sendTransaction(signedTx);

      if (sendResult.status === 'ERROR') {
        throw new Error('Failed broadcasting remittance transaction to Stellar.');
      }

      const txHash = sendResult.hash;

      setStepLabel('Confirming atomic settlement on Stellar...');
      let confirmed = false;
      for (let i = 0; i < 20; i++) {
        const txCheck = await sorobanServer.getTransaction(txHash);
        if (txCheck.status === rpc.Api.GetTransactionStatus.SUCCESS) {
          confirmed = true;
          break;
        }
        if (txCheck.status === rpc.Api.GetTransactionStatus.FAILED) {
          throw new Error('Remittance transaction failed on-chain.');
        }
        await new Promise((r) => setTimeout(r, 1500));
      }

      if (!confirmed) {
        throw new Error('Timed out waiting for Stellar confirmation.');
      }

      if (keeperOnline) {
        fetch(`${STELLAR_CONFIG.keeperApiUrl}/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ wallet: cleanBeneficiary, check_overdue: false }),
        }).catch(() => {});
      }

      setReceipt({
        txHash,
        totalDebitedUsdc: Number(grossStroops) / 10_000_000,
        feeUsdc: Number(feeStroops) / 10_000_000,
        netDeliveredUsdc: Number(actualNetStroops) / 10_000_000,
      });

      await onSettled();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to complete cross-border remittance.'
      );
    } finally {
      setIsSending(false);
      setStepLabel('');
    }
  };

  return (
    <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 text-[#1d2a1e] shadow-[6px_6px_0_#1d2a1e] sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-dashed border-[#1d2a1e]/30 pb-3">
        <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
          ⌜ SEP-31_WIRE_ROUTER // EXACT_DELIVERY · MIN $100 · KYC_REQUIRED ⌝
        </span>
        <span className="rc-stamp px-2.5 py-0.5 font-mono text-[10px] font-black">
          DISPATCH DESK
        </span>
      </div>

      <div className="mt-5 space-y-6">
        {/* Header + Amount Presets */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 pb-5">
          <div>
            <div className="rc-sans flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-[#166534]">
              <Globe2 className="h-3.5 w-3.5" />
              <span>ATOMIC CROSS-BORDER SETTLEMENT</span>
            </div>
            <h2
              ref={headingRef}
              key={headingDropKey}
              className="mt-1 text-2xl font-black tracking-tight text-[#1d2a1e] sm:text-3xl"
              aria-label="SEP-31 Cross-Border Remittance Corridor"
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
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#344433] sm:text-sm">
              Minimum transfer: <strong className="text-[#8a5a17]">100.00 USDC</strong>. Recipient
              receives 100% of your entered payout (or {waterfallRepayPct}%/{waterfallDirectPct}%
              waterfall split if a loan is active), while the {formatBps(remitFeeBps)} fee (capped
              at ${formatUsdc(remitFeeCap, 0)} USDC) funds the First-Loss Backstop Reserve.
            </p>
          </div>

          <div className="rc-sans flex flex-wrap items-center gap-2">
            {[100, 250, 500, 1000].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={Boolean(address) && !isKycVerified}
                onClick={() => {
                  setAmountUsdc(String(preset));
                  setErrorMsg(null);
                }}
                className={`rounded-full border-2 border-[#1d2a1e] px-3 py-1 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  Number(amountUsdc) === preset
                    ? 'bg-[#f3c969] text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e]'
                    : 'bg-[#fffdf4] text-[#1d2a1e] hover:bg-[#eef5e9]'
                }`}
              >
                ${preset}
              </button>
            ))}
          </div>
        </div>

        {/* Form Controls (Recipient Address + Net Payout + Send Button) */}
        <form onSubmit={handleAtomicRemittance} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <label className="rc-sans mb-1.5 block text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
              01 // Recipient Beneficiary Address (G...)
            </label>
            <input
              type="text"
              placeholder="Enter recipient 56-char Stellar address (G...)"
              value={beneficiary}
              onChange={(e) => {
                setBeneficiary(e.target.value);
                setErrorMsg(null);
              }}
              disabled={isSending || (Boolean(address) && !isKycVerified)}
              className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 font-mono text-xs font-bold text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:opacity-50"
            />
          </div>

          <div className="lg:col-span-3">
            <label className="rc-sans mb-1.5 block text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
              02 // Net Payout (Min 100 USDC)
            </label>
            <input
              type="number"
              step="any"
              min={MIN_REMITTANCE_USDC}
              value={amountUsdc}
              onChange={(e) => {
                setAmountUsdc(e.target.value);
                setErrorMsg(null);
              }}
              disabled={isSending || (Boolean(address) && !isKycVerified)}
              className="tabular-nums w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 font-mono text-sm font-black text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:opacity-50"
            />
          </div>

          <div className="flex items-end lg:col-span-2">
            <button
              type="submit"
              disabled={
                !address ||
                !isKycVerified ||
                isSending ||
                isSelfTransfer ||
                isBelowMinimum ||
                !validPreview ||
                insufficientBalance
              }
              className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#d5d0be] disabled:text-[#6a7268] disabled:shadow-none"
            >
              {isSending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{stepLabel || 'Sending...'}</span>
                </>
              ) : !isKycVerified && address ? (
                <>
                  <Lock className="h-4 w-4" />
                  <span>KYC Locked</span>
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  <span>Send Wire</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Live Cryptographic FX & Settlement Quotation Slip */}
        {validPreview && quoteGrossStroops > 0n && !isSelfTransfer && (
          <div className="rc-ledger rounded-2xl border-2 border-[#1d2a1e] p-4 shadow-[4px_4px_0_#1d2a1e]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-dashed border-[#1d2a1e]/30 pb-2.5">
              <span className="rc-sans inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#8a5a17]">
                <Receipt className="h-3.5 w-3.5 text-[#8a5a17]" />
                LIVE SEP-31 SETTLEMENT QUOTATION
              </span>
              <span className="rc-sans text-[11px] font-bold text-[#4a5a4a]">
                {quoteCapped
                  ? `FEE CAP APPLIED ($${formatUsdc(remitFeeCap)} MAX)`
                  : `STANDARD ${formatBps(remitFeeBps)} BACKSTOP FEE`}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
              <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#dff2d6] p-3">
                <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
                  1. Recipient Net Delivery
                </div>
                <div className="tabular-nums mt-1 text-lg font-black text-[#166534]">
                  {formatUsdc(quoteNetStroops)} USDC
                </div>
                <div className="rc-hand mt-0.5 text-xs text-[#344433]">
                  100% guaranteed delivery
                </div>
              </div>

              <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fff3c4] p-3">
                <div className="rc-sans flex items-center gap-1 text-[10px] font-black uppercase text-[#8a5a17]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#8a5a17]" />
                  <span>2. Backstop Reserve Cut</span>
                </div>
                <div className="tabular-nums mt-1 text-lg font-black text-[#8a5a17]">
                  +{formatUsdc(quoteFeeStroops)} USDC
                </div>
                <div className="rc-hand mt-0.5 text-xs text-[#344433]">
                  {formatBps(remitFeeBps)} (capped at ${formatUsdc(remitFeeCap, 0)})
                </div>
              </div>

              <div className="rounded-xl border-2 border-[#1d2a1e] bg-white p-3">
                <div className="rc-sans text-[10px] font-black uppercase text-[#1d2a1e]">
                  3. Total Sender Debit
                </div>
                <div className="tabular-nums mt-1 text-lg font-black text-[#1d2a1e]">
                  {formatUsdc(quoteGrossStroops)} USDC
                </div>
                <div className="rc-sans mt-0.5 text-[10px] font-bold text-[#5a6a5a]">
                  {address && typeof usdcBalance === 'bigint'
                    ? `Wallet: ${formatUsdc(usdcBalance)} USDC`
                    : 'Connect Freighter to check balance'}
                </div>
              </div>
            </div>

            {/* Recipient Routing Scenario Preview */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[#1d2a1e]/40 bg-white px-3.5 py-2 text-xs text-[#1d2a1e]">
              <span className="rc-sans inline-flex items-center gap-1.5 font-black text-[#166534]">
                <SplitSquareVertical className="h-3.5 w-3.5" />
                IF RECIPIENT HAS ACTIVE LOAN:
              </span>
              <span className="rc-sans flex flex-wrap items-center gap-2 font-semibold">
                <span>
                  On-Time: <strong className="text-[#8a5a17]">{waterfallRepayPct}%</strong> loan /{' '}
                  <strong className="text-[#166534]">{waterfallDirectPct}%</strong> direct
                </span>
                <ArrowRight className="h-3 w-3 text-[#5a6a5a]" />
                <span>
                  Overdue: <strong className="text-rose-700">100%</strong> debt sweep
                </span>
              </span>
            </div>
          </div>
        )}

        {!address && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-[#1d2a1e] bg-[#eef5e9] px-4 py-3 text-xs font-bold text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e]">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 shrink-0 text-[#166534]" />
              <span>
                Connect your Freighter wallet and complete SEP-12 KYC verification to dispatch
                cross-border remittances.
              </span>
            </div>
            <button
              type="button"
              onClick={connect}
              disabled={isConnecting}
              className="rc-sans inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-1.5 text-[11px] font-black uppercase tracking-wider text-white shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 disabled:opacity-60"
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>{isConnecting ? 'Connecting...' : 'Connect Freighter'}</span>
            </button>
          </div>
        )}

        {address && !isKycVerified && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] px-4 py-3 text-xs font-bold text-[#1d2a1e] shadow-[3px_3px_0_#1d2a1e]">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-[#8a5a17]" />
              <span>
                {kycStatus === 'BANNED'
                  ? 'Account Suspended (6 Overdue Strikes): Remittance transfers are disabled until rehabilitated.'
                  : 'SEP-12 KYC Required: Complete identity attestation before sending cross-border remittances.'}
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

        {isBelowMinimum && (
          <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] px-3.5 py-2.5 text-xs font-bold text-[#8a5a17]">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#8a5a17]" />
            <span>
              Minimum cross-border remittance amount is <strong>100.00 USDC</strong>.
            </span>
          </div>
        )}

        {isSelfTransfer && (
          <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] px-3.5 py-2.5 text-xs font-bold text-[#8a5a17]">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#8a5a17]" />
            <span>
              You cannot send a remittance to your own connected wallet. Enter a different recipient
              Stellar address.
            </span>
          </div>
        )}

        {insufficientBalance && (
          <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#ffe4d6] px-3.5 py-2.5 text-xs font-bold text-[#7f1d1d]">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
            <span>
              Insufficient USDC balance for quoted debit of{' '}
              <strong>{formatUsdc(quoteGrossStroops)} USDC</strong> (available:{' '}
              <strong>{formatUsdc(usdcBalance!)} USDC</strong>).
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#ffe4d6] px-3.5 py-2.5 text-xs font-bold text-[#7f1d1d]">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
            <span>{errorMsg}</span>
          </div>
        )}

        {receipt && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] px-4 py-3 text-xs font-bold text-[#166534] shadow-[3px_3px_0_#1d2a1e]">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#166534]" />
              <span>
                Delivered full <strong>{receipt.netDeliveredUsdc.toFixed(2)} USDC</strong> to
                recipient ({receipt.totalDebitedUsdc.toFixed(2)} USDC total debited incl.{' '}
                {receipt.feeUsdc.toFixed(2)} USDC Backstop fee).
              </span>
            </div>
            <a
              href={getExplorerTxUrl(receipt.txHash)}
              target="_blank"
              rel="noreferrer"
              className="rc-sans inline-flex items-center gap-1 font-black text-[#1d2a1e] underline hover:text-[#166534]"
            >
              <span>View Atomic Tx</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </div>
    </div>
  );
};