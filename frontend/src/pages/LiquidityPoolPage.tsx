import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Landmark,
  Layers,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { BackstopMetricsCard } from '@/components/lender/BackstopMetricsCard';
import { LiquidityPoolCard } from '@/components/lender/LiquidityPoolCard';
import { getExplorerTxUrl } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import {
  ActiveLoanData,
  LpPositionBreakdown,
  PoolStatsData,
  ProtocolConfigData,
} from '@/hooks/useBorrowerProfile';
import { KycStanding } from '@/hooks/useKycStatus';
import { ProtocolEventItem } from '@/hooks/useProtocolEvents';
import { formatBps, shortenAddress } from '@/utils/stroops';

interface LiquidityPoolPageProps {
  activeLoan?: ActiveLoanData | null;
  poolStats: PoolStatsData;
  config: ProtocolConfigData;
  usdcBalance: bigint;
  lpDeposit: bigint;
  lpShares: bigint;
  lpPosition?: LpPositionBreakdown;
  kycStatus: KycStanding;
  events: ProtocolEventItem[];
  isEventsLoading: boolean;
  onRefreshAll: () => Promise<void>;
}

const ITEMS_PER_PAGE = 10;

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

export const LiquidityPoolPage: React.FC<LiquidityPoolPageProps> = ({
  activeLoan = null,
  poolStats,
  config,
  usdcBalance,
  lpDeposit,
  lpShares,
  lpPosition,
  kycStatus,
  events,
  isEventsLoading,
  onRefreshAll,
}) => {
  const { address } = useWallet();
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [dropKey, setDropKey] = useState(0);
  const heroRef = useRef<HTMLElement | null>(null);
  const wasHeroVisible = useRef(false);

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

  const taglineWords = ['Provide', 'Liquidity.', 'Power', 'Credit.', 'Earn', 'Together.'];

  // When no wallet is connected, show no LP history; when connected, scope strictly to that wallet's LP IN / LP OUT
  const lpEvents = useMemo(() => {
    if (!address) return [];
    const normalizedWallet = address.trim().toUpperCase();
    return events.filter(
      (ev) =>
        (ev.tx_category === 'LP_SUPPLY' || ev.tx_category === 'LP_WITHDRAW') &&
        (ev.wallet_address || '').trim().toUpperCase() === normalizedWallet
    );
  }, [address, events]);

  // Filter by LP wallet address, tx hash, direction, timestamp, or amount
  const filteredLpEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return lpEvents;
    return lpEvents.filter(
      (ev) =>
        (ev.wallet_address && ev.wallet_address.toLowerCase().includes(q)) ||
        (ev.tx_hash && ev.tx_hash.toLowerCase().includes(q)) ||
        (ev.timestamp_ist && ev.timestamp_ist.toLowerCase().includes(q)) ||
        (ev.tx_category && ev.tx_category.toLowerCase().includes(q)) ||
        String(ev.gross_amount_usdc ?? '').includes(q)
    );
  }, [lpEvents, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [address, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredLpEvents.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * ITEMS_PER_PAGE;
  const paginatedLpEvents = filteredLpEvents.slice(startIdx, startIdx + ITEMS_PER_PAGE);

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
        @keyframes rc-underline{from{stroke-dashoffset:130}to{stroke-dashoffset:0}}
        .rc-underline{stroke-dasharray:130;animation:rc-underline 1.1s ease .9s forwards}
      `}</style>

      {/* Editorial Paper Header with Dropping Tagline */}
      <section
        ref={heroRef}
        className="rc-paper relative overflow-hidden rounded-[28px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e] sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-3">
          <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
            ⌜ SEC_04 // LIQUIDITY_VAULT_ARCHITECTURE ⌝
          </span>
          <span className="rc-stamp px-2.5 py-0.5 font-mono text-[10px] font-black">
            MIN SUPPLY: 100 USDC
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[3px_3px_0_#1d2a1e]">
              <Landmark className="h-6 w-6 text-[#166534]" />
            </div>
            <div className="space-y-1.5">
              {/* Dropping Tagline */}
              <div
                key={dropKey}
                className="text-xl font-black leading-tight tracking-tight text-[#166534] sm:text-2xl"
                aria-label="Provide Liquidity. Power Credit. Earn Together."
              >
                {taglineWords.map((w, i) => (
                  <span
                    key={i}
                    className="rc-word mr-[0.22em]"
                    style={{ animationDelay: `${i * 0.18}s` }}
                  >
                    {w}
                  </span>
                ))}
                <svg
                  className="mt-1 block h-2.5 w-48 max-w-full"
                  viewBox="0 0 220 10"
                  preserveAspectRatio="none"
                  aria-hidden
                >
                  <path
                    className="rc-underline"
                    d="M3 7 Q60 2 110 6 T217 4"
                    fill="none"
                    stroke="#166534"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
              </div>

              <div className="rc-sans flex flex-wrap items-center gap-2 text-[11px] font-black uppercase tracking-widest">
                <span className="text-[#8a5a17]">◈ ERC-4626 PRO-RATA LIQUIDITY VAULT</span>
                <span className="text-[#5a6a5a]">//</span>
                <span className="text-[#166534]">MIN SUPPLY: 100 USDC</span>
              </div>

              <h1 className="text-2xl font-black tracking-tight text-[#1d2a1e] sm:text-4xl">
                USDC Liquidity Vault &amp; Backstop
              </h1>

              <p className="max-w-2xl text-xs leading-relaxed text-[#344433] sm:text-sm">
                Supply USDC to underwrite verified cross-border remittance streams and earn{' '}
                <strong className="text-[#166534]">{formatBps(config.loanFeeBps)}</strong> loan
                yield shielded by the First-Loss Backstop.
              </p>
            </div>
          </div>

          <div className="rc-sans flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#dff2d6] px-3 py-1.5 font-black text-[#166534] shadow-[2px_2px_0_#1d2a1e]">
              <ShieldCheck className="h-4 w-4 text-[#166534]" />
              <span>{formatBps(config.backstopFeeBps)} BACKSTOP CUT</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-3 py-1.5 font-black text-[#8a5a17] shadow-[2px_2px_0_#1d2a1e]">
              <Layers className="h-4 w-4 text-[#8a5a17]" />
              <span>{formatBps(config.waterfallSplitBps)} WATERFALL</span>
            </span>
          </div>
        </div>
      </section>

      {/* LP Metrics & Distinct Personal Position Controls (SEP-12 KYC Gated) */}
      <LiquidityPoolCard
        isConnected={Boolean(address)}
        hasActiveLoan={Boolean(activeLoan)}
        kycStatus={kycStatus}
        poolStats={poolStats}
        config={config}
        usdcBalance={usdcBalance}
        lpDeposit={lpDeposit}
        lpShares={lpShares}
        lpPosition={lpPosition}
        onSuccess={onRefreshAll}
      />

      {/* First-Loss Backstop Coverage & Fee Split Card */}
      <BackstopMetricsCard poolStats={poolStats} config={config} />

      {/* LP-Only Activity Ledger — Shown ONLY when a Freighter wallet is connected */}
      {address && (
        <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e]">
          <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
            ⌜ LP_FLOW_LEDGER // WALLET: {shortenAddress(address, 5, 4)} ⌝
          </span>

          {/* Header & Search Bar */}
          <div className="mt-2 flex flex-col justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4 sm:flex-row sm:items-center">
            <div>
              <div className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
                ◈ LIQUIDITY PROVIDER FLOWS
              </div>
              <DroppingHeading
                lines={['LP Supply & Withdraw Ledger']}
                className="mt-0.5 text-lg font-black text-[#1d2a1e]"
              />
              <p className="text-xs text-[#344433]">
                Showing {paginatedLpEvents.length} of {filteredLpEvents.length} LP deposits &amp;
                withdrawals for {shortenAddress(address, 6, 5)}
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5a6a5a]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search LP tx hash or IST date..."
                className="w-full rounded-xl border-2 border-[#1d2a1e] bg-white py-2 pl-9 pr-8 font-mono text-xs text-[#1d2a1e] placeholder-[#8a9a8a] focus:border-[#166534] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  title="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5a6a5a] hover:text-[#1d2a1e]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* LP IN / LP OUT Rows */}
          {paginatedLpEvents.length === 0 ? (
            <div className="py-10 text-center font-mono text-xs font-bold text-[#5a6a5a]">
              {isEventsLoading
                ? 'SYNCING LP SUPPLY & WITHDRAWAL RECORDS...'
                : searchQuery
                ? 'NO LP TRANSACTIONS MATCH YOUR SEARCH.'
                : 'NO LP DEPOSITS OR WITHDRAWALS RECORDED FOR THIS WALLET YET.'}
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              {paginatedLpEvents.map((ev) => {
                const isSupply = ev.tx_category === 'LP_SUPPLY';
                const amount = Number(ev.gross_amount_usdc || 0).toFixed(2);

                return (
                  <div
                    key={ev.event_id}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-[#1d2a1e]/30 bg-white px-4 py-3 text-[#1d2a1e] transition hover:border-[#166534] sm:flex-row sm:items-center"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                          isSupply
                            ? 'border-[#166534]/40 bg-[#dff2d6] text-[#166534]'
                            : 'border-[#8a5a17]/40 bg-[#fff3c4] text-[#8a5a17]'
                        }`}
                      >
                        {isSupply ? (
                          <ArrowDownToLine className="h-4 w-4" />
                        ) : (
                          <ArrowUpFromLine className="h-4 w-4" />
                        )}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2 font-mono">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wider ring-1 ${
                              isSupply
                                ? 'bg-[#dff2d6] text-[#166534] ring-[#166534]/40'
                                : 'bg-[#fff3c4] text-[#8a5a17] ring-[#8a5a17]/40'
                            }`}
                          >
                            {isSupply ? 'LP IN · SUPPLY' : 'LP OUT · WITHDRAW'}
                          </span>
                          {ev.wallet_address && (
                            <span className="rounded bg-[#eef5e9] px-1.5 py-0.5 text-[11px] font-bold text-[#166534]">
                              {shortenAddress(ev.wallet_address, 6, 5)}
                            </span>
                          )}
                          {ev.timestamp_ist && (
                            <span className="text-[10px] text-[#5a6a5a]">{ev.timestamp_ist} IST</span>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-[#344433]">
                          {isSupply ? (
                            <>
                              Supplied{' '}
                              <strong className="tabular-nums text-[#166534]">
                                {amount} USDC
                              </strong>{' '}
                              into the Liquidity Vault
                            </>
                          ) : (
                            <>
                              Withdrew{' '}
                              <strong className="tabular-nums text-[#8a5a17]">
                                {amount} USDC
                              </strong>{' '}
                              from the Liquidity Vault
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {ev.tx_hash && (
                      <a
                        href={getExplorerTxUrl(ev.tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 self-start rounded-lg border border-[#1d2a1e]/40 bg-[#fffdf4] px-2.5 py-1 font-mono text-[11px] font-bold text-[#344433] transition hover:border-[#166534] hover:text-[#166534] sm:self-center"
                      >
                        <span>{shortenAddress(ev.tx_hash, 6, 4)}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination Controls (Max 10 per page) */}
          {filteredLpEvents.length > ITEMS_PER_PAGE && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t-2 border-dashed border-[#1d2a1e]/30 pt-4 font-mono text-xs text-[#1d2a1e]">
              <span className="text-[#4a5a4a]">
                Page <strong className="text-[#1d2a1e]">{safePage}</strong> of{' '}
                <strong className="text-[#1d2a1e]">{totalPages}</strong> (10 per page)
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                  className="inline-flex items-center gap-1 rounded-lg border-2 border-[#1d2a1e] bg-white px-3 py-1.5 font-semibold text-[#1d2a1e] transition hover:border-[#166534] hover:text-[#166534] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Previous</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                  className="inline-flex items-center gap-1 rounded-lg border-2 border-[#1d2a1e] bg-white px-3 py-1.5 font-semibold text-[#1d2a1e] transition hover:border-[#166534] hover:text-[#166534] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};