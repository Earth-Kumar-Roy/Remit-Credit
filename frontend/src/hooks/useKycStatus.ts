import { useCallback, useEffect, useRef, useState } from 'react';
import { STELLAR_CONFIG } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import { validateUnmaskedIdNumber } from '@/utils/kycOcrFace';

export type KycStanding = 'UNVERIFIED' | 'VERIFIED' | 'BANNED';

export interface KycCustomerRecord {
  wallet_address: string;
  kyc_nullifier: string;
  full_name: string;
  email: string;
  country_code: string;
  id_type: string;
  masked_id: string;
  kyc_status: KycStanding;
  credit_tier: number;
  default_count: number;
  onchain_tx_hash: string;
  registered_at_ist: string;
  updated_at_ist: string;
  face_descriptor_128d?: number[] | null;
}

export interface KycRegistrationInput {
  full_name: string;
  email: string;
  country_code: string;
  id_type: string;
  id_number: string;
  id_face_descriptor_128d?: number[];
  camera_face_descriptor_128d?: number[];
  id_card_ocr_verified?: boolean;
}

interface CachedKycEntry {
  status: KycStanding;
  record: KycCustomerRecord | null;
  fetchedAt: number;
}

// Ephemeral in-memory session cache (no localStorage)
const memoryKycCache = new Map<string, CachedKycEntry>();
const inflightKycRequests = new Map<string, Promise<CachedKycEntry>>();

async function safeReadJson(res: Response): Promise<Record<string, any>> {
  const text = await res.text();
  try {
    return text ? (JSON.parse(text) as Record<string, any>) : {};
  } catch {
    throw new Error(
      `Server error (${res.status}): ${text.slice(0, 120) || 'Invalid JSON response'}`
    );
  }
}

async function fetchKycFromKeeper(wallet: string): Promise<CachedKycEntry> {
  const existing = inflightKycRequests.get(wallet);
  if (existing) return existing;

  const request = (async () => {
    const url = new URL(`${STELLAR_CONFIG.keeperApiUrl}/sep12/customer`);
    url.searchParams.set('wallet', wallet);

    const res = await fetch(url.toString());
    const json = await safeReadJson(res);
    if (!res.ok) {
      throw new Error(json.detail || `KYC check failed (${res.status})`);
    }

    const entry: CachedKycEntry = {
      status: (json.kyc_status || 'UNVERIFIED') as KycStanding,
      record: (json.record || null) as KycCustomerRecord | null,
      fetchedAt: Date.now(),
    };
    memoryKycCache.set(wallet, entry);
    return entry;
  })().finally(() => {
    inflightKycRequests.delete(wallet);
  });

  inflightKycRequests.set(wallet, request);
  return request;
}

export function useKycStatus() {
  const { address } = useWallet();
  const cached = address ? memoryKycCache.get(address) : undefined;

  const [status, setStatus] = useState<KycStanding>(cached?.status ?? 'UNVERIFIED');
  const [record, setRecord] = useState<KycCustomerRecord | null>(cached?.record ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const activeWalletRef = useRef<string | null>(address);

  useEffect(() => {
    activeWalletRef.current = address;
  }, [address]);

  const checkStatus = useCallback(
    async (forceRefresh = false) => {
      if (!address) {
        setStatus('UNVERIFIED');
        setRecord(null);
        setError(null);
        setIsLoading(false);
        return;
      }

      const memEntry = memoryKycCache.get(address);
      if (memEntry) {
        setStatus(memEntry.status);
        setRecord(memEntry.record);
        // Skip redundant network hit if verified within last 2 minutes unless forced
        if (
          !forceRefresh &&
          memEntry.status === 'VERIFIED' &&
          Date.now() - memEntry.fetchedAt < 120_000
        ) {
          setIsLoading(false);
          return;
        }
      } else {
        setIsLoading(true);
      }

      setError(null);
      try {
        const fresh = await fetchKycFromKeeper(address);
        if (activeWalletRef.current !== address) return;
        setStatus(fresh.status);
        setRecord(fresh.record);
      } catch (err) {
        if (activeWalletRef.current !== address) return;
        setError(err instanceof Error ? err.message : 'Unable to verify SEP-12 KYC status.');
      } finally {
        if (activeWalletRef.current === address) {
          setIsLoading(false);
        }
      }
    },
    [address]
  );

  useEffect(() => {
    checkStatus(false);
  }, [checkStatus]);

  const submitKycRegistration = useCallback(
    async (input: KycRegistrationInput) => {
      if (!address) {
        throw new Error('Connect your Freighter wallet before completing SEP-12 KYC.');
      }

      const normalizedIdType = input.id_type.trim().toUpperCase();
      const idCheck = validateUnmaskedIdNumber(normalizedIdType, input.id_number);
      if (!idCheck.valid) {
        throw new Error(idCheck.reason || 'Provide a valid unmasked government ID number.');
      }

      if (
        !Array.isArray(input.id_face_descriptor_128d) ||
        input.id_face_descriptor_128d.length !== 128 ||
        !Array.isArray(input.camera_face_descriptor_128d) ||
        input.camera_face_descriptor_128d.length !== 128
      ) {
        throw new Error(
          'ID card face and live camera 128-D face descriptors are required before submitting KYC.'
        );
      }

      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(`${STELLAR_CONFIG.keeperApiUrl}/sep12/customer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            wallet_address: address,
            full_name: input.full_name.trim(),
            email: input.email.trim(),
            country_code: input.country_code.trim().toUpperCase(),
            id_type: normalizedIdType,
            id_number: idCheck.normalizedId,
            id_face_descriptor_128d: input.id_face_descriptor_128d,
            camera_face_descriptor_128d: input.camera_face_descriptor_128d,
            id_card_ocr_verified: Boolean(input.id_card_ocr_verified),
          }),
        });

        const json = await safeReadJson(res);
        if (!res.ok) {
          throw new Error(json.detail || `SEP-12 KYC verification failed (${res.status}).`);
        }

        const immediateStatus = (json.kyc_status || 'VERIFIED') as KycStanding;
        const immediateRecord = (json.record || null) as KycCustomerRecord | null;
        memoryKycCache.set(address, {
          status: immediateStatus,
          record: immediateRecord,
          fetchedAt: Date.now(),
        });
        setStatus(immediateStatus);
        setRecord(immediateRecord);

        if (!immediateRecord) {
          await checkStatus(true);
        }
        return json;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SEP-12 KYC registration failed.';
        setError(msg);
        throw new Error(msg);
      } finally {
        setIsLoading(false);
      }
    },
    [address, checkStatus]
  );

  const refreshKycStatus = useCallback(() => checkStatus(true), [checkStatus]);

  return {
    kycStatus: status,
    kycRecord: record,
    isKycLoading: isLoading,
    kycError: error,
    refreshKycStatus,
    submitKycRegistration,
  };
}