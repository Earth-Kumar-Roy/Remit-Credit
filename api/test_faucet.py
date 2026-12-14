import os
import time
import urllib.request
import urllib.error
import json
from decimal import Decimal
from typing import Any, Dict

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from stellar_sdk import (
    Asset,
    Keypair,
    Network,
    Server,
    SorobanServer,
    TransactionBuilder,
    scval,
)
from stellar_sdk.exceptions import NotFoundError
from stellar_sdk.soroban_rpc import GetTransactionStatus, SendTransactionStatus

router = APIRouter(prefix="/test-faucet", tags=["Testnet Faucet"])

TESTNET_PASSPHRASE = os.getenv(
    "STELLAR_NETWORK_PASSPHRASE", "Test SDF Network ; September 2015"
)
HORIZON_URL = os.getenv("STELLAR_HORIZON_URL", "https://horizon-testnet.stellar.org")
SOROBAN_RPC_URL = os.getenv(
    "STELLAR_SOROBAN_RPC_URL", "https://soroban-testnet.stellar.org"
)

USDC_CODE = "USDC"
USDC_ISSUER = os.getenv(
    "USDC_ISSUER", "GBDDZTMZ34KYWVULUZOOR4FSDBHWUEPV3TIPO5FQ4HRRBE75UWB3AVUQ"
)
USDC_SAC_ID = os.getenv(
    "USDC_SAC_ID", "CDUIQMEIO3VBVUPJUCI47XRJGNW5D2LX5PJJML23DUALE3B4AC5UZTRK"
)

TARGET_USDC_AMOUNT = Decimal("2000.0000000")
TARGET_USDC_STROOPS = 20_000_000_000  # 2,000.00 USDC (7 decimals)


class FundWalletRequest(BaseModel):
    public_key: str = Field(..., min_length=56, max_length=56)
    top_up_only: bool = Field(
        default=False,
        description="If True, mints only enough to reach 2,000 USDC; if False, mints full 2,000 USDC when balance < 2,000.",
    )


def _inspect_account(public_key: str) -> Dict[str, Any]:
    horizon = Server(horizon_url=HORIZON_URL)
    try:
        account = horizon.accounts().account_id(public_key).call()
    except NotFoundError:
        return {
            "public_key": public_key,
            "exists": False,
            "xlm_balance": "0",
            "has_usdc_trustline": False,
            "usdc_balance": "0",
            "usdc_stroops": 0,
            "needs_funding": True,
        }

    xlm_balance = Decimal("0")
    usdc_balance = Decimal("0")
    has_trustline = False

    for bal in account.get("balances", []):
        if bal.get("asset_type") == "native":
            xlm_balance = Decimal(bal.get("balance", "0"))
        elif (
            bal.get("asset_code") == USDC_CODE
            and bal.get("asset_issuer") == USDC_ISSUER
        ):
            has_trustline = True
            usdc_balance = Decimal(bal.get("balance", "0"))

    usdc_stroops = int(usdc_balance * Decimal("10000000"))
    return {
        "public_key": public_key,
        "exists": True,
        "xlm_balance": str(xlm_balance),
        "has_usdc_trustline": has_trustline,
        "usdc_balance": str(usdc_balance),
        "usdc_stroops": usdc_stroops,
        "needs_funding": usdc_balance < TARGET_USDC_AMOUNT,
    }


def _fund_friendbot_if_missing(public_key: str) -> bool:
    status = _inspect_account(public_key)
    if status["exists"]:
        return False
    url = f"https://friendbot.stellar.org/?addr={public_key}"
    try:
        with urllib.request.urlopen(url, timeout=15) as resp:
            if resp.status != 200:
                raise HTTPException(
                    status_code=502,
                    detail=f"Friendbot returned HTTP {resp.status}",
                )
    except urllib.error.URLError as exc:
        raise HTTPException(
            status_code=502, detail=f"Friendbot unreachable: {exc}"
        ) from exc
    return True


