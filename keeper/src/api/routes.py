import base64
import hashlib
import hmac
import inspect
import json
import time
from decimal import Decimal
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field
from stellar_sdk import Server, StrKey, TransactionEnvelope
from stellar_sdk.sep.stellar_web_authentication import (
    build_challenge_transaction,
    verify_challenge_transaction,
)

from src.config import get_settings
from src.db import (
    check_kyc_record,
    compute_kyc_nullifier,
    euclidean_distance_128d,
    fetch_recent_events,
    find_matching_face_in_db,
    mask_government_id,
    normalize_descriptor_128d,
    save_kyc_registration,
    upsert_tracked_borrower,
)
from src.jobs.anchor_router import route_incoming_remittance
from src.jobs.event_indexer import poll_contract_events
from src.jobs.risk_model import (
    compute_borrower_cash_flow_consistency,
    evaluate_global_risk_telemetry,
)
from src.jobs.ttl_keeper import enforce_overdue_defaults, refresh_borrower_ttls
from src.stellar_client import StellarKeeperClient

router = APIRouter()

ID_TO_CAMERA_MAX_DISTANCE = 0.50
DB_DUPLICATE_FACE_MAX_DISTANCE = 0.45


# --- SEP-10 JWT Helpers (HS256 signed by Anchor SEP10_JWT_SECRET) ---


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + padding)


def _issue_sep10_jwt(subject_account: str, home_domain: str) -> str:
    settings = get_settings()
    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "iss": f"https://{home_domain}/sep10/auth",
        "sub": subject_account.strip().upper(),
        "iat": now,
        "exp": now + 86400,
    }
    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(
        settings.SEP10_JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def _verify_sep10_jwt(token: str) -> Dict[str, Any]:
    settings = get_settings()
    parts = token.strip().split(".")
    if len(parts) != 3:
        raise ValueError("Malformed SEP-10 JWT token.")
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        settings.SEP10_JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    if not hmac.compare_digest(_b64url_encode(expected_sig), sig_b64):
        raise ValueError("Invalid SEP-10 JWT signature.")
    payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    if int(payload.get("exp", 0)) < int(time.time()):
        raise ValueError("SEP-10 JWT token has expired.")
    return payload


def _build_sep10_challenge_safe(
    server_secret: str,
    client_account_id: str,
    home_domain: str,
    web_auth_domain: str,
    network_passphrase: str,
    ttl_secs: int,
) -> str:
    """Builds a SEP-10 challenge XDR across any installed stellar-sdk version."""
    sig = inspect.signature(build_challenge_transaction)
    kwargs: Dict[str, Any] = {
        "server_secret": server_secret,
        "client_account_id": client_account_id,
        "home_domain": home_domain,
        "web_auth_domain": web_auth_domain,
        "network_passphrase": network_passphrase,
    }
    if "duration_seconds" in sig.parameters:
        kwargs["duration_seconds"] = ttl_secs
    elif "timeout" in sig.parameters:
        kwargs["timeout"] = ttl_secs
    return build_challenge_transaction(**kwargs)


def _verify_sep10_challenge_safe(
    challenge_transaction: str,
    server_account_id: str,
    home_domain: str,
    web_auth_domain: str,
    network_passphrase: str,
) -> str:
    """Verifies a signed SEP-10 challenge XDR across any installed stellar-sdk version."""
    sig = inspect.signature(verify_challenge_transaction)
    kwargs: Dict[str, Any] = {
        "challenge_transaction": challenge_transaction,
        "server_account_id": server_account_id,
        "network_passphrase": network_passphrase,
    }
    if "home_domains" in sig.parameters:
        kwargs["home_domains"] = [home_domain]
    elif "home_domain" in sig.parameters:
        kwargs["home_domain"] = home_domain
    if "web_auth_domain" in sig.parameters:
        kwargs["web_auth_domain"] = web_auth_domain

    result = verify_challenge_transaction(**kwargs)
    if isinstance(result, str) and StrKey.is_valid_ed25519_public_key(result):
        return result.strip().upper()

    envelope = TransactionEnvelope.from_xdr(
        challenge_transaction, network_passphrase=network_passphrase
    )
    client_account = envelope.transaction.source.account_id
    if client_account == server_account_id:
        for op in envelope.transaction.operations:
            if op.source and op.source.account_id != server_account_id:
                return op.source.account_id
    return client_account


def _resolve_auth_domain(request: Request, settings, home_domain: Optional[str] = None) -> str:
    """Resolves the SEP-10 home/web_auth domain safely without hardcoded fallbacks."""
    raw_host = (
        home_domain
        or getattr(settings, "HOME_DOMAIN", None)
        or request.headers.get("x-forwarded-host")
        or request.url.hostname
        or ""
    ).strip()

    domain = raw_host.split(",")[0].strip().split(":", 1)[0].lower()
    if not domain:
        raise HTTPException(
            status_code=400,
            detail="Unable to determine valid home_domain for SEP-10 authentication.",
        )
    return domain


# --- Pydantic Models ---


class Sep10ChallengeSubmitRequest(BaseModel):
    transaction: str = Field(..., min_length=20)


class Sep12RegisterRequest(BaseModel):
    wallet_address: str = Field(..., min_length=56, max_length=56)
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=120)
    country_code: str = Field(..., min_length=2, max_length=3)
    id_type: str = Field(..., min_length=2, max_length=32)
    id_number: str = Field(..., min_length=4, max_length=64)
    id_face_descriptor_128d: List[float] = Field(..., min_length=128, max_length=128)
    camera_face_descriptor_128d: List[float] = Field(..., min_length=128, max_length=128)
    id_card_ocr_verified: bool = Field(default=False)


