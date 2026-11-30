import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  ExternalLink,
  Landmark,
  Send,
  ShieldCheck,
  Split,
} from 'lucide-react';
import { getExplorerTxUrl } from '@/config/stellar';
import { ProtocolEventItem } from '@/hooks/useProtocolEvents';
import { shortenAddress } from '@/utils/stroops';

interface WaterfallFeedProps {
  events: ProtocolEventItem[];
  isLoading: boolean;
  title?: string;
  subtitle?: string;
}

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

export const WaterfallFeed: React.FC<WaterfallFeedProps> = ({
  events,
  isLoading,
  title = 'Live On-Chain Waterfall & Ledger Feed',
  subtitle = 'Indexed Soroban contract events synced with Google Sheets ledger',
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

  const titleWords = title.split(' ');

  const renderDescription = (ev: ProtocolEventItem) => {
    const gross = Number(ev.gross_amount_usdc || 0).toFixed(2);
    const pool = Math.abs(Number(ev.pool_allocated_usdc || 0)).toFixed(2);
    const net = Number(ev.user_net_usdc || 0).toFixed(2);
    const debt = Number(ev.remaining_debt_usdc || 0).toFixed(2);

    switch (ev.tx_category) {
      case 'WATERFALL_REPAY':
        return (
          <span className="text-xs text-[#344433]">
            <strong className="tabular-nums text-[#8a5a17]">{pool} USDC</strong> routed to LP vault ·{' '}
            <strong className="tabular-nums text-[#166534]">{net} USDC</strong> forwarded to
            wallet · Remaining debt:{' '}
            <strong className="tabular-nums text-[#1d2a1e]">{debt} USDC</strong>
          </span>
        );
      case 'DIRECT_REPAY':
        return (
          <span className="text-xs text-[#344433]">
            Paid <strong className="tabular-nums text-[#166534]">{gross} USDC</strong> directly to
            vault · Remaining debt:{' '}
            <strong className="tabular-nums text-[#1d2a1e]">{debt} USDC</strong>
          </span>
        );
      case 'REMITTANCE_IN':
        return (
          <span className="text-xs text-[#344433]">
            Verified cross-border wire of{' '}
            <strong className="tabular-nums text-[#166534]">{gross} USDC</strong> credited (Tier{' '}
            {ev.credit_tier})
          </span>
        );
      case 'REMITTANCE_OUT':
        return (
          <span className="text-xs text-[#344433]">
            Dispatched cross-border wire of{' '}
            <strong className="tabular-nums text-[#8a5a17]">{gross} USDC</strong> total debited
          </span>
        );
      case 'INSTANT_BORROW':
        return (
          <span className="text-xs text-[#344433]">
            Drew <strong className="tabular-nums text-[#8a5a17]">{gross} USDC</strong> principal ·
            Total obligation: <strong className="tabular-nums text-[#1d2a1e]">{debt} USDC</strong>
          </span>
        );
      case 'LP_SUPPLY':
        return (
          <span className="text-xs text-[#344433]">
            Supplied <strong className="tabular-nums text-[#166534]">{gross} USDC</strong> into
            liquidity vault
          </span>
        );
      case 'LP_WITHDRAW':
        return (
          <span className="text-xs text-[#344433]">
            Withdrew <strong className="tabular-nums text-[#8a5a17]">{gross} USDC</strong> from
            liquidity vault
          </span>
        );
      case 'KYC_VERIFIED':
        return (
          <span className="text-xs text-[#344433]">
            SEP-12 salted identity nullifier bound on-chain to wallet
          </span>
        );
      case 'LOAN_DEFAULT':
        return (
          <span className="text-xs text-rose-800">
            Overdue principal <strong className="tabular-nums">{gross} USDC</strong> slashed ·
            Backstop covered <strong className="tabular-nums">{pool} USDC</strong>
          </span>
        );
      case 'ACCOUNT_REHABILITATED':
        return (
          <span className="text-xs text-[#8a5a17]">
            Settled <strong className="tabular-nums">{gross} USDC</strong> rehabilitation cure · LP
            reimbursed <strong className="tabular-nums text-[#166534]">{pool} USDC</strong>
          </span>
        );
      default:
        return (
          <span className="text-xs text-[#4a5a4a]">
            Contract event {ev.event_type} at ledger #{ev.ledger}
          </span>
        );
    }
  };

  return (
    <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 text-[#1d2a1e] shadow-[6px_6px_0_#1d2a1e]">
      <style>{`
        .rc-paper{background:#f7f1de;background-image:radial-gradient(#1d2a1e12 1px,transparent 1px);background-size:22px 22px}
        .rc-sans{font-family: ui-sans-serif,system-ui,sans-serif}
        @keyframes rc-word{0%{transform:translateY(-42px) rotate(-6deg);opacity:0}25%{opacity:1}100%{transform:translateY(0) rotate(0deg);opacity:1}}
        .rc-word{display:inline-block;opacity:0;animation:rc-word 1.2s cubic-bezier(.2,.9,.3,1.2) forwards}
      `}</style>
      <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
        ⌜ LEDGER_STREAM // SOROBAN_INDEXER ⌝
      </span>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
        <div>
          <div className="rc-sans text-[10px] font-black uppercase tracking-widest text-[#166534]">
            ◈ ON-CHAIN EVENT TELEMETRY
          </div>
          <h2
            ref={headingRef}
            key={dropKey}
            className="mt-0.5 text-lg font-black text-[#1d2a1e]"
            aria-label={title}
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
          </h2>
          <p className="text-xs text-[#344433]">{subtitle}</p>
        </div>
        <span className="rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-3 py-1 font-mono text-[11px] font-black text-[#8a5a17] shadow-[2px_2px_0_#1d2a1e]">
          {events.length} RECORDS
        </span>
      </div>

      {events.length === 0 ? (
        <div className="py-10 text-center font-mono text-xs font-bold text-[#5a6a5a]">
          {isLoading
            ? 'SYNCING SOROBAN LEDGER & GOOGLE SHEETS EVENTS...'
            : 'NO TRANSACTIONS RECORDED YET.'}
        </div>
      ) : (
        <div className="mt-4 space-y-2.5">
          {events.map((ev) => {
            const meta = CATEGORY_META[ev.tx_category] || {
              label: ev.event_type,
              badgeClass: 'bg-[#f7f1de] text-[#1d2a1e] ring-[#1d2a1e]/30',
              icon: Activity,
            };
            const Icon = meta.icon;

            return (
              <div
                key={ev.event_id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-[#1d2a1e]/30 bg-white px-4 py-3 text-[#1d2a1e] transition hover:border-[#166534] sm:flex-row sm:items-center"
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1d2a1e]/30 bg-[#eef5e9]">
                    <Icon className="h-4 w-4 text-[#166534]" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wider ring-1 ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {ev.wallet_address && (
                        <span className="rounded bg-[#eef5e9] px-1.5 py-0.5 text-[11px] font-bold text-[#166534]">
                          {shortenAddress(ev.wallet_address, 5, 4)}
                        </span>
                      )}
                      {ev.timestamp_ist && (
                        <span className="text-[10px] text-[#5a6a5a]">{ev.timestamp_ist} IST</span>
                      )}
                    </div>
                    <div className="mt-1">{renderDescription(ev)}</div>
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
    </div>
  );
};