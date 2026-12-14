import React, { useCallback, useEffect, useState } from 'react';
import * as StellarSdk from '@stellar/stellar-sdk';
import { signTransaction } from '@stellar/freighter-api';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  RefreshCw,
  X,
} from 'lucide-react';
import { useWallet } from '@/context/WalletContext';
import { shortenAddress } from '@/utils/stroops';

interface MintingModalProps {
  onRefreshAll?: () => Promise<void> | void;
}

interface AccountFaucetSnapshot {
  exists: boolean;
  xlmBalance: string;
  hasUsdcTrustline: boolean;
  usdcBalance: string;
}

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const HORIZON_TESTNET_URL = 'https://horizon-testnet.stellar.org';
const USDC_ISSUER_ADDRESS = 'GBDDZTMZ34KYWVULUZOOR4FSDBHWUEPV3TIPO5FQ4HRRBE75UWB3AVUQ';

const LOW_BALANCE_WARNING_THRESHOLD = 500;
const SKIP_FUNDING_THRESHOLD = 2000;
const FUND_AMOUNT_USDC = '2000';

const ENV_FAUCET_SECRET = String(import.meta.env.VITE_FAUCET_SOURCE_SECRET || '').trim();

function isCreditBalance(
  bal: unknown
): bal is { asset_type: string; asset_code: string; asset_issuer: string; balance: string } {
  if (!bal || typeof bal !== 'object') return false;
  const record = bal as Record<string, unknown>;
  return (
    record.asset_type !== 'native' &&
    typeof record.asset_code === 'string' &&
    typeof record.asset_issuer === 'string' &&
    typeof record.balance === 'string'
  );
}