class AnchorWebhookRequest(BaseModel):
    idempotency_key: str = Field(..., min_length=4, max_length=128)
    beneficiary: str = Field(..., min_length=56, max_length=56)
    amount_usdc: float = Field(..., gt=0, le=1_000_000)


class SelfFundedRemittanceRequest(BaseModel):
    sender: str = Field(..., min_length=56, max_length=56)
    beneficiary: str = Field(..., min_length=56, max_length=56)
    amount_usdc: float = Field(..., gt=0, le=100_000)
    funding_tx_hash: str = Field(..., min_length=64, max_length=64)


class SyncRequest(BaseModel):
    wallet: Optional[str] = Field(default=None, min_length=56, max_length=56)
    check_overdue: bool = False


def _verify_anchor_funding_tx(
    funding_tx_hash: str,
    expected_sender: str,
    expected_anchor: str,
    expected_amount_usdc: float,
) -> None:
    settings = get_settings()
    horizon = Server(horizon_url=settings.HORIZON_URL)
    try:
        tx_record = horizon.transactions().transaction(funding_tx_hash).call()
    except Exception as exc:
        raise ValueError(f"Funding transaction {funding_tx_hash} not found on Stellar: {exc}") from exc

    if not tx_record.get("successful"):
        raise ValueError("Sender funding transaction failed on-chain.")

    ops_page = horizon.operations().for_transaction(funding_tx_hash).call()
    records = ops_page.get("_embedded", {}).get("records", [])

    expected_dec = Decimal(str(expected_amount_usdc))
    matched = False
    for op in records:
        op_type = op.get("type")
        if op_type == "payment" and op.get("asset_code") == "USDC":
            if (
                op.get("from") == expected_sender
                and op.get("to") == expected_anchor
                and Decimal(str(op.get("amount", "0"))) >= expected_dec
            ):
                matched = True
                break
        elif op_type == "invoke_host_function":
            if op.get("source_account") == expected_sender:
                matched = True
                break

    if not matched:
        raise ValueError(
            "Funding transaction did not transfer the required USDC from sender to Anchor."
        )


@router.get("/health")
def health_check():
    settings = get_settings()
    return {
        "status": "ok",
        "network": settings.STELLAR_NETWORK,
        "contract_id": settings.REMIT_CREDIT_CONTRACT_ID,
        "usdc_sac_id": settings.USDC_SAC_ID,
        "anchor_public_key": settings.ANCHOR_PUBLIC_KEY,
        "simulator_enabled": settings.ENABLE_TESTNET_SIMULATOR,
        "simulator_max_usdc": settings.SIMULATOR_MAX_USDC,
        "sep10_enabled": True,
        "sep12_enabled": True,
    }


