import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Filter,
  History,
  Landmark,
  Layers,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Split,
  Wallet,
  X,
} from 'lucide-react';
import { BorrowModal } from '@/components/borrower/BorrowModal';
import { getExplorerTxUrl } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import { useAccountHistory } from '@/hooks/useAccountHistory';
import { useBorrowerProfile } from '@/hooks/useBorrowerProfile';
import { ProtocolEventItem } from '@/hooks/useProtocolEvents';
import { formatDueCountdown, formatUnixToIST, formatUsdc, shortenAddress } from '@/utils/stroops';

const CATEGORY_FILTERS = [
  { id: 'ALL', label: 'All Activity' },
  { id: 'REMITTANCE_IN', label: 'Received Remittances' },
  { id: 'REMITTANCE_OUT', label: 'Sent Remittances' },
  { id: 'INSTANT_BORROW', label: 'Credit Draws' },
  { id: 'WATERFALL_REPAY', label: 'Waterfall Splits' },
  { id: 'DIRECT_REPAY', label: 'Direct Repayments' },
  { id: 'LP_SUPPLY', label: 'LP Supply' },
  { id: 'LP_WITHDRAW', label: 'LP Withdraw' },
  { id: 'KYC_VERIFIED', label: 'SEP-12 KYC' },
  { id: 'LOAN_DEFAULT', label: 'Defaults' },
  { id: 'ACCOUNT_REHABILITATED', label: 'Rehabilitations' },
];

const CATEGORY_META: Record<
  string,
  {
    label: string;
    badgeClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  WATERFALL_REPAY: {
    label: 'WATERFALL SPLIT',
    badgeClass: 'bg-[#eef5e9] text-[#166534] ring-[#166534]/40',
    icon: Split,
  },
  DIRECT_REPAY: {
    label: 'DIRECT REPAYMENT',
    badgeClass: 'bg-[#dff2d6] text-[#166534] ring-[#166534]/40',
    icon: CheckCircle2,
  },
  REMITTANCE_IN: {
    label: 'REMITTANCE IN',
    badgeClass: 'bg-[#dff2d6] text-[#166534] ring-[#166534]/40',
    icon: ArrowDownLeft,
  },
  REMITTANCE_OUT: {
    label: 'REMITTANCE OUT',
    badgeClass: 'bg-[#fff3c4] text-[#8a5a17] ring-[#8a5a17]/40',
    icon: Send,
  },
  INSTANT_BORROW: {
    label: 'CREDIT DRAWN',
    badgeClass: 'bg-[#fff3c4] text-[#8a5a17] ring-[#8a5a17]/40',
    icon: ArrowUpRight,
  },
  LP_SUPPLY: {
    label: 'LP SUPPLY',
    badgeClass: 'bg-[#eef5e9] text-[#166534] ring-[#166534]/40',
    icon: Landmark,
  },
  LP_WITHDRAW: {
    label: 'LP WITHDRAW',
    badgeClass: 'bg-[#fff3c4] text-[#8a5a17] ring-[#8a5a17]/40',
    icon: Landmark,
  },
  KYC_VERIFIED: {
    label: 'SEP-12 KYC',
    badgeClass: 'bg-[#dff2d6] text-[#166534] ring-[#166534]/40',
    icon: ShieldCheck,
  },
  LOAN_DEFAULT: {
    label: 'DEFAULT SLASHED',
    badgeClass: 'bg-[#ffe4d6] text-rose-800 ring-rose-700/40',
    icon: Ban,
  },
  ACCOUNT_REHABILITATED: {
    label: 'BAN LIFTED · CURED',
    badgeClass: 'bg-[#fff3c4] text-[#8a5a17] ring-[#8a5a17]/40',
    icon: CheckCircle2,
  },
};

const ITEMS_PER_PAGE = 15;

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

