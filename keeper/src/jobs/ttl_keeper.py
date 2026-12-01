import logging
from typing import Any, Dict, List, Optional, Set

from stellar_sdk import StrKey

from src.db import (
    fetch_recent_events,
    list_tracked_borrowers,
    mark_borrower_ttl_extended,
    upsert_tracked_borrower,
)
from src.jobs.event_indexer import poll_contract_events
from src.stellar_client import StellarKeeperClient

logger = logging.getLogger("remit_keeper.ttl_keeper")


def _collect_active_borrower_candidates(limit: int = 100) -> Set[str]:
    """
    Combines in-memory tracked borrowers with wallets seeded from recent
    INSTANT_BORROW and KYC_VERIFIED events in Google Sheets so cold-started
    serverless instances always discover every active borrower.
    """
    candidates: Set[str] = set(list_tracked_borrowers(limit=limit))

    for category in ("INSTANT_BORROW", "KYC_VERIFIED"):
        try:
            rows = fetch_recent_events(category=category, limit=limit)
            for row in rows:
                wallet = str(row.get("wallet_address", "")).strip().upper()
                if StrKey.is_valid_ed25519_public_key(wallet):
                    upsert_tracked_borrower(wallet)
                    candidates.add(wallet)
        except Exception as exc:
            logger.debug("Could not seed %s candidates from Sheets: %s", category, exc)

    return candidates


def enforce_overdue_defaults(target_wallet: Optional[str] = None) -> Dict[str, Any]:
    """
    Checks tracked borrowers (or a single `target_wallet`) for overdue loans and
    invokes `slash_default` on-chain so overdue strikes accrue and 6/6 defaults
    suspend the borrower & SEP-12 identity nullifier.
    """
    if target_wallet:
        clean = target_wallet.strip().upper()
        if not StrKey.is_valid_ed25519_public_key(clean):
            return {"checked": 0, "slashed": 0, "tx_hashes": []}
        upsert_tracked_borrower(clean)
        borrowers: Set[str] = {clean}
    else:
        borrowers = _collect_active_borrower_candidates(limit=100)

    if not borrowers:
        return {"checked": 0, "slashed": 0, "tx_hashes": []}

    client = StellarKeeperClient()
    slashed_hashes: List[str] = []

    for addr in borrowers:
        try:
            slash_res = client.slash_default(addr)
            tx_hash = slash_res["tx_hash"]
            slashed_hashes.append(tx_hash)
            logger.warning(
                "Enforced overdue strike / slash_default for borrower=%s (tx=%s)",
                addr,
                tx_hash,
            )
        except Exception as exc:
            err = str(exc)
            # #12 = NoActiveLoan, #16 = LoanNotOverdue — normal for healthy/idle accounts
            if "Error(Contract, #12)" not in err and "Error(Contract, #16)" not in err:
                logger.debug("Default check skipped for %s: %s", addr, err)

    if slashed_hashes:
        try:
            poll_contract_events()
        except Exception as exc:
            logger.warning("Event poll after slash_default failed: %s", exc)

    return {
        "checked": len(borrowers),
        "slashed": len(slashed_hashes),
        "tx_hashes": slashed_hashes,
    }


def refresh_borrower_ttls() -> int:
    """
    Extends on-chain Persistent storage TTLs for tracked borrowers and runs
    overdue default & 6-strike ban enforcement across all active loans.
    """
    borrowers = _collect_active_borrower_candidates(limit=100)
    if not borrowers:
        return 0

    client = StellarKeeperClient()
    refreshed = 0

    for addr in borrowers:
        try:
            res = client.extend_account_ttl(addr)
            mark_borrower_ttl_extended(addr)
            refreshed += 1
            logger.info("Extended on-chain TTL for borrower=%s (tx=%s)", addr, res["tx_hash"])
        except Exception as exc:
            logger.warning("Failed to extend TTL for borrower=%s: %s", addr, exc)

    enforce_overdue_defaults()
    return refreshed