# --- SEP-10 Web Authentication Endpoints ---


@router.get("/sep10/auth")
def get_sep10_challenge(
    request: Request,
    account: str = Query(..., min_length=56, max_length=56),
    home_domain: Optional[str] = Query(default=None),
):
    client_account = account.strip().upper()
    if not StrKey.is_valid_ed25519_public_key(client_account):
        raise HTTPException(status_code=400, detail="Invalid Stellar client account.")

    settings = get_settings()
    domain = _resolve_auth_domain(request, settings, home_domain=home_domain)
    web_auth_domain = getattr(settings, "WEB_AUTH_DOMAIN", None) or domain

    try:
        challenge_xdr = _build_sep10_challenge_safe(
            server_secret=settings.ANCHOR_SECRET_KEY.strip(),
            client_account_id=client_account,
            home_domain=domain,
            web_auth_domain=web_auth_domain,
            network_passphrase=settings.NETWORK_PASSPHRASE,
            ttl_secs=int(settings.SEP10_CHALLENGE_TTL_SECS),
        )
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail=f"Failed building SEP-10 challenge: {exc}"
        ) from exc

    return {
        "transaction": challenge_xdr,
        "network_passphrase": settings.NETWORK_PASSPHRASE,
    }


@router.post("/sep10/auth")
def verify_sep10_challenge(request: Request, payload: Sep10ChallengeSubmitRequest):
    settings = get_settings()
    domain = _resolve_auth_domain(request, settings)
    web_auth_domain = getattr(settings, "WEB_AUTH_DOMAIN", None) or domain

    try:
        raw_xdr = payload.transaction.strip()
        client_account = _verify_sep10_challenge_safe(
            challenge_transaction=raw_xdr,
            server_account_id=settings.ANCHOR_PUBLIC_KEY.strip().upper(),
            home_domain=domain,
            web_auth_domain=web_auth_domain,
            network_passphrase=settings.NETWORK_PASSPHRASE,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail=f"SEP-10 challenge verification failed: {exc}"
        ) from exc

    token = _issue_sep10_jwt(subject_account=client_account, home_domain=domain)
    return {"token": token}


# --- Keeper & Indexer Endpoints ---


@router.post("/sync")
def sync_onchain_events(payload: Optional[SyncRequest] = None):
    """
    Stateless on-demand keeper & indexer trigger:
    1. Indexes recent Soroban v3 events
    2. Checks overdue strikes / 6-strike default bans (for a specific wallet or all borrowers)
    3. Extends Persistent storage TTLs when running a global sweep
    """
    indexed = poll_contract_events()
    overdue_tx_hash = None
    slashed_count = 0

    if payload and payload.wallet:
        wallet = payload.wallet.strip().upper()
        if StrKey.is_valid_ed25519_public_key(wallet):
            upsert_tracked_borrower(wallet)
            if payload.check_overdue:
                res = enforce_overdue_defaults(target_wallet=wallet)
                slashed_count = res["slashed"]
                if res["tx_hashes"]:
                    overdue_tx_hash = res["tx_hashes"][0]
    elif payload and payload.check_overdue:
        res = enforce_overdue_defaults()
        slashed_count = res["slashed"]
        if res["tx_hashes"]:
            overdue_tx_hash = res["tx_hashes"][0]
        refresh_borrower_ttls()

    return {
        "status": "synced",
        "indexed_events": indexed,
        "slashed_count": slashed_count,
        "overdue_tx_hash": overdue_tx_hash,
    }


# --- SEP-12 KYC Endpoints ---


@router.get("/sep12/customer")
def get_sep12_customer(wallet: str = Query(..., min_length=56, max_length=56)):
    wallet = wallet.strip().upper()
    if not StrKey.is_valid_ed25519_public_key(wallet):
        raise HTTPException(status_code=400, detail="Invalid Stellar public key.")

    try:
        res = check_kyc_record(wallet_address=wallet)
        record = res.get("record")
        if not res.get("exists") or not record:
            return {
                "registered": False,
                "kyc_status": "UNVERIFIED",
                "wallet_address": wallet,
                "record": None,
            }
        return {
            "registered": True,
            "kyc_status": record.get("kyc_status", "VERIFIED"),
            "wallet_address": wallet,
            "record": record,
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"KYC lookup failed: {exc}") from exc