def _mint_testnet_usdc(recipient_pub: str, amount_stroops: int) -> str:
    admin_secret = os.getenv("USDC_ADMIN_SECRET", "").strip()
    if not admin_secret:
        raise HTTPException(
            status_code=503,
            detail="USDC_ADMIN_SECRET is not configured on the server. Set your Testnet SAC admin key in Vercel env vars or mint via CLI.",
        )

    admin_kp = Keypair.from_secret(admin_secret)
    soroban = SorobanServer(SOROBAN_RPC_URL)
    source_account = soroban.load_account(admin_kp.public_key)

    tx = (
        TransactionBuilder(
            source_account=source_account,
            network_passphrase=TESTNET_PASSPHRASE,
            base_fee=100_000,
        )
        .append_invoke_contract_function_op(
            contract_id=USDC_SAC_ID,
            function_name="mint",
            parameters=[
                scval.to_address(recipient_pub),
                scval.to_int128(amount_stroops),
            ],
        )
        .set_timeout(60)
        .build()
    )

    prepared_tx = soroban.prepare_transaction(tx)
    prepared_tx.sign(admin_kp)
    send_resp = soroban.send_transaction(prepared_tx)

    if send_resp.status == SendTransactionStatus.ERROR:
        raise HTTPException(
            status_code=500,
            detail=f"Soroban mint broadcast failed: {send_resp.error_result_xdr}",
        )

    tx_hash = send_resp.hash
    for _ in range(20):
        tx_res = soroban.get_transaction(tx_hash)
        if tx_res.status == GetTransactionStatus.SUCCESS:
            return tx_hash
        if tx_res.status == GetTransactionStatus.FAILED:
            raise HTTPException(
                status_code=500,
                detail=f"Soroban mint execution failed for tx {tx_hash}",
            )
        time.sleep(1.5)

    raise HTTPException(
        status_code=504,
        detail=f"Timed out waiting for mint confirmation ({tx_hash})",
    )


@router.get("/status/{public_key}")
def get_wallet_faucet_status(public_key: str):
    if not public_key.startswith("G") or len(public_key) != 56:
        raise HTTPException(status_code=400, detail="Invalid Stellar G... public key")
    return _inspect_account(public_key)


@router.post("/fund")
def fund_connected_wallet(payload: FundWalletRequest):
    pub = payload.public_key.strip()
    if not pub.startswith("G") or len(pub) != 56:
        raise HTTPException(status_code=400, detail="Invalid Stellar G... public key")

    # 1. Ensure Testnet XLM exists so trustline/tx fees succeed
    friendbot_used = _fund_friendbot_if_missing(pub)

    # 2. Inspect current balances & trustline state first
    state = _inspect_account(pub)
    if not state["has_usdc_trustline"]:
        return {
            "status": "trustline_required",
            "friendbot_used": friendbot_used,
            "message": "Classic USDC trustline missing. Sign changeTrust in Freighter first.",
            **state,
        }

    # 3. Skip minting if balance is already >= 2,000 USDC
    if not state["needs_funding"]:
        return {
            "status": "already_funded",
            "friendbot_used": friendbot_used,
            "minted_usdc": "0",
            "tx_hash": None,
            "message": f"Wallet already holds {state['usdc_balance']} USDC (>= 2,000 USDC). No funding needed.",
            **state,
        }

    # 4. Mint 2,000 USDC (or top-up difference)
    mint_stroops = (
        max(0, TARGET_USDC_STROOPS - state["usdc_stroops"])
        if payload.top_up_only
        else TARGET_USDC_STROOPS
    )
    tx_hash = _mint_testnet_usdc(pub, mint_stroops)
    updated = _inspect_account(pub)

    return {
        "status": "funded",
        "friendbot_used": friendbot_used,
        "minted_usdc": str(Decimal(mint_stroops) / Decimal("10000000")),
        "tx_hash": tx_hash,
        "message": f"Successfully funded {updated['usdc_balance']} USDC on Stellar Testnet.",
        **updated,
    }