export const MintingModal: React.FC<MintingModalProps> = ({ onRefreshAll }) => {
  const { address } = useWallet();

  const [snapshot, setSnapshot] = useState<AccountFaucetSnapshot | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [dismissedForAddress, setDismissedForAddress] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const inspectWallet = useCallback(async (pubKey: string) => {
    setIsChecking(true);
    setErrorMessage(null);
    try {
      const horizon = new StellarSdk.Horizon.Server(HORIZON_TESTNET_URL);
      const account = await horizon.accounts().accountId(pubKey).call();

      let xlm = '0.00';
      let usdc = '0.00';
      let hasTrust = false;

      for (const bal of account.balances) {
        if (bal.asset_type === 'native') {
          xlm = bal.balance;
        } else if (
          isCreditBalance(bal) &&
          bal.asset_code === 'USDC' &&
          bal.asset_issuer === USDC_ISSUER_ADDRESS
        ) {
          hasTrust = true;
          usdc = bal.balance;
        }
      }

      setSnapshot({
        exists: true,
        xlmBalance: xlm,
        hasUsdcTrustline: hasTrust,
        usdcBalance: usdc,
      });
    } catch (err: unknown) {
      const statusCode =
        typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        typeof (err as { response?: { status?: number } }).response?.status === 'number'
          ? (err as { response: { status: number } }).response.status
          : undefined;

      if (statusCode === 404) {
        setSnapshot({
          exists: false,
          xlmBalance: '0.00',
          hasUsdcTrustline: false,
          usdcBalance: '0.00',
        });
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to inspect connected wallet balance.'
        );
      }
    } finally {
      setIsChecking(false);
    }
  }, []);

  useEffect(() => {
    setStatusMessage(null);
    setErrorMessage(null);
    setDismissedForAddress(null);
    if (address) {
      inspectWallet(address);
    } else {
      setSnapshot(null);
    }
  }, [address, inspectWallet]);

  const usdcAmount = parseFloat(snapshot?.usdcBalance || '0');
  const needsMintingOrTrustline = Boolean(
    address &&
      snapshot &&
      (!snapshot.hasUsdcTrustline || usdcAmount === 0 || usdcAmount < LOW_BALANCE_WARNING_THRESHOLD)
  );
  const alreadyAbove2000 = Boolean(
    snapshot?.hasUsdcTrustline && usdcAmount > SKIP_FUNDING_THRESHOLD
  );

  const shouldShowRedModal = Boolean(
    address && needsMintingOrTrustline && dismissedForAddress !== address
  );

  const handleSignTrustlineOnly = async () => {
    if (!address) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const horizon = new StellarSdk.Horizon.Server(HORIZON_TESTNET_URL);
      const usdcAsset = new StellarSdk.Asset('USDC', USDC_ISSUER_ADDRESS);

      let exists = true;
      try {
        await horizon.accounts().accountId(address).call();
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' &&
          err !== null &&
          'response' in err &&
          typeof (err as { response?: { status?: number } }).response?.status === 'number'
            ? (err as { response: { status: number } }).response.status
            : undefined;
        if (statusCode === 404) {
          exists = false;
        } else {
          throw err;
        }
      }

      if (!exists) {
        setStatusMessage('Funding Testnet XLM via Friendbot...');
        const fbRes = await fetch(
          `https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`
        );
        if (!fbRes.ok) {
          throw new Error(`Friendbot funding failed (HTTP ${fbRes.status}).`);
        }
      }

      setStatusMessage('Please sign the USDC trustline (changeTrust) in your wallet...');
      const account = await horizon.loadAccount(address);
      const baseFee = await horizon.fetchBaseFee();

      const tx = new StellarSdk.TransactionBuilder(account, {
        fee: String(baseFee),
        networkPassphrase: TESTNET_PASSPHRASE,
      })
        .addOperation(StellarSdk.Operation.changeTrust({ asset: usdcAsset }))
        .setTimeout(180)
        .build();

      const signed = await signTransaction(tx.toXDR(), {
        networkPassphrase: TESTNET_PASSPHRASE,
        address,
      });

      if (signed.error || !signed.signedTxXdr) {
        throw new Error(signed.error || 'Trustline signature cancelled.');
      }

      const signedTx = StellarSdk.TransactionBuilder.fromXDR(
        signed.signedTxXdr,
        TESTNET_PASSPHRASE
      );
      await horizon.submitTransaction(signedTx);

      setStatusMessage('USDC trustline (changeTrust) signed and confirmed.');
      await inspectWallet(address);
      if (onRefreshAll) {
        await onRefreshAll();
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to sign USDC trustline.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTrustlineAndMint2000 = async () => {
    if (!address) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      if (!ENV_FAUCET_SECRET) {
        throw new Error('VITE_FAUCET_SOURCE_SECRET is missing in your .env configuration.');
      }

      const horizon = new StellarSdk.Horizon.Server(HORIZON_TESTNET_URL);
      const usdcAsset = new StellarSdk.Asset('USDC', USDC_ISSUER_ADDRESS);

      let exists = true;
      let hasTrust = false;
      let currentUsdc = 0;

      try {
        const acct = await horizon.accounts().accountId(address).call();
        for (const bal of acct.balances) {
          if (
            isCreditBalance(bal) &&
            bal.asset_code === 'USDC' &&
            bal.asset_issuer === USDC_ISSUER_ADDRESS
          ) {
            hasTrust = true;
            currentUsdc = parseFloat(bal.balance || '0');
          }
        }
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' &&
          err !== null &&
          'response' in err &&
          typeof (err as { response?: { status?: number } }).response?.status === 'number'
            ? (err as { response: { status: number } }).response.status
            : undefined;
        if (statusCode === 404) {
          exists = false;
        } else {
          throw err;
        }
      }

      if (hasTrust && currentUsdc > SKIP_FUNDING_THRESHOLD) {
        setStatusMessage(
          `Wallet already holds ${currentUsdc.toFixed(2)} USDC (> 2,000 USDC). No funding needed.`
        );
        await inspectWallet(address);
        return;
      }

      if (!exists) {
        setStatusMessage('Activating Testnet account with XLM via Friendbot...');
        const fbRes = await fetch(
          `https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`
        );
        if (!fbRes.ok) {
          throw new Error(`Friendbot funding failed (HTTP ${fbRes.status}).`);
        }
      }

      if (!hasTrust) {
        setStatusMessage('Approve the USDC trustline (changeTrust) in your connected wallet...');
        const account = await horizon.loadAccount(address);
        const baseFee = await horizon.fetchBaseFee();

        const trustTx = new StellarSdk.TransactionBuilder(account, {
          fee: String(baseFee),
          networkPassphrase: TESTNET_PASSPHRASE,
        })
          .addOperation(StellarSdk.Operation.changeTrust({ asset: usdcAsset }))
          .setTimeout(180)
          .build();

        const signed = await signTransaction(trustTx.toXDR(), {
          networkPassphrase: TESTNET_PASSPHRASE,
          address,
        });

        if (signed.error || !signed.signedTxXdr) {
          throw new Error(signed.error || 'Wallet signature cancelled for USDC trustline.');
        }

        const signedTrustTx = StellarSdk.TransactionBuilder.fromXDR(
          signed.signedTxXdr,
          TESTNET_PASSPHRASE
        );
        await horizon.submitTransaction(signedTrustTx);
      }

      setStatusMessage('Funding 2,000.00 Testnet USDC from faucet source wallet...');
      const funderKeypair = StellarSdk.Keypair.fromSecret(ENV_FAUCET_SECRET);
      const funderAccount = await horizon.loadAccount(funderKeypair.publicKey());
      const payFee = await horizon.fetchBaseFee();

      const payTx = new StellarSdk.TransactionBuilder(funderAccount, {
        fee: String(payFee),
        networkPassphrase: TESTNET_PASSPHRASE,
      })
        .addOperation(
          StellarSdk.Operation.payment({
            destination: address,
            asset: usdcAsset,
            amount: FUND_AMOUNT_USDC,
          })
        )
        .setTimeout(180)
        .build();

      payTx.sign(funderKeypair);
      await horizon.submitTransaction(payTx);

      setStatusMessage('Trustline active and 2,000.00 Testnet USDC funded.');
      await inspectWallet(address);
      if (onRefreshAll) {
        await onRefreshAll();
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to complete trustline or USDC funding.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!shouldShowRedModal || !address) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d2a1e]/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="minting-required-title"
    >
      <div className="w-full max-w-lg rounded-2xl border-2 border-[#7f1d1d] bg-[#fef2f2] p-6 text-[#7f1d1d] shadow-[8px_8px_0_#7f1d1d]">
        <div className="flex items-start justify-between gap-3 border-b-2 border-dashed border-rose-800/30 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-[#7f1d1d] bg-rose-600 text-white">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <span className="font-sans text-[10px] font-black uppercase tracking-widest text-rose-700">
                MINTING REQUIRED // TESTNET PHASE
              </span>
              <h3 id="minting-required-title" className="text-lg font-black text-[#7f1d1d]">
                Minting Required
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDismissedForAddress(address)}
            aria-label="Close minting modal"
            className="rounded-lg border border-rose-800/40 bg-white p-1.5 text-[#7f1d1d] hover:bg-rose-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 rounded-xl border-2 border-rose-700/40 bg-rose-100/80 px-4 py-3 text-sm font-black leading-snug text-[#7f1d1d]">
          Minting test USDC is neccessary to test the DApp. Project is in Devlopment/Testnet
          Phase. Minting Required
        </p>

        <div className="mt-4 rounded-xl border border-rose-800/30 bg-white p-3.5 font-mono text-xs text-[#1d2a1e]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Wallet: {shortenAddress(address, 6, 6)}</span>
            <span>
              Trustline:{' '}
              <strong className={snapshot?.hasUsdcTrustline ? 'text-emerald-700' : 'text-rose-700'}>
                {snapshot?.hasUsdcTrustline ? 'SIGNED' : 'NOT SIGNED'}
              </strong>
            </span>
            <span>
              USDC Balance: <strong className="text-rose-700">{usdcAmount.toFixed(2)} USDC</strong>
            </span>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          {!snapshot?.hasUsdcTrustline && (
            <button
              type="button"
              onClick={handleSignTrustlineOnly}
              disabled={isChecking || isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#7f1d1d] bg-white px-4 py-2.5 font-sans text-xs font-black text-[#7f1d1d] shadow-[2px_2px_0_#7f1d1d] hover:bg-rose-100 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{isSubmitting ? 'Signing...' : 'Sign Change Trust'}</span>
            </button>
          )}

          {!alreadyAbove2000 && (
            <button
              type="button"
              onClick={handleTrustlineAndMint2000}
              disabled={isChecking || isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#7f1d1d] bg-rose-600 px-4 py-2.5 font-sans text-xs font-black text-white shadow-[3px_3px_0_#7f1d1d] hover:bg-rose-700 disabled:opacity-50"
            >
              <Coins className="h-4 w-4" />
              <span>{isSubmitting ? 'Minting...' : 'Fund 2,000 Test USDC'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => inspectWallet(address)}
            disabled={isChecking || isSubmitting}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-800/40 bg-white px-3 py-2.5 font-sans text-xs font-black text-[#7f1d1d] hover:bg-rose-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            <span>Recheck</span>
          </button>
        </div>

        {statusMessage && (
          <div className="mt-4 rounded-xl border border-emerald-700/40 bg-emerald-50 px-3.5 py-2.5 font-mono text-xs font-bold text-emerald-900">
            {statusMessage}
          </div>
        )}

        {errorMessage && (
          <div className="mt-4 rounded-xl border border-rose-700/50 bg-rose-200/70 px-3.5 py-2.5 font-mono text-xs font-bold text-[#7f1d1d]">
            {errorMessage}
          </div>
        )}
      </div>
    </div>
  );
};

export default MintingModal;