export const AccountHistoryPage: React.FC = () => {
  const { address, connect, isConnecting } = useWallet();
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [appliedSearch, setAppliedSearch] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [selectedTx, setSelectedTx] = useState<ProtocolEventItem | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isRepayModalOpen, setIsRepayModalOpen] = useState<boolean>(false);

  const { profile, activeLoan, poolStats, config, usdcBalance, refresh } = useBorrowerProfile();
  // Keep limit at 100 so backend FastAPI Query(..., le=100/200) validation always succeeds
  const { transactions, isLoading, error, refreshHistory } = useAccountHistory(
    address,
    selectedCategory,
    100
  );

  const formattedError = useMemo(() => {
    if (!error) return null;
    if (typeof error === 'string' && error !== '[object Object]') return error;
    return 'Unable to load account transaction history from keeper.';
  }, [error]);

  // Strictly scope to the connected wallet address
  const walletTransactions = useMemo(() => {
    if (!address) return [];
    const normalizedWallet = address.trim().toUpperCase();
    return transactions.filter(
      (tx) => !tx.wallet_address || tx.wallet_address.trim().toUpperCase() === normalizedWallet
    );
  }, [address, transactions]);

  // Apply search query across hash, category, event, counterparty, timestamp, ledger, or amounts
  const filteredTransactions = useMemo(() => {
    const q = appliedSearch.trim().toLowerCase();
    if (!q) return walletTransactions;
    return walletTransactions.filter(
      (tx) =>
        (tx.tx_hash && tx.tx_hash.toLowerCase().includes(q)) ||
        (tx.event_id && tx.event_id.toLowerCase().includes(q)) ||
        (tx.tx_category && tx.tx_category.toLowerCase().includes(q)) ||
        (tx.event_type && tx.event_type.toLowerCase().includes(q)) ||
        (tx.counterparty && tx.counterparty.toLowerCase().includes(q)) ||
        (tx.timestamp_ist && tx.timestamp_ist.toLowerCase().includes(q)) ||
        String(tx.ledger ?? '').includes(q) ||
        String(tx.gross_amount_usdc ?? '').includes(q) ||
        String(tx.user_net_usdc ?? '').includes(q)
    );
  }, [walletTransactions, appliedSearch]);

  useEffect(() => {
    setCurrentPage(1);
  }, [address, selectedCategory, appliedSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * ITEMS_PER_PAGE;
  const paginatedTransactions = filteredTransactions.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedSearch(searchInput);
    setCurrentPage(1);
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setAppliedSearch('');
    setCurrentPage(1);
  };

  const handleSyncAll = async () => {
    await Promise.all([refresh(), refreshHistory()]);
  };

  const handleCopyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleExportCsv = () => {
    if (!filteredTransactions.length) return;
    const headers = [
      'event_id',
      'tx_hash',
      'ledger',
      'timestamp_ist',
      'wallet_address',
      'counterparty',
      'tx_category',
      'event_type',
      'gross_amount_usdc',
      'pool_allocated_usdc',
      'user_net_usdc',
      'fee_or_yield_usdc',
      'remaining_debt_usdc',
      'credit_tier',
      'status',
    ];
    const rows = filteredTransactions.map((tx) =>
      headers
        .map((h) => JSON.stringify((tx as unknown as Record<string, unknown>)[h] ?? ''))
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `remitcredit-history-${address ? address.slice(0, 8) : 'wallet'}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const dueInfo = activeLoan ? formatDueCountdown(activeLoan.dueAt) : null;

  return (
    <div className="rc-human space-y-8 pb-12 text-[#1d2a1e]">
      <style>{`
        .rc-human{font-family: Georgia,'Times New Roman',serif}
        .rc-sans{font-family: ui-sans-serif,system-ui,sans-serif}
        .rc-hand{font-family:'Segoe Print','Bradley Hand','Comic Sans MS',cursive}
        .rc-paper{background:#f7f1de;background-image:radial-gradient(#1d2a1e12 1px,transparent 1px);background-size:22px 22px}
        .rc-ledger{background:repeating-linear-gradient(#fffdf4 0,#fffdf4 31px,#cbd5c8 31px,#fffdf4 32px)}
        .rc-stamp{border:2.5px solid #166534;color:#166534;border-radius:9999px;transform:rotate(-8deg)}
        @keyframes rc-word{0%{transform:translateY(-42px) rotate(-6deg);opacity:0}25%{opacity:1}100%{transform:translateY(0) rotate(0deg);opacity:1}}
        .rc-word{display:inline-block;opacity:0;animation:rc-word 1.2s cubic-bezier(.2,.9,.3,1.2) forwards}
      `}</style>

      {/* Editorial Paper Ledger Header */}
      <section className="rc-paper relative overflow-hidden rounded-[28px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e] sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-3">
          <span className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
            ⌜ SEC_05 // ACCOUNT_AUDIT_LEDGER ⌝
          </span>
          <span className="rc-stamp px-2.5 py-0.5 font-mono text-[10px] font-black">
            IST AUDIT BOOK ✓
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[3px_3px_0_#1d2a1e]">
              <History className="h-6 w-6 text-[#166534]" />
            </div>
            <div>
              <div className="rc-sans flex flex-wrap items-center gap-2 text-[11px] font-black uppercase tracking-widest">
                <span className="text-[#166534]">◈ SOROBAN EVENT LEDGER</span>
                <span className="text-[#5a6a5a]">//</span>
                <span className="text-[#8a5a17]">
                  {address ? `WALLET: ${shortenAddress(address, 6, 5)}` : 'WALLET DISCONNECTED'}
                </span>
              </div>
              <DroppingHeading
                as="h1"
                lines={['Account Ledger & Audit History']}
                className="mt-1 text-2xl font-black tracking-tight text-[#1d2a1e] sm:text-4xl"
              />
              <p className="mt-1 text-xs text-[#344433] sm:text-sm">
                Wallet-scoped Soroban contract history synced in Indian Standard Time (IST). Click
                any transaction row to inspect full cryptographic audit details.
              </p>
            </div>
          </div>

          {address && (
            <div className="rc-sans flex flex-wrap items-center gap-2.5 text-xs">
              <button
                type="button"
                onClick={handleSyncAll}
                disabled={isLoading}
                className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#fffdf4] px-4 py-2 font-black text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-[#166534]' : ''}`}
                />
                <span>Sync Ledger</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredTransactions.length === 0}
                className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-2 font-black uppercase tracking-wider text-white shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5 disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#d5d0be] disabled:text-[#6a7268] disabled:shadow-none"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
            </div>
          )}
        </div>

        {/* Category Filter Pills + Search Bar with Search Button (Only when wallet is connected) */}
        {address && (
          <div className="mt-6 space-y-4 border-t-2 border-dashed border-[#1d2a1e]/30 pt-5">
            <div className="rc-sans flex flex-wrap items-center gap-1.5">
              <Filter className="mr-1 h-3.5 w-3.5 text-[#166534]" />
              {CATEGORY_FILTERS.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`rounded-full border border-[#1d2a1e] px-3 py-1 text-[11px] font-black transition ${
                    selectedCategory === cat.id
                      ? 'bg-[#166534] text-white shadow-[2px_2px_0_#1d2a1e]'
                      : 'bg-[#fffdf4] text-[#344433] hover:bg-[#eef5e9]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5a6a5a]" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    if (!e.target.value.trim() && appliedSearch) {
                      setAppliedSearch('');
                    }
                  }}
                  placeholder="Search by tx hash, counterparty, category, ledger #, IST date, or USDC amount..."
                  className="w-full rounded-xl border-2 border-[#1d2a1e] bg-white py-2.5 pl-10 pr-9 font-mono text-xs text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    title="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5a6a5a] hover:text-[#1d2a1e]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="rc-sans flex items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#f3c969] px-5 py-2.5 text-xs font-black uppercase tracking-wider text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Search</span>
                </button>
                {appliedSearch && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="rounded-full border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-xs font-black text-[#1d2a1e] hover:bg-[#eef5e9]"
                  >
                    Reset
                  </button>
                )}
              </div>
            </form>
          </div>
        )}
      </section>

      {/* Active Loan & One-Click Full Settlement Card */}
      {address && activeLoan && (
        <div className="rc-paper flex flex-wrap items-center justify-between gap-4 rounded-[24px] border-2 border-[#1d2a1e] bg-[#fff3c4] p-5 shadow-[6px_6px_0_#1d2a1e]">
          <div className="space-y-1">
            <div className="rc-sans flex flex-wrap items-center gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-[#8a5a17]">
                ● ACTIVE LOAN OBLIGATION
              </span>
              {dueInfo && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#1d2a1e] bg-white px-2.5 py-0.5 text-[11px] font-black text-[#8a5a17]">
                  <Clock className="h-3 w-3" />
                  {dueInfo.label}
                </span>
              )}
            </div>
            <div className="tabular-nums text-2xl font-black text-[#1d2a1e]">
              {formatUsdc(activeLoan.remainingDebt)} USDC{' '}
              <span className="rc-sans text-xs font-bold text-[#4a5a4a]">
                remaining of {formatUsdc(activeLoan.totalOwed)} USDC total owed
              </span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-[#344433]">
              <CalendarClock className="h-3.5 w-3.5 text-[#8a5a17]" />
              <span>DUE BY (IST): {formatUnixToIST(activeLoan.dueAt)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsRepayModalOpen(true)}
            className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-5 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Pay Full Loan ({formatUsdc(activeLoan.remainingDebt)} USDC)</span>
          </button>
        </div>
      )}

      {/* State 1: No Wallet Connected */}
      {!address ? (
        <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-12 text-center shadow-[6px_6px_0_#1d2a1e]">
          <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
            ⌜ WALLET_AUTH // REQUIRED ⌝
          </span>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[3px_3px_0_#1d2a1e]">
            <Wallet className="h-7 w-7 text-[#166534]" />
          </div>
          <DroppingHeading
            lines={['No Wallet Connected · Connect Freighter to View History']}
            className="mt-4 text-xl font-black text-[#1d2a1e]"
          />
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#344433]">
            Your ledger audit trail is bound to your Stellar address. Connect your Freighter
            wallet to inspect your personal remittances, credit draws, waterfall splits, and LP
            positions.
          </p>
          <button
            type="button"
            onClick={connect}
            disabled={isConnecting}
            className="rc-sans mt-6 inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-6 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:opacity-60"
          >
            <Wallet className="h-4 w-4" />
            <span>{isConnecting ? 'Connecting Freighter...' : 'Connect Freighter Wallet'}</span>
          </button>
        </div>
      ) : formattedError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#1d2a1e] bg-[#ffe4d6] p-5 text-xs font-bold text-[#7f1d1d] shadow-[4px_4px_0_#1d2a1e]">
          <span>{formattedError}</span>
          <button
            type="button"
            onClick={handleSyncAll}
            className="rc-sans rounded-full border-2 border-[#1d2a1e] bg-white px-4 py-1.5 font-black text-[#1d2a1e] hover:bg-[#fff3c4]"
          >
            Retry Sync
          </button>
        </div>
      ) : filteredTransactions.length === 0 ? (
        /* State 2: Wallet Connected, No History Found */
        <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-12 text-center shadow-[6px_6px_0_#1d2a1e]">
          <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
            ⌜ LEDGER_STATE // EMPTY_RESULT ⌝
          </span>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#fffdf4] shadow-[3px_3px_0_#1d2a1e]">
            <Layers className="h-7 w-7 text-[#5a6a5a]" />
          </div>
          <DroppingHeading
            lines={[
              isLoading
                ? 'Syncing Wallet History from Soroban Ledger...'
                : 'No Transaction History Found for This Wallet',
            ]}
            className="mt-4 text-lg font-black text-[#1d2a1e]"
          />
          <p className="mx-auto mt-1.5 max-w-md font-mono text-xs font-bold text-[#4a5a4a]">
            Connected Wallet:{' '}
            <span className="text-[#166534]">{shortenAddress(address, 8, 8)}</span>
            {appliedSearch
              ? ` · No records match "${appliedSearch}"`
              : selectedCategory !== 'ALL'
              ? ` · Filter: ${selectedCategory}`
              : ' · 0 indexed events recorded yet'}
          </p>
          {!isLoading && (appliedSearch || selectedCategory !== 'ALL') && (
            <div className="rc-sans mt-5 flex justify-center gap-2 text-xs">
              {appliedSearch && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="rounded-full border-2 border-[#1d2a1e] bg-[#f3c969] px-4 py-2 font-black text-[#1d2a1e]"
                >
                  Clear Search
                </button>
              )}
              {selectedCategory !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory('ALL')}
                  className="rounded-full border-2 border-[#1d2a1e] bg-[#fffdf4] px-4 py-2 font-black text-[#1d2a1e]"
                >
                  Show All Categories
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        /* State 3: Wallet Connected with Transactions (Max 15 per page + Clickable Detail Modal) */
        <div className="rc-paper overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] shadow-[6px_6px_0_#1d2a1e]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#1d2a1e] bg-[#eef5e9] px-5 py-3 font-mono text-[11px] font-bold text-[#344433]">
            <span>
              SHOWING <strong className="text-[#1d2a1e]">{paginatedTransactions.length}</strong> OF{' '}
              <strong className="text-[#166534]">{filteredTransactions.length}</strong> TRANSACTIONS
              FOR <strong className="text-[#166534]">{shortenAddress(address, 6, 5)}</strong>
            </span>
            <span className="text-[#8a5a17]">CLICK ANY ROW TO INSPECT FULL TX DETAILS</span>
          </div>

          <div className="overflow-x-auto bg-[#fffdf4]">
            <table className="min-w-full divide-y divide-dashed divide-[#1d2a1e]/30 text-left text-xs">
              <thead className="rc-sans border-b-2 border-[#1d2a1e] bg-[#f7f1de] text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                <tr>
                  <th className="px-4 py-3.5">Timestamp (IST)</th>
                  <th className="px-4 py-3.5">Category</th>
                  <th className="px-4 py-3.5 text-right">Gross USDC</th>
                  <th className="px-4 py-3.5 text-right">Pool / Debt Split</th>
                  <th className="px-4 py-3.5 text-right">Net Wallet USDC</th>
                  <th className="px-4 py-3.5 text-right">Remaining Debt</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-right">Tx Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dashed divide-[#1d2a1e]/25">
                {paginatedTransactions.map((tx) => {
                  const meta = CATEGORY_META[tx.tx_category] || {
                    label: tx.tx_category || tx.event_type,
                    badgeClass: 'bg-[#f7f1de] text-[#1d2a1e] ring-[#1d2a1e]/30',
                    icon: Activity,
                  };
                  const Icon = meta.icon;
                  const netVal = Number(tx.user_net_usdc || 0);

                  return (
                    <tr
                      key={tx.event_id}
                      onClick={() => setSelectedTx(tx)}
                      className="cursor-pointer transition hover:bg-[#eef5e9]"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 font-mono text-[11px] font-semibold text-[#344433]">
                        {tx.timestamp_ist}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider ring-1 ${meta.badgeClass}`}
                        >
                          <Icon className="h-3 w-3" />
                          {meta.label}
                        </span>
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-mono font-black text-[#1d2a1e]">
                        {Number(tx.gross_amount_usdc || 0).toFixed(2)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-mono font-bold text-[#166534]">
                        {Number(tx.pool_allocated_usdc || 0).toFixed(2)}
                      </td>
                      <td
                        className={`tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-mono font-bold ${
                          netVal < 0 ? 'text-rose-700' : 'text-[#166534]'
                        }`}
                      >
                        {netVal.toFixed(2)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-mono font-bold text-[#8a5a17]">
                        {Number(tx.remaining_debt_usdc || 0).toFixed(2)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <span className="rounded-full border border-[#166534] bg-[#dff2d6] px-2.5 py-0.5 font-mono text-[10px] font-black text-[#166534]">
                          {tx.status || 'CONFIRMED'}
                        </span>
                      </td>
                      <td
                        className="whitespace-nowrap px-4 py-3.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {tx.tx_hash ? (
                          <a
                            href={getExplorerTxUrl(tx.tx_hash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono font-bold text-[#344433] underline hover:text-[#166534]"
                          >
                            {shortenAddress(tx.tx_hash, 5, 4)}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-[#8a9a8a]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls (Max 15 per page) */}
          {filteredTransactions.length > ITEMS_PER_PAGE && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-[#1d2a1e] bg-[#f7f1de] px-5 py-3.5 font-mono text-xs text-[#1d2a1e]">
              <span className="text-[#4a5a4a]">
                Page <strong className="text-[#1d2a1e]">{safePage}</strong> of{' '}
                <strong className="text-[#1d2a1e]">{totalPages}</strong> (15 per page)
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                  className="inline-flex items-center gap-1 rounded-lg border-2 border-[#1d2a1e] bg-white px-3 py-1.5 font-bold text-[#1d2a1e] transition hover:border-[#166534] hover:text-[#166534] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Previous</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                  className="inline-flex items-center gap-1 rounded-lg border-2 border-[#1d2a1e] bg-white px-3 py-1.5 font-bold text-[#1d2a1e] transition hover:border-[#166534] hover:text-[#166534] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Transaction Inspection Modal */}
      {selectedTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d2a1e]/75 p-4 backdrop-blur-sm"
          onClick={() => setSelectedTx(null)}
        >
          <div
            className="rc-paper relative w-full max-w-2xl overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e]"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
              ⌜ SOROBAN_EVENT_RECEIPT // LEDGER #{selectedTx.ledger} ⌝
            </span>

            <div className="mt-2 flex items-start justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
              <div>
                <div className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#8a5a17]">
                  ◈ CRYPTOGRAPHIC AUDIT RECORD
                </div>
                <h3 className="mt-0.5 text-lg font-black text-[#1d2a1e]">
                  {selectedTx.tx_category} · {selectedTx.event_type}
                </h3>
                <p className="font-mono text-xs font-bold text-[#4a5a4a]">
                  {selectedTx.timestamp_ist} IST
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] p-1.5 text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] hover:bg-[#ffe4d6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Financial Breakdown Blocks */}
            <div className="mt-4 grid grid-cols-2 gap-3 font-mono sm:grid-cols-4">
              <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-3">
                <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
                  Gross Amount
                </div>
                <div className="tabular-nums mt-1 text-base font-black text-[#1d2a1e]">
                  {Number(selectedTx.gross_amount_usdc || 0).toFixed(2)} USDC
                </div>
              </div>

              <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#eef5e9] p-3">
                <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
                  Pool / Debt Split
                </div>
                <div className="tabular-nums mt-1 text-base font-black text-[#166534]">
                  {Number(selectedTx.pool_allocated_usdc || 0).toFixed(2)} USDC
                </div>
              </div>

              <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#dff2d6] p-3">
                <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
                  Net Wallet USDC
                </div>
                <div
                  className={`tabular-nums mt-1 text-base font-black ${
                    Number(selectedTx.user_net_usdc || 0) < 0 ? 'text-rose-700' : 'text-[#166534]'
                  }`}
                >
                  {Number(selectedTx.user_net_usdc || 0).toFixed(2)} USDC
                </div>
              </div>

              <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fff3c4] p-3">
                <div className="rc-sans text-[10px] font-black uppercase text-[#8a5a17]">
                  Remaining Debt
                </div>
                <div className="tabular-nums mt-1 text-base font-black text-[#8a5a17]">
                  {Number(selectedTx.remaining_debt_usdc || 0).toFixed(2)} USDC
                </div>
              </div>
            </div>

            {/* Full Metadata Key-Value Grid */}
            <div className="rc-ledger mt-4 space-y-2 rounded-xl border-2 border-[#1d2a1e] p-4 font-mono text-xs shadow-[3px_3px_0_#1d2a1e]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[#1d2a1e]/30 pb-2">
                <span className="font-bold text-[#5a6a5a]">EVENT_ID</span>
                <span className="font-bold text-[#1d2a1e]">{selectedTx.event_id}</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[#1d2a1e]/30 pb-2">
                <span className="font-bold text-[#5a6a5a]">TX_HASH</span>
                {selectedTx.tx_hash ? (
                  <div className="flex items-center gap-2">
                    <span className="font-black text-[#166534]">
                      {shortenAddress(selectedTx.tx_hash, 12, 10)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyText('hash', selectedTx.tx_hash)}
                      className="rounded border border-[#1d2a1e] bg-white p-1 text-[#1d2a1e] hover:bg-[#eef5e9]"
                      title="Copy Full Transaction Hash"
                    >
                      {copiedField === 'hash' ? (
                        <Check className="h-3 w-3 text-[#166534]" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                ) : (
                  <span className="text-[#8a9a8a]">—</span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[#1d2a1e]/30 pb-2">
                <span className="font-bold text-[#5a6a5a]">WALLET_ADDRESS</span>
                <span className="font-black text-[#166534]">
                  {selectedTx.wallet_address || address}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-[#1d2a1e]/30 pb-2">
                <span className="font-bold text-[#5a6a5a]">COUNTERPARTY</span>
                <span className="font-bold text-[#1d2a1e]">
                  {selectedTx.counterparty || 'Protocol Vault'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                <div>
                  <span className="block text-[10px] font-bold text-[#5a6a5a]">LEDGER</span>
                  <span className="font-black text-[#1d2a1e]">#{selectedTx.ledger}</span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-[#5a6a5a]">FEE / YIELD</span>
                  <span className="font-black text-[#166534]">
                    {Number(selectedTx.fee_or_yield_usdc || 0).toFixed(4)} USDC
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-[#5a6a5a]">CREDIT TIER</span>
                  <span className="font-black text-[#8a5a17]">
                    Tier {selectedTx.credit_tier ?? 0}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-[#5a6a5a]">STATUS</span>
                  <span className="font-black text-[#166534]">
                    {selectedTx.status || 'CONFIRMED'}
                  </span>
                </div>
              </div>
            </div>

            <div className="rc-sans mt-5 flex flex-wrap items-center justify-between gap-3 text-xs">
              {selectedTx.tx_hash ? (
                <a
                  href={getExplorerTxUrl(selectedTx.tx_hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1d2a1e] bg-[#dff2d6] px-4 py-2 font-black text-[#166534] shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5"
                >
                  <span>View on Stellar Expert</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : (
                <span />
              )}

              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-5 py-2 font-black text-white shadow-[2px_2px_0_#1d2a1e] transition hover:-translate-y-0.5"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* One-Click Full Payoff Modal */}
      <BorrowModal
        isOpen={isRepayModalOpen}
        mode="repay"
        prefillFullRepay={true}
        profile={profile}
        activeLoan={activeLoan}
        poolStats={poolStats}
        config={config}
        usdcBalance={usdcBalance}
        onClose={() => setIsRepayModalOpen(false)}
        onSuccess={handleSyncAll}
      />
    </div>
  );
};