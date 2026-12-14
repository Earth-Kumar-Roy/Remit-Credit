import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as StellarSdk from '@stellar/stellar-sdk';
import {
  Activity,
  BookOpen,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  Fingerprint,
  Landmark,
  Layers,
  Scale,
  ShieldAlert,
  ShieldCheck,
  SplitSquareVertical,
  Terminal,
  TrendingUp,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  STELLAR_CONFIG,
  getExplorerAccountUrl,
  getExplorerContractUrl,
} from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import { PoolStatsData, ProtocolConfigData } from '@/hooks/useBorrowerProfile';
import { formatBps, formatUsdc, shortenAddress } from '@/utils/stroops';

interface ProtocolStatusPageProps {
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
  keeperOnline: boolean;
}

interface GlobalRiskTelemetry {
  timestamp_ist?: string;
  corridor_scope?: string;
  network?: string;
  total_volume_usdc?: number;
  sample_transfers?: number;
  average_transfer_usdc?: number;
  baseline_default_probability?: number;
  backstop_stress_ratio?: number;
  status?: string;
}

interface FaucetPoolTelemetry {
  configured: boolean;
  sourceAddress: string | null;
  usdcBalance: string;
  xlmBalance: string;
  hasTrustline: boolean;
  error?: string;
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

const REMIT_CONTRACT_ID = 'CCPRKASCF2M3SQ5XKK323KF4WKJ32IHIDAM6D75D5EMH6S6JM7KKT46P';
const USDC_ISSUER_ADDRESS = 'GBDDZTMZ34KYWVULUZOOR4FSDBHWUEPV3TIPO5FQ4HRRBE75UWB3AVUQ';
const HORIZON_TESTNET_URL = 'https://horizon-testnet.stellar.org';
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

export const ProtocolStatusPage: React.FC<ProtocolStatusPageProps> = ({
  poolStats,
  config,
  keeperOnline,
}) => {
  const { address, isConnecting, connect, setActivePage } = useWallet();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [riskTelemetry, setRiskTelemetry] = useState<GlobalRiskTelemetry | null>(null);
  const [faucetTelemetry, setFaucetTelemetry] = useState<FaucetPoolTelemetry>({
    configured: Boolean(ENV_FAUCET_SECRET),
    sourceAddress: null,
    usdcBalance: '0.00',
    xlmBalance: '0.00',
    hasTrustline: false,
  });

  useEffect(() => {
    if (!keeperOnline) return;
    let cancelled = false;
    fetch(`${STELLAR_CONFIG.keeperApiUrl}/risk/protocol`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setRiskTelemetry(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [keeperOnline]);

  const loadFaucetTelemetry = useCallback(async () => {
    if (!ENV_FAUCET_SECRET) {
      setFaucetTelemetry({
        configured: false,
        sourceAddress: null,
        usdcBalance: '0.00',
        xlmBalance: '0.00',
        hasTrustline: false,
      });
      return;
    }

    try {
      const kp = StellarSdk.Keypair.fromSecret(ENV_FAUCET_SECRET);
      const sourcePub = kp.publicKey();
      const horizon = new StellarSdk.Horizon.Server(HORIZON_TESTNET_URL);
      const acct = await horizon.accounts().accountId(sourcePub).call();

      let xlm = '0.00';
      let usdc = '0.00';
      let hasTrust = false;

      for (const bal of acct.balances) {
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

      setFaucetTelemetry({
        configured: true,
        sourceAddress: sourcePub,
        usdcBalance: usdc,
        xlmBalance: xlm,
        hasTrustline: hasTrust,
      });
    } catch (err: unknown) {
      setFaucetTelemetry({
        configured: true,
        sourceAddress: null,
        usdcBalance: '0.00',
        xlmBalance: '0.00',
        hasTrustline: false,
        error: err instanceof Error ? err.message : 'Unable to load faucet wallet telemetry.',
      });
    }
  }, []);

  useEffect(() => {
    loadFaucetTelemetry();
  }, [loadFaucetTelemetry]);

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const targetWalletLine = address
    ? `# Connected Freighter Wallet (auto-detected): ${address}`
    : `# Tip: Connect Freighter above or substitute your G... address directly`;

  const cliSetupSnippet = `# ==============================================================================
# 1. ENVIRONMENT & CONTRACT CONFIGURATION (PowerShell)
# ==============================================================================
$PASSPHRASE = "Test SDF Network ; September 2015"
$env:STELLAR_NETWORK_PASSPHRASE = $PASSPHRASE
$USDC_SAC_ID = "${STELLAR_CONFIG.usdcSacId}"
$USDC_ISSUER = "${USDC_ISSUER_ADDRESS}"
$REMIT_CONTRACT_ID = "${REMIT_CONTRACT_ID}"
${targetWalletLine}

# ==============================================================================
# 2. GENERATE 3 ROLE-SPECIFIC TESTNET WALLETS (LP, B1 SENDER, B2 BORROWER)
# ==============================================================================
stellar keys rm lp-wallet --all 2>$null
stellar keys rm b1-wallet --all 2>$null
stellar keys rm b2-wallet --all 2>$null

stellar keys generate lp-wallet --network testnet
stellar keys generate b1-wallet --network testnet
stellar keys generate b2-wallet --network testnet

$LP_PUB = (stellar keys address lp-wallet).Trim()
$B1_PUB = (stellar keys address b1-wallet).Trim()
$B2_PUB = (stellar keys address b2-wallet).Trim()

# ==============================================================================
# 3. FUND ALL 3 WALLETS WITH TESTNET XLM VIA FRIENDBOT
# ==============================================================================
foreach ($pub in @($LP_PUB, $B1_PUB, $B2_PUB)) {
  Invoke-RestMethod -Uri "https://friendbot.stellar.org/?addr=$pub" | Out-Null
}

# ==============================================================================
# 4. ESTABLISH CLASSIC USDC TRUSTLINES (REQUIRED BEFORE SAC MINT)
# ==============================================================================
foreach ($alias in @("lp-wallet", "b1-wallet", "b2-wallet")) {
  stellar tx new change-trust \`
    --source-account $alias \`
    --line "USDC:$USDC_ISSUER" \`
    --network testnet \`
    --network-passphrase $PASSPHRASE
}

# ==============================================================================
# 5. MINT 2,000.00 TESTNET USDC (20,000,000,000 STROOPS) USING SAC ISSUER 'admin'
# ==============================================================================
foreach ($pub in @($LP_PUB, $B1_PUB, $B2_PUB)) {
  stellar contract invoke \`
    --id $USDC_SAC_ID \`
    --source-account admin \`
    --network testnet \`
    --network-passphrase $PASSPHRASE \`
    -- mint \`
    --to $pub \`
    --amount 20000000000
}

# ==============================================================================
# 6. VERIFY BALANCES, LIVE POOL STATE & EXPORT SECRETS FOR FREIGHTER IMPORT
# ==============================================================================
stellar contract invoke --id $USDC_SAC_ID --source-account admin --network testnet --network-passphrase $PASSPHRASE -- balance --id $LP_PUB
stellar contract invoke --id $USDC_SAC_ID --source-account admin --network testnet --network-passphrase $PASSPHRASE -- balance --id $B1_PUB
stellar contract invoke --id $USDC_SAC_ID --source-account admin --network testnet --network-passphrase $PASSPHRASE -- balance --id $B2_PUB

stellar contract invoke --id $REMIT_CONTRACT_ID --source-account admin --network testnet --network-passphrase $PASSPHRASE -- get_pool_state

Write-Host "LP Secret : $(stellar keys show lp-wallet)"
Write-Host "B1 Secret : $(stellar keys show b1-wallet)"
Write-Host "B2 Secret : $(stellar keys show b2-wallet)"`;

  const lpYieldShareBps = Math.max(0, 10_000 - config.backstopFeeBps);
  const directSplitBps = Math.max(0, 10_000 - config.waterfallSplitBps);

  const poolUtilizationPct =
    poolStats.totalLiquidity > 0n
      ? ((Number(poolStats.totalLent) / Number(poolStats.totalLiquidity)) * 100).toFixed(2)
      : '0.00';

  const baselineDefaultProbPct = (
    (riskTelemetry?.baseline_default_probability ?? 0.018) * 100
  ).toFixed(2);

  const backstopStressPct = ((riskTelemetry?.backstop_stress_ratio ?? 0.125) * 100).toFixed(1);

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

      {/* Editorial Paper Header */}
      <section className="rc-paper relative overflow-hidden rounded-[28px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-3">
          <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
            ⌜ SEC_06 // INFRASTRUCTURE_SPECIFICATION &amp; RISK TELEMETRY ⌝
          </span>
          <span className="rc-stamp px-2.5 py-0.5 font-mono text-[10px] font-black">
            SOROBAN V3 SPEC
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[3px_3px_0_#1d2a1e]">
              <BookOpen className="h-6 w-6 text-[#166534]" />
            </div>
            <div>
              <div className="rc-sans flex flex-wrap items-center gap-2 text-[11px] font-black uppercase tracking-widest">
                <span className="text-[#166534]">◈ CASH-FLOW CREDIT INFRASTRUCTURE</span>
                <span className="text-[#5a6a5a]">//</span>
                <span className="text-[#8a5a17]">SEP-12 &amp; SEP-31 STANDARD</span>
              </div>
              <DroppingHeading
                as="h1"
                lines={['Infrastructure Specification & Live Risk Telemetry']}
                className="mt-1 text-2xl font-black tracking-tight text-[#1d2a1e] sm:text-4xl"
              />
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#344433] sm:text-sm">
                Complete architectural reference for RemitCredit&apos;s 4-tier cash-flow
                underwriting, Coefficient of Variation (CoV) volatility risk modeling, pro-rata
                ERC-4626 liquidity vault, and LP-first default rehabilitation.
              </p>
            </div>
          </div>

          <div className="rc-sans flex flex-wrap items-center gap-2.5 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] px-3 py-1.5 font-black shadow-[2px_2px_0_#1d2a1e] ${
                config.isPaused
                  ? 'bg-[#ffe4d6] text-rose-800'
                  : 'bg-[#dff2d6] text-[#166534]'
              }`}
            >
              {config.isPaused ? (
                <>
                  <XCircle className="h-3.5 w-3.5" />
                  <span>CIRCUIT_BREAKER: PAUSED</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>CONTRACT: ACTIVE</span>
                </>
              )}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] px-3 py-1.5 font-black shadow-[2px_2px_0_#1d2a1e] ${
                keeperOnline
                  ? 'bg-[#eef5e9] text-[#166534]'
                  : 'bg-[#fff3c4] text-[#8a5a17]'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              <span>{keeperOnline ? 'KEEPER + RISK ENGINE: ONLINE' : 'KEEPER: STANDBY'}</span>
            </span>
          </div>
        </div>

        {/* Live Contract & Anchor Endpoints */}
        <div className="mt-6 grid grid-cols-1 gap-3.5 border-t-2 border-dashed border-[#1d2a1e]/30 pt-5 md:grid-cols-3">
          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-4 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#5a6a5a]">
              <span>[01] REMIT-CREDIT CONTRACT</span>
              <Cpu className="h-3.5 w-3.5 text-[#166534]" />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <a
                href={getExplorerContractUrl(REMIT_CONTRACT_ID)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-black text-[#166534] underline"
              >
                <span>{shortenAddress(REMIT_CONTRACT_ID, 10, 8)}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={() => handleCopy('contract', REMIT_CONTRACT_ID)}
                title="Copy Contract ID"
                className="rounded border border-[#1d2a1e]/40 bg-white p-1 text-[#1d2a1e] hover:bg-[#eef5e9]"
              >
                {copiedKey === 'contract' ? (
                  <Check className="h-3.5 w-3.5 text-[#166534]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <div className="rc-sans mt-0.5 text-[10px] font-bold text-[#5a6a5a]">
              STELLAR SOROBAN TESTNET
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-4 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#166534]">
              <span>[02] SETTLEMENT USDC SAC</span>
              <Layers className="h-3.5 w-3.5 text-[#166534]" />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <a
                href={getExplorerContractUrl(STELLAR_CONFIG.usdcSacId)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-black text-[#1d2a1e] underline"
              >
                <span>{shortenAddress(STELLAR_CONFIG.usdcSacId, 10, 8)}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={() => handleCopy('usdc', STELLAR_CONFIG.usdcSacId)}
                title="Copy USDC SAC ID"
                className="rounded border border-[#1d2a1e]/40 bg-white p-1 text-[#1d2a1e] hover:bg-[#dff2d6]"
              >
                {copiedKey === 'usdc' ? (
                  <Check className="h-3.5 w-3.5 text-[#166534]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <div className="rc-sans mt-0.5 text-[10px] font-bold text-[#4a5a4a]">
              7-DECIMAL ASSET CONTRACT
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-4 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans flex items-center justify-between text-[10px] font-black text-[#8a5a17]">
              <span>[03] SEP-12/31 ANCHOR RELAYER</span>
              <ShieldCheck className="h-3.5 w-3.5 text-[#8a5a17]" />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <a
                href={getExplorerAccountUrl(STELLAR_CONFIG.anchorPublicKey)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-black text-[#8a5a17] underline"
              >
                <span>{shortenAddress(STELLAR_CONFIG.anchorPublicKey, 10, 8)}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={() => handleCopy('anchor', STELLAR_CONFIG.anchorPublicKey)}
                title="Copy Anchor Public Key"
                className="rounded border border-[#1d2a1e]/40 bg-white p-1 text-[#1d2a1e] hover:bg-[#fffdf4]"
              >
                {copiedKey === 'anchor' ? (
                  <Check className="h-3.5 w-3.5 text-[#166534]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <div className="rc-sans mt-0.5 text-[10px] font-bold text-[#4a5a4a]">
              WHITELISTED KYC ISSUER
            </div>
          </div>
        </div>
      </section>

      {/* LIVE UNDERWRITING & RISK MODEL TELEMETRY */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
          <div className="flex items-center gap-2.5">
            <Activity className="h-5 w-5 text-[#166534]" />
            <div>
              <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
                RISK_ENGINE // COHORT &amp; POOL STRESS TELEMETRY
              </span>
              <DroppingHeading
                lines={['Live Cross-Border Risk Model & Stress Coverage']}
                className="mt-0.5 text-xl font-black text-[#1d2a1e]"
              />
            </div>
          </div>
          <span className="rounded-full border-2 border-[#1d2a1e] bg-[#dff2d6] px-3 py-1 font-mono text-[11px] font-black text-[#166534] shadow-[2px_2px_0_#1d2a1e]">
            MODEL STATUS: {riskTelemetry?.status || 'HEALTHY'}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-4 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
              Indexed Cohort Volume
            </div>
            <div className="tabular-nums mt-1 text-2xl font-black text-[#1d2a1e]">
              ${(riskTelemetry?.total_volume_usdc ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="rc-sans mt-1 text-[11px] font-bold text-[#4a5a4a]">
              {riskTelemetry?.sample_transfers ?? 0} verified wires · avg $
              {(riskTelemetry?.average_transfer_usdc ?? 0).toFixed(2)}
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fff3c4] p-4 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans text-[10px] font-black uppercase text-[#8a5a17]">
              Baseline Default Probability
            </div>
            <div className="tabular-nums mt-1 text-2xl font-black text-[#8a5a17]">
              {baselineDefaultProbPct}%
            </div>
            <div className="rc-sans mt-1 text-[11px] font-bold text-[#4a5a4a]">
              Rolling 8-inflow CoV &le; 0.65 threshold
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-4 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
              Pool Utilization Ratio
            </div>
            <div className="tabular-nums mt-1 text-2xl font-black text-[#1d2a1e]">
              {poolUtilizationPct}%
            </div>
            <div className="rc-sans mt-1 text-[11px] font-bold text-[#4a5a4a]">
              ${formatUsdc(poolStats.totalLent, 0)} drawn / ${formatUsdc(poolStats.totalLiquidity, 0)} TVL
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] p-4 shadow-[3px_3px_0_#1d2a1e]">
            <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
              Backstop Stress Adequacy
            </div>
            <div className="tabular-nums mt-1 text-2xl font-black text-[#166534]">
              {backstopStressPct}% Target
            </div>
            <div className="rc-sans mt-1 text-[11px] font-bold text-[#4a5a4a]">
              Live Reserve: ${formatUsdc(poolStats.backstopReserve)} USDC
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 01: WALLET SETUP, TESTNET FAUCET & TERMINAL COMMANDS */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
          <div>
            <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#8a5a17]">
              DOC_01 // TERMINAL SETUP, FAUCET &amp; TEST USDC FUNDING
            </span>
            <DroppingHeading
              lines={['3-Wallet Testnet Provisioning, Landing Faucet & SAC Minting']}
              className="mt-1 text-xl font-black text-[#1d2a1e]"
            />
          </div>

          {!address ? (
            <button
              type="button"
              onClick={connect}
              disabled={isConnecting}
              className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-2 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
            >
              <Wallet className="h-4 w-4" />
              <span>{isConnecting ? 'Connecting Freighter...' : 'Connect Freighter Wallet'}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#dff2d6] px-3.5 py-1.5 font-mono text-xs font-black text-[#166534] shadow-[2px_2px_0_#1d2a1e]">
              <CheckCircle2 className="h-4 w-4" />
              <span>WALLET CONNECTED: {shortenAddress(address, 6, 6)}</span>
            </span>
          )}
        </div>

        {/* Landing Faucet Telemetry Strip */}
        <div className="mt-5 rounded-2xl border-2 border-[#1d2a1e] bg-[#eef5e9] p-4 shadow-[4px_4px_0_#1d2a1e]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-[#166534]" />
              <span className="rc-sans text-xs font-black uppercase tracking-wider text-[#166534]">
                LANDING PAGE TESTNET FAUCET (2,000 USDC DISBURSAL · &lt; 500 USDC ALERT · &gt; 2,000 USDC SKIP)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActivePage('landing')}
              className="rc-sans inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-1 text-[11px] font-black uppercase text-[#166534] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5"
            >
              <span>Open Landing Faucet</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 font-mono text-xs sm:grid-cols-3">
            <div className="rounded-xl border border-[#1d2a1e]/30 bg-[#fffdf4] p-3">
              <div className="text-[10px] font-bold uppercase text-[#5a6a5a]">
                Faucet Source Key 
              </div>
              <div className="mt-1 font-black text-[#1d2a1e]">
                {faucetTelemetry.sourceAddress
                  ? shortenAddress(faucetTelemetry.sourceAddress, 8, 8)
                  : faucetTelemetry.configured
                  ? 'INVALID / UNLOADED KEY'
                  : 'NOT SET IN .ENV'}
              </div>
            </div>

            <div className="rounded-xl border border-[#1d2a1e]/30 bg-[#fffdf4] p-3">
              <div className="text-[10px] font-bold uppercase text-[#5a6a5a]">
                Faucet USDC Reserve
              </div>
              <div className="mt-1 font-black text-[#166534]">
                {parseFloat(faucetTelemetry.usdcBalance || '0').toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{' '}
                USDC
              </div>
            </div>

            <div className="rounded-xl border border-[#1d2a1e]/30 bg-[#fffdf4] p-3">
              <div className="text-[10px] font-bold uppercase text-[#5a6a5a]">
                Faucet XLM Gas &amp; Trustline
              </div>
              <div className="mt-1 font-black text-[#1d2a1e]">
                {parseFloat(faucetTelemetry.xlmBalance || '0').toFixed(2)} XLM ·{' '}
                {faucetTelemetry.hasTrustline ? 'TRUSTLINE ACTIVE' : 'NO TRUSTLINE'}
              </div>
            </div>
          </div>

          {faucetTelemetry.error && (
            <p className="mt-2 font-mono text-[11px] font-bold text-rose-800">
              {faucetTelemetry.error}
            </p>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* 4 Onboarding Steps */}
          <div className="space-y-3 lg:col-span-6">
            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
              <div className="rc-sans text-xs font-black text-[#166534]">
                01. Generate 3 Testnet Role Wallets &amp; Fund XLM Gas
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#344433]">
                Provision three dedicated Stellar CLI identities:{' '}
                <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">lp-wallet</code>{' '}
                (Liquidity Provider),{' '}
                <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">b1-wallet</code>{' '}
                (Remittance Sender), and{' '}
                <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">b2-wallet</code>{' '}
                (Recipient &amp; Borrower). Fund all three with Testnet XLM via Friendbot before
                broadcasting trustlines.
              </p>
            </div>

            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
              <div className="rc-sans text-xs font-black text-[#166534]">
                02. Establish Classic USDC Trustline (Avoid Error #13)
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#344433]">
                The RemitCredit USDC SAC (
                <code className="font-mono">{shortenAddress(STELLAR_CONFIG.usdcSacId, 6, 6)}</code>)
                wraps classic asset issuer{' '}
                <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">
                  {shortenAddress(USDC_ISSUER_ADDRESS, 6, 6)}
                </code>
                . Each wallet must execute{' '}
                <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">
                  stellar tx new change-trust
                </code>{' '}
                first; otherwise SAC <code className="font-mono">mint</code> or{' '}
                <code className="font-mono">balance</code> calls fail with{' '}
                <strong className="text-[#1d2a1e]">Error(Contract, #13) TrustLineMissing</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
              <div className="rc-sans text-xs font-black text-[#8a5a17]">
                03. Mint 2,000.00 USDC with SAC Issuer &apos;admin&apos; &amp; Import to Freighter
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#344433]">
                Invoke <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">mint</code>{' '}
                signed by the SAC issuer identity (<code className="font-mono">--source-account admin</code>)
                for <code className="font-mono">20000000000</code> stroops (2,000.00 USDC), verify{' '}
                <code className="font-mono">get_pool_state</code> on{' '}
                <code className="font-mono">{shortenAddress(REMIT_CONTRACT_ID, 6, 6)}</code>, and
                import the printed <code className="font-mono">S...</code> secret keys into
                Freighter on <strong className="text-[#1d2a1e]">Testnet</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
              <div className="rc-sans text-xs font-black text-[#1d2a1e]">
                04. Bind One-Time SEP-12 Identity Nullifier &amp; Enforce Role Isolation
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#344433]">
                Complete{' '}
                <button
                  type="button"
                  onClick={() => setActivePage('kyc')}
                  className="font-black text-[#166534] underline"
                >
                  SEP-12 KYC
                </button>{' '}
                to bind a salted SHA-256 hash of your ID to your wallet (1 human = 1 credit vault).
                Wallets holding active LP shares cannot draw loans simultaneously, and borrowers
                with an open loan cannot deposit into the LP vault until settled.
              </p>
            </div>
          </div>

          {/* Copyable Soroban CLI Reference */}
          <div className="flex flex-col justify-between rounded-2xl border-2 border-[#1d2a1e] bg-[#1d2a1e] p-4 text-[#f7f1de] shadow-[4px_4px_0_#166534] lg:col-span-6">
            <div>
              <div className="flex items-center justify-between border-b border-[#f7f1de]/20 pb-2.5 font-mono text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#f3c969]">
                  <Terminal className="h-4 w-4 text-[#dff2d6]" />
                  <span>POWERSHELL CLI // 3-WALLET TRUSTLINE &amp; SAC MINT</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('cli', cliSetupSnippet)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#f7f1de]/30 bg-black/40 px-3 py-1 text-[11px] font-bold text-[#dff2d6] hover:border-[#f3c969]"
                >
                  {copiedKey === 'cli' ? (
                    <>
                      <Check className="h-3 w-3 text-[#dff2d6]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy CLI</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="mt-3 max-h-[380px] overflow-auto font-mono text-[11px] leading-relaxed text-[#eef5e9]">
                <code>{cliSetupSnippet}</code>
              </pre>
            </div>

            <div className="mt-3 rounded-lg border border-[#f7f1de]/20 bg-black/30 px-3 py-2 font-mono text-[10px] text-[#d9c98a]">
              NOTE: 1.00 USDC = 10,000,000 stroops (7 decimals).{' '}
              {address
                ? `Active Freighter wallet (${shortenAddress(address, 5, 4)}) detected.`
                : 'Import the printed S... secrets into Freighter on Testnet after running.'}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 02: 4-TIER CREDIT SCORING & 50% LTV UNDERWRITING */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
          <div>
            <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
              DOC_02 // CASH-FLOW CREDIT TIERS &amp; BORROW LIMITS
            </span>
            <DroppingHeading
              lines={['4-Tier Progressive Credit Caps & Rolling 8-Inflow Formula']}
              className="mt-1 text-xl font-black text-[#1d2a1e]"
            />
          </div>
          <span className="rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-3.5 py-1 font-mono text-xs font-black text-[#8a5a17] shadow-[2px_2px_0_#1d2a1e]">
            LIMIT = MIN(ROLLING_8_AVG × 50%, TIER_CAP)
          </span>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-[#344433] sm:text-sm">
          RemitCredit maintains an on-chain sliding window of up to your last{' '}
          <strong className="text-[#1d2a1e]">8 verified net remittances</strong> (
          <code className="rounded bg-[#eef5e9] px-1 font-mono text-[#166534]">recent_inflows</code>
          ). Your drawable credit limit is <strong className="text-[#166534]">50%</strong> of that
          rolling average, capped by your unlocked Tier ceiling and available idle LP liquidity.
          All credit draws carry a <strong className="text-[#1d2a1e]">Fixed 30-Day</strong>{' '}
          maturity (<code className="font-mono">2,592,000s</code>) at a flat{' '}
          <strong className="text-[#8a5a17]">{formatBps(config.loanFeeBps)}</strong> origination fee.
        </p>

        <div className="mt-4 overflow-x-auto rounded-2xl border-2 border-[#1d2a1e] bg-[#fffdf4]">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="rc-sans border-b-2 border-[#1d2a1e] bg-[#f7f1de] text-[11px] font-black uppercase text-[#1d2a1e]">
                <th className="px-4 py-3">Credit Tier</th>
                <th className="px-4 py-3">Min Verified Cycles</th>
                <th className="px-4 py-3">Loans Repaid</th>
                <th className="px-4 py-3">Min 8-Inflow Avg</th>
                <th className="px-4 py-3 text-right">Max Tier Cap (USDC)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dashed divide-[#1d2a1e]/30">
              <tr>
                <td className="px-4 py-3 font-bold text-[#5a6a5a]">Tier 0 (Locked)</td>
                <td className="px-4 py-3 text-[#5a6a5a]">&lt; {config.minCyclesRequired} cycles</td>
                <td className="px-4 py-3 text-[#5a6a5a]">0</td>
                <td className="px-4 py-3 text-[#5a6a5a]">Any</td>
                <td className="px-4 py-3 text-right font-bold text-[#5a6a5a]">$0.00 USDC</td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-black text-[#1d2a1e]">Tier 1 (Starter)</td>
                <td className="px-4 py-3 text-[#1d2a1e]">&ge; {config.minCyclesRequired} cycles</td>
                <td className="px-4 py-3 text-[#344433]">0+</td>
                <td className="px-4 py-3 text-[#344433]">&gt; $0.00</td>
                <td className="px-4 py-3 text-right font-black text-[#1d2a1e]">
                  ${formatUsdc(config.tier1Cap)} USDC
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-black text-[#166534]">Tier 2 (Growth)</td>
                <td className="px-4 py-3 text-[#1d2a1e]">&ge; 6 cycles</td>
                <td className="px-4 py-3 text-[#1d2a1e]">&ge; 1 loan</td>
                <td className="px-4 py-3 text-[#1d2a1e]">&ge; ${formatUsdc(config.tier2Cap, 0)}</td>
                <td className="px-4 py-3 text-right font-black text-[#166534]">
                  ${formatUsdc(config.tier2Cap)} USDC
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-black text-[#166534]">Tier 3 (Prime)</td>
                <td className="px-4 py-3 text-[#1d2a1e]">&ge; 10 cycles</td>
                <td className="px-4 py-3 text-[#1d2a1e]">&ge; 2 loans</td>
                <td className="px-4 py-3 text-[#1d2a1e]">&ge; ${formatUsdc(config.tier3Cap, 0)}</td>
                <td className="px-4 py-3 text-right font-black text-[#166534]">
                  ${formatUsdc(config.tier3Cap)} USDC
                </td>
              </tr>
              <tr className="bg-[#eef5e9]">
                <td className="px-4 py-3 font-black text-[#8a5a17]">Tier 4 (Sovereign Max)</td>
                <td className="px-4 py-3 font-bold text-[#1d2a1e]">&ge; 15 cycles</td>
                <td className="px-4 py-3 font-bold text-[#1d2a1e]">&ge; 4 loans</td>
                <td className="px-4 py-3 font-bold text-[#1d2a1e]">
                  &ge; ${formatUsdc(config.tier4Cap, 0)}
                </td>
                <td className="px-4 py-3 text-right font-black text-[#8a5a17]">
                  ${formatUsdc(config.tier4Cap)} USDC
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 03: REMITTANCE FEES, LIQUIDITY POOL & DEFAULT REHABILITATION (Sticky Notes) */}
      <div className="rc-paper grid grid-cols-1 gap-6 rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] lg:grid-cols-3">
        {/* Card 1: Remittance Fees & Waterfall */}
        <div className="rc-tape -rotate-1 rounded-sm border-2 border-[#1d2a1e] bg-[#dff2d6] p-5 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center gap-2 text-xs font-black uppercase text-[#166534]">
            <SplitSquareVertical className="h-4 w-4 text-[#166534]" />
            <span>DOC_03 // REMITTANCE &amp; WATERFALL</span>
          </div>
          <h3 className="mt-2 text-lg font-black text-[#1d2a1e]">
            Fee Structure &amp; Automated Repayment Split
          </h3>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#344433]">
            <li>
              <strong className="text-[#1d2a1e]">Minimum Transfer:</strong>{' '}
              <span className="font-mono font-bold text-[#166534]">100.00 USDC</span> net delivery
              per cross-border wire.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">Remittance Protocol Fee:</strong>{' '}
              <span className="font-mono font-bold text-[#8a5a17]">
                {formatBps(config.remitFeeBps)}
              </span>{' '}
              per wire, strictly capped at{' '}
              <span className="font-mono font-bold text-[#166534]">
                ${formatUsdc(config.remitFeeCap, 0)} USDC
              </span>
              . 100% flows into the First-Loss Backstop Reserve.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">On-Time Waterfall:</strong> When a loan is active
              and on time,{' '}
              <span className="font-mono font-bold text-[#8a5a17]">
                {formatBps(config.waterfallSplitBps)}
              </span>{' '}
              of total loan debt is deducted and{' '}
              <span className="font-mono font-bold text-[#166534]">
                {formatBps(directSplitBps)}
              </span>{' '}
              goes to the recipient.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">Overdue Sweep:</strong> If an incoming wire arrives
              past <code className="font-mono">due_at</code>, <strong>100%</strong> of remaining
              debt is cleared automatically.
            </li>
          </ul>
        </div>

        {/* Card 2: Liquidity Pool & Share Accounting */}
        <div className="rc-tape rotate-1 rounded-sm border-2 border-[#1d2a1e] bg-[#fff3c4] p-5 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center gap-2 text-xs font-black uppercase text-[#8a5a17]">
            <Landmark className="h-4 w-4 text-[#8a5a17]" />
            <span>DOC_04 // LIQUIDITY POOL (LP)</span>
          </div>
          <h3 className="mt-2 text-lg font-black text-[#1d2a1e]">
            Pro-Rata Share Yield &amp; Withdrawal Rules
          </h3>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#344433]">
            <li>
              <strong className="text-[#1d2a1e]">ERC-4626 Vault Shares:</strong> Depositing USDC
              (minimum <span className="font-mono font-bold">100.00 USDC</span>) mints proportional
              shares (<code className="font-mono">provide_liquidity</code>).
            </li>
            <li>
              <strong className="text-[#1d2a1e]">Fee Allocation:</strong>{' '}
              <span className="font-mono font-bold text-[#166534]">
                {formatBps(lpYieldShareBps)}
              </span>{' '}
              of every realized <span className="font-mono">{formatBps(config.loanFeeBps)}</span>{' '}
              loan fee goes to LPs;{' '}
              <span className="font-mono font-bold text-[#8a5a17]">
                {formatBps(config.backstopFeeBps)}
              </span>{' '}
              reinforces the Backstop Reserve.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">Pro-Rata Idle Cash:</strong> Each LP can withdraw
              up to <code className="font-mono">(user_shares × idle_cash) / total_shares</code>.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">Role Isolation:</strong> Active LPs cannot draw
              loans, and active borrowers cannot supply LP liquidity until settled.
            </li>
          </ul>
        </div>

        {/* Card 3: 6-Strike Default & LP-First Rehabilitation */}
        <div className="rc-tape -rotate-1 rounded-sm border-2 border-[#1d2a1e] bg-[#ffe4d6] p-5 shadow-[4px_4px_0_#1d2a1e]">
          <div className="rc-sans flex items-center gap-2 text-xs font-black uppercase text-rose-800">
            <Scale className="h-4 w-4 text-rose-800" />
            <span>DOC_05 // DEFAULT &amp; RECOVERY</span>
          </div>
          <h3 className="mt-2 text-lg font-black text-[#1d2a1e]">
            6-Strike Enforcement &amp; LP-First Rehabilitation
          </h3>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#344433]">
            <li>
              <strong className="text-[#1d2a1e]">Progressive Overdue Strikes:</strong> Each elapsed
              30-day period past <code className="font-mono">due_at</code> adds a{' '}
              <span className="font-mono font-bold text-rose-800">
                +{formatBps(config.loanFeeBps)}
              </span>{' '}
              late fee up to <strong>6 strikes</strong>.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">Backstop First-Loss Absorption:</strong> At 6
              strikes, <code className="font-mono">slash_default</code> suspends the account and
              SEP-12 nullifier, covering unpaid principal from{' '}
              <code className="font-mono">backstop_reserve</code> first.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">LP-First Rehabilitation Cure:</strong> Paying{' '}
              <code className="font-mono">defaulted_debt + 50% penalty</code> restores any{' '}
              <code className="font-mono">uncovered_lp_loss</code> <strong>plus 100% of accrued
              6-strike fees</strong> directly to LPs first.
            </li>
            <li>
              <strong className="text-[#1d2a1e]">Credit Reset:</strong> Rehabilitated accounts
              reset to Tier 0 (0 cycles) and must rebuild history from scratch.
            </li>
          </ul>
        </div>
      </div>

      {/* SECTION 04: LIVE ON-CHAIN GOVERNANCE CONSTANTS */}
      <section className="rc-paper rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-[#166534]" />
            <DroppingHeading
              lines={['Live On-Chain Risk & Governance Constants']}
              className="text-lg font-black text-[#1d2a1e]"
            />
          </div>
          <span className="font-mono text-[10px] font-bold text-[#5a6a5a]">
            SOURCE: GET_PROTOCOL_CONFIG()
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
              Min Remittance Cycles
            </div>
            <div className="tabular-nums mt-1 text-lg font-black text-[#1d2a1e]">
              {config.minCyclesRequired} cycles
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
              Cycle / Repay Cooldown
            </div>
            <div className="tabular-nums mt-1 text-lg font-black text-[#1d2a1e]">
              {Number(config.minCycleIntervalSecs)}s / {Number(config.postRepayCooldownSecs)}s
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#dff2d6] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
              Remit Fee &rarr; Backstop
            </div>
            <div className="tabular-nums mt-1 text-lg font-black text-[#166534]">
              {formatBps(config.remitFeeBps)} (Max ${formatUsdc(config.remitFeeCap, 0)})
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#eef5e9] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
              Auto-Repay Waterfall
            </div>
            <div className="tabular-nums mt-1 text-lg font-black text-[#166534]">
              {formatBps(config.waterfallSplitBps)} / {formatBps(directSplitBps)}
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fff3c4] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#8a5a17]">
              Loan Fee &amp; Strike Limit
            </div>
            <div className="tabular-nums mt-1 text-lg font-black text-[#8a5a17]">
              {formatBps(config.loanFeeBps)} · 6 Strikes
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
              4-Tier Credit Caps
            </div>
            <div className="tabular-nums mt-1 font-mono text-sm font-black text-[#1d2a1e]">
              ${formatUsdc(config.tier1Cap, 0)} / ${formatUsdc(config.tier2Cap, 0)} / $
              {formatUsdc(config.tier3Cap, 0)} / ${formatUsdc(config.tier4Cap, 0)}
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
              Loan Maturity Term
            </div>
            <div className="tabular-nums mt-1 text-lg font-black text-[#1d2a1e]">
              Fixed 30 Days
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#dff2d6] p-4">
            <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
              Backstop Debt Coverage
            </div>
            <div className="tabular-nums mt-1 text-lg font-black text-[#166534]">
              {poolStats.totalLent > 0n
                ? `${((Number(poolStats.backstopReserve) / Number(poolStats.totalLent)) * 100).toFixed(2)}%`
                : '100% (No Debt)'}
            </div>
          </div>
        </div>

        {/* Anti-Sybil Footer Strip */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[#1d2a1e]/50 bg-white px-4 py-3 font-mono text-[11px] font-bold text-[#344433]">
          <span className="inline-flex items-center gap-1.5 text-[#166534]">
            <Fingerprint className="h-4 w-4" />
            <span>SEP-12 SALTED SHA-256 NULLIFIER · ZERO RAW PII ON-CHAIN</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#8a5a17]">
            <ShieldAlert className="h-4 w-4" />
            <span>50% ROLLING 8-REMITTANCE LTV UNDERWRITING</span>
          </span>
        </div>
      </section>
    </div>
  );
};