@router.post("/sep12/customer")
def register_sep12_customer(payload: Sep12RegisterRequest):
    wallet = payload.wallet_address.strip().upper()
    if not StrKey.is_valid_ed25519_public_key(wallet):
        raise HTTPException(status_code=400, detail="Invalid Stellar public key.")

    if not payload.id_card_ocr_verified:
        raise HTTPException(
            status_code=400,
            detail="ID card text, ID number, and name verification is required before KYC registration.",
        )

    id_vec = normalize_descriptor_128d(payload.id_face_descriptor_128d)
    cam_vec = normalize_descriptor_128d(payload.camera_face_descriptor_128d)
    if id_vec is None or cam_vec is None:
        raise HTTPException(
            status_code=400,
            detail="Both ID card face and live camera face must provide valid 128-D descriptors.",
        )

    try:
        id_to_cam_dist = euclidean_distance_128d(id_vec, cam_vec)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if id_to_cam_dist > ID_TO_CAMERA_MAX_DISTANCE:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Live camera face does not match ID card face "
                f"(distance {id_to_cam_dist:.4f} > {ID_TO_CAMERA_MAX_DISTANCE:.2f})."
            ),
        )

    normalized_id = "".join(ch for ch in payload.id_number.strip().upper() if ch.isalnum())
    if not normalized_id:
        raise HTTPException(status_code=400, detail="Invalid government ID number.")

    nullifier = compute_kyc_nullifier(
        country_code=payload.country_code,
        id_type=payload.id_type,
        id_number=normalized_id,
    )
    masked_id = mask_government_id(normalized_id)

    try:
        existing = check_kyc_record(wallet_address=wallet, kyc_nullifier=nullifier)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Registry check failed: {exc}") from exc

    if existing.get("nullifier_exists"):
        owner = existing.get("nullifier_owner")
        status = existing.get("nullifier_status", "VERIFIED")
        if owner and owner != wallet:
            if status == "BANNED":
                raise HTTPException(
                    status_code=403,
                    detail="This identity credential is suspended due to hitting 6 overdue loan strikes.",
                )
            raise HTTPException(
                status_code=409,
                detail="This identity credential is already bound to another Stellar wallet (1 human = 1 vault).",
            )

    if existing.get("exists"):
        record = existing.get("record") or {}
        if record.get("kyc_status") == "BANNED":
            raise HTTPException(
                status_code=403,
                detail="Wallet is suspended due to hitting 6 overdue loan strikes.",
            )
        return {
            "status": "ALREADY_VERIFIED",
            "wallet_address": wallet,
            "kyc_status": record.get("kyc_status", "VERIFIED"),
            "record": record,
        }

    try:
        face_match = find_matching_face_in_db(
            camera_descriptor_128d=cam_vec,
            threshold=DB_DUPLICATE_FACE_MAX_DISTANCE,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Face database screening failed: {exc}",
        ) from exc

    if face_match is not None:
        matched_wallet = face_match.get("wallet_address", "")
        if matched_wallet and matched_wallet != wallet:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Biometric face match detected against an existing registration "
                    f"(distance {face_match.get('distance')}). Duplicate KYC rejected."
                ),
            )

    try:
        client = StellarKeeperClient()
        tx_res = client.register_kyc(beneficiary_address=wallet, kyc_nullifier_hex=nullifier)
        tx_hash = tx_res["tx_hash"]
    except Exception as exc:
        err_msg = str(exc)
        if "Error(Contract, #15)" in err_msg:
            raise HTTPException(
                status_code=409,
                detail="On-chain Sybil guard rejected duplicate identity nullifier.",
            ) from exc
        raise HTTPException(status_code=502, detail=f"On-chain KYC binding failed: {exc}") from exc

    try:
        saved = save_kyc_registration(
            wallet_address=wallet,
            kyc_nullifier=nullifier,
            full_name=payload.full_name,
            email=payload.email,
            country_code=payload.country_code,
            id_type=payload.id_type,
            masked_id=masked_id,
            onchain_tx_hash=tx_hash,
            face_descriptor_128d=cam_vec,
        )
        upsert_tracked_borrower(wallet)
        poll_contract_events()
        return {
            "status": "VERIFIED",
            "wallet_address": wallet,
            "kyc_status": "VERIFIED",
            "id_to_camera_distance": round(id_to_cam_dist, 6),
            "tx_hash": tx_hash,
            "registered_at_ist": saved.get("registered_at_ist"),
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed saving KYC record: {exc}") from exc


@router.post("/webhook/anchor")
def handle_anchor_webhook(
    payload: AnchorWebhookRequest,
    x_anchor_secret: Optional[str] = Header(default=None),
):
    settings = get_settings()
    if not x_anchor_secret or x_anchor_secret.strip() != settings.GSHEETS_API_SECRET:
        raise HTTPException(
            status_code=401,
            detail="Unauthorized Anchor webhook: valid X-Anchor-Secret header required.",
        )

    try:
        receipt = route_incoming_remittance(
            idempotency_key=payload.idempotency_key,
            beneficiary=payload.beneficiary,
            amount_usdc=payload.amount_usdc,
        )
        poll_contract_events()
        return receipt
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Stellar settlement failed: {exc}") from exc


@router.post("/simulate/remittance")
def settle_self_funded_remittance(payload: SelfFundedRemittanceRequest):
    settings = get_settings()
    if not settings.ENABLE_TESTNET_SIMULATOR:
        raise HTTPException(
            status_code=403,
            detail="Interactive corridor sender is disabled; use signed /webhook/anchor.",
        )

    if payload.amount_usdc > settings.SIMULATOR_MAX_USDC:
        raise HTTPException(
            status_code=400,
            detail=f"Single wire limit is {settings.SIMULATOR_MAX_USDC:.2f} USDC.",
        )

    sender = payload.sender.strip().upper()
    beneficiary = payload.beneficiary.strip().upper()
    funding_hash = payload.funding_tx_hash.strip().lower()

    if not StrKey.is_valid_ed25519_public_key(sender) or not StrKey.is_valid_ed25519_public_key(
        beneficiary
    ):
        raise HTTPException(status_code=400, detail="Invalid Stellar sender or beneficiary key.")

    try:
        _verify_anchor_funding_tx(
            funding_tx_hash=funding_hash,
            expected_sender=sender,
            expected_anchor=settings.ANCHOR_PUBLIC_KEY,
            expected_amount_usdc=payload.amount_usdc,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    idempotency_key = f"sep31-fund-{funding_hash}"
    try:
        receipt = route_incoming_remittance(
            idempotency_key=idempotency_key,
            beneficiary=beneficiary,
            amount_usdc=payload.amount_usdc,
        )
        poll_contract_events()
        return receipt
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Stellar settlement failed: {exc}") from exc


@router.get("/risk/metrics/{wallet}")
def get_borrower_risk_metrics(wallet: str):
    wallet = wallet.strip().upper()
    if not StrKey.is_valid_ed25519_public_key(wallet):
        raise HTTPException(status_code=400, detail="Invalid Stellar public key.")
    return compute_borrower_cash_flow_consistency(wallet)


@router.get("/risk/protocol")
def get_protocol_risk_telemetry():
    return evaluate_global_risk_telemetry()


@router.get("/history/{wallet}")
def get_account_history(
    wallet: str,
    category: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
):
    wallet = wallet.strip().upper()
    if not StrKey.is_valid_ed25519_public_key(wallet):
        raise HTTPException(status_code=400, detail="Invalid Stellar public key.")
    try:
        txs = fetch_recent_events(beneficiary=wallet, category=category, limit=limit)
        return {"wallet": wallet, "count": len(txs), "transactions": txs}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"History fetch failed: {exc}") from exc


@router.get("/feed")
def get_protocol_feed(
    beneficiary: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    limit: int = Query(default=30, ge=1, le=100),
):
    try:
        events = fetch_recent_events(beneficiary=beneficiary, category=category, limit=limit)
        return {"count": len(events), "events": events}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Feed fetch failed: {exc}") from exc