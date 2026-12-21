import React, { useEffect, useRef, useState } from 'react';
import * as faceapi from '@vladmandic/face-api';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import {
  AlertCircle,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Fingerprint,
  Loader2,
  Lock,
  ShieldCheck,
  Upload,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { LivenessCameraModal } from '@/components/kyc/LivenessCameraModal';
import { getExplorerTxUrl } from '@/config/stellar';
import { useWallet } from '@/context/WalletContext';
import { KycCustomerRecord, KycRegistrationInput, KycStanding } from '@/hooks/useKycStatus';
import {
  computeEuclideanDistance,
  validateUnmaskedIdNumber,
  verifyIdCardOcrAndFace,
} from '@/utils/kycOcrFace';
import { shortenAddress } from '@/utils/stroops';

interface KycVerificationPageProps {
  kycStatus: KycStanding;
  kycRecord: KycCustomerRecord | null;
  isKycLoading: boolean;
  kycError: string | null;
  onSubmitKyc: (input: KycRegistrationInput) => Promise<unknown>;
  onRefreshAll: () => Promise<void>;
}

interface DroppingHeadingProps {
  lines: string[];
  className?: string;
  wordClassName?: string;
  as?: 'h1' | 'h2' | 'h3';
}

const MODELS_URL = '/models';
const ID_TO_CAMERA_MAX_DISTANCE = 0.5;
const MODEL_LOAD_TIMEOUT_MS = 30_000;

let faceModelsPromise: Promise<void> | null = null;
let cocoModelPromise: Promise<cocoSsd.ObjectDetection> | null = null;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    promise
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

async function ensureFaceAndCocoModelsLoaded(timeoutMs = MODEL_LOAD_TIMEOUT_MS): Promise<void> {
  if (!faceModelsPromise) {
    faceModelsPromise = (async () => {
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODELS_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODELS_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODELS_URL),
      ]);
    })().catch((err) => {
      faceModelsPromise = null;
      throw err;
    });
  }

  if (!cocoModelPromise) {
    cocoModelPromise = cocoSsd
      .load({ base: 'lite_mobilenet_v2' })
      .catch((err) => {
        cocoModelPromise = null;
        throw err;
      });
  }

  await withTimeout(
    Promise.all([faceModelsPromise, cocoModelPromise]).then(() => undefined),
    timeoutMs,
    'Face & object detection model loading'
  );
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

export const KycVerificationPage: React.FC<KycVerificationPageProps> = ({
  kycStatus,
  kycRecord,
  isKycLoading,
  kycError,
  onSubmitKyc,
  onRefreshAll,
}) => {
  const { address, isConnecting, connect, setActivePage } = useWallet();

  // For unverified users: gate fields behind "Will do KYC now" + 30s model pre-load
  const [kycStarted, setKycStarted] = useState(false);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [modelsReady, setModelsReady] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('IN');
  const [idType, setIdType] = useState('NATIONAL_ID');
  const [idNumber, setIdNumber] = useState('');

  const [idImagePreview, setIdImagePreview] = useState<string | null>(null);
  const [idDescriptor, setIdDescriptor] = useState<number[] | null>(null);
  const [idOcrVerified, setIdOcrVerified] = useState(false);
  const [usedCroppedPortrait, setUsedCroppedPortrait] = useState(false);
  const [isScanningId, setIsScanningId] = useState(false);

  const [isLivenessModalOpen, setIsLivenessModalOpen] = useState(false);
  const [cameraDescriptor, setCameraDescriptor] = useState<number[] | null>(null);
  const [idToCameraDistance, setIdToCameraDistance] = useState<number | null>(null);

  const idImageRef = useRef<HTMLImageElement | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [successTxHash, setSuccessTxHash] = useState<string | null>(null);
  const [copiedNullifier, setCopiedNullifier] = useState(false);

  useEffect(() => {
    return () => {
      setIsLivenessModalOpen(false);
    };
  }, []);

  const handleStartKycNow = async () => {
    setFormError(null);
    setIsLoadingModels(true);
    setInfoMsg('Preparing KYC verification — loading face & object models (up to 30s)...');

    try {
      await ensureFaceAndCocoModelsLoaded(MODEL_LOAD_TIMEOUT_MS);
      setModelsReady(true);
      setKycStarted(true);
      setInfoMsg('Face & object models loaded. Fill your details and upload your ID card.');
    } catch (err) {
      setKycStarted(false);
      setModelsReady(false);
      setInfoMsg(null);
      setFormError(
        err instanceof Error
          ? err.message
          : 'Failed to load KYC models within 30s. Please retry.'
      );
    } finally {
      setIsLoadingModels(false);
    }
  };

  const fieldsDisabled =
    !kycStarted || !modelsReady || isLoadingModels || isKycLoading || isScanningId;

  const handleCopyNullifier = (val: string) => {
    navigator.clipboard.writeText(`0x${val}`);
    setCopiedNullifier(true);
    setTimeout(() => setCopiedNullifier(false), 1800);
  };

  const runIdCardVerification = async (
    imgElement: HTMLImageElement,
    candidateName: string,
    candidateIdType: string,
    candidateIdNumber: string
  ) => {
    setIsScanningId(true);
    setFormError(null);
    setInfoMsg('Validating unmasked ID, zooming portrait if needed, and running OCR...');
    setIdDescriptor(null);
    setIdOcrVerified(false);
    setUsedCroppedPortrait(false);
    setCameraDescriptor(null);
    setIdToCameraDistance(null);

    try {
      const idCheck = validateUnmaskedIdNumber(candidateIdType, candidateIdNumber);
      if (!idCheck.valid) {
        throw new Error(idCheck.reason || 'Invalid unmasked ID number.');
      }

      await ensureFaceAndCocoModelsLoaded(MODEL_LOAD_TIMEOUT_MS);
      const outcome = await verifyIdCardOcrAndFace({
        imgElement,
        fullName: candidateName,
        idType: candidateIdType,
        idNumber: idCheck.normalizedId,
      });

      setIdDescriptor(outcome.descriptor128d);
      setIdOcrVerified(outcome.ocrVerified);
      setUsedCroppedPortrait(outcome.usedCroppedPortrait);
      setInfoMsg(
        outcome.usedCroppedPortrait
          ? 'Small ID portrait zoomed & 128-D face + OCR verified. Open camera liveness modal next.'
          : 'ID card face (128-D) and ID/name text verified. Open camera liveness modal next.'
      );
    } catch (err) {
      setIdDescriptor(null);
      setIdOcrVerified(false);
      setUsedCroppedPortrait(false);
      setInfoMsg(null);
      setFormError(err instanceof Error ? err.message : 'ID card verification failed.');
    } finally {
      setIsScanningId(false);
    }
  };

  const handleIdFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setFormError(null);
    setInfoMsg(null);
    setIdDescriptor(null);
    setIdOcrVerified(false);
    setUsedCroppedPortrait(false);
    setCameraDescriptor(null);
    setIdToCameraDistance(null);

    if (!file) {
      setIdImagePreview(null);
      return;
    }

    if (!file.type.startsWith('image/')) {
      setFormError('Upload a valid image file (PNG, JPG, WEBP) for the ID card.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      setIdImagePreview(dataUrl);
      if (dataUrl && fullName.trim() && idNumber.trim()) {
        setTimeout(() => {
          if (idImageRef.current) {
            void runIdCardVerification(idImageRef.current, fullName, idType, idNumber);
          }
        }, 50);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessTxHash(null);

    if (!kycStarted || !modelsReady) {
      setFormError('Click "Will do KYC now" first and wait for models to finish loading.');
      return;
    }

    if (!fullName.trim() || !email.trim() || !idNumber.trim()) {
      setFormError('Please complete all required SEP-12 identity fields.');
      return;
    }

    const idCheck = validateUnmaskedIdNumber(idType, idNumber);
    if (!idCheck.valid) {
      setFormError(idCheck.reason || 'Provide a valid unmasked government ID number.');
      return;
    }

    if (!idImagePreview || !idImageRef.current) {
      setFormError('Upload an ID card image containing both a face and text.');
      return;
    }

    if (!idDescriptor || !idOcrVerified) {
      await runIdCardVerification(idImageRef.current, fullName, idType, idCheck.normalizedId);
      return;
    }

    if (!cameraDescriptor || cameraDescriptor.length !== 128) {
      setFormError('Complete the live camera liveness & 128-D face match modal before submitting.');
      return;
    }

    const dist = computeEuclideanDistance(idDescriptor, cameraDescriptor);
    if (dist > ID_TO_CAMERA_MAX_DISTANCE) {
      setFormError(
        `ID-to-camera face match failed (distance ${dist.toFixed(3)}). Re-open camera liveness.`
      );
      return;
    }

    try {
      const res = (await onSubmitKyc({
        full_name: fullName,
        email,
        country_code: countryCode,
        id_type: idType,
        id_number: idCheck.normalizedId,
        id_face_descriptor_128d: idDescriptor,
        camera_face_descriptor_128d: cameraDescriptor,
        id_card_ocr_verified: idOcrVerified,
      })) as { tx_hash?: string };

      if (res?.tx_hash) {
        setSuccessTxHash(res.tx_hash);
      }
      await onRefreshAll();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'SEP-12 KYC verification failed.');
    }
  };

  return (
    <div className="rc-human mx-auto max-w-5xl space-y-8 pb-12 text-[#1d2a1e]">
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
            ⌜ SEC_04 // SEP-12_SYBIL_SHIELD ⌝
          </span>
          <span className="rc-stamp px-2.5 py-0.5 font-mono text-[10px] font-black">
            1 HUMAN = 1 VAULT
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[3px_3px_0_#1d2a1e]">
              <Fingerprint className="h-6 w-6 text-[#166534]" />
            </div>
            <div>
              <div className="rc-sans flex flex-wrap items-center gap-2 text-[11px] font-black uppercase tracking-widest">
                <span className="text-[#166534]">◈ ZERO-PII IDENTITY ATTESTATION</span>
                <span className="text-[#5a6a5a]">//</span>
                <span className="text-[#8a5a17]">1 HUMAN = 1 WALLET</span>
              </div>
              <DroppingHeading
                as="h1"
                lines={['SEP-12 Identity & Sybil Shield']}
                className="mt-1 text-2xl font-black tracking-tight text-[#1d2a1e] sm:text-4xl"
              />
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#344433] sm:text-sm">
                Whitelisted Anchors verify government IDs off-chain and bind a salted SHA-256
                nullifier on-chain so raw personal data never touches the public Stellar ledger.
              </p>
            </div>
          </div>

          <span className="rounded-full border-2 border-[#1d2a1e] bg-[#fff3c4] px-3.5 py-1 font-mono text-xs font-black text-[#8a5a17] shadow-[2px_2px_0_#1d2a1e]">
            SHA-256 NULLIFIER
          </span>
        </div>
      </section>

      {!address ? (
        <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-12 text-center shadow-[6px_6px_0_#1d2a1e]">
          <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
            ⌜ WALLET_AUTH // REQUIRED ⌝
          </span>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[3px_3px_0_#1d2a1e]">
            <Wallet className="h-7 w-7 text-[#166534]" />
          </div>
          <DroppingHeading
            lines={['Connect Your Freighter Wallet']}
            className="mt-4 text-xl font-black text-[#1d2a1e]"
          />
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#344433]">
            Connect the Stellar wallet you want to bind to your one-time SEP-12 identity
            credential.
          </p>
          <button
            type="button"
            onClick={connect}
            disabled={isConnecting}
            className="rc-sans mt-6 inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-6 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:opacity-60"
          >
            <Wallet className="h-4 w-4" />
            <span>{isConnecting ? 'Connecting Freighter...' : 'Connect Freighter'}</span>
          </button>
        </div>
      ) : kycStatus === 'BANNED' ? (
        <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] bg-[#ffe4d6] p-6 shadow-[6px_6px_0_#1d2a1e] sm:p-8">
          <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-rose-800">
            ⌜ COMPLIANCE_LOCK // 6_STRIKE_DEFAULT ⌝
          </span>
          <div className="mt-2 flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#1d2a1e] bg-white shadow-[3px_3px_0_#1d2a1e]">
              <Ban className="h-6 w-6 text-rose-700" />
            </div>
            <div className="space-y-2">
              <div className="rc-sans text-[11px] font-black uppercase tracking-wider text-rose-800">
                ● IDENTITY NULLIFIER SUSPENDED
              </div>
              <DroppingHeading
                lines={['Identity & Wallet Suspended (6 Overdue Strikes)']}
                className="text-lg font-black text-[#1d2a1e]"
              />
              <p className="text-xs leading-relaxed text-[#344433]">
                This wallet and its bound SEP-12 identity nullifier are flagged as{' '}
                <strong className="text-rose-900">BANNED</strong> due to reaching 6 overdue loan
                periods. Remittances, credit draws, LP deposits/withdrawals, and multi-wallet
                re-registrations with this government ID are blocked across the protocol until the
                defaulted debt plus the 50% rehabilitation penalty is settled on-chain.
              </p>
            </div>
          </div>
        </div>
      ) : kycStatus === 'VERIFIED' && kycRecord ? (
        <div className="rc-paper relative overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] sm:p-8">
          <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#166534]">
            ⌜ CREDENTIAL_ACTIVE // BOUND_ON_CHAIN ⌝
          </span>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-4 border-b-2 border-dashed border-[#1d2a1e]/30 pb-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[2px_2px_0_#1d2a1e]">
                <CheckCircle2 className="h-6 w-6 text-[#166534]" />
              </div>
              <div>
                <DroppingHeading
                  lines={['SEP-12 Identity Verified & Bound On-Chain']}
                  className="text-lg font-black text-[#1d2a1e]"
                />
                <p className="font-mono text-xs font-bold text-[#4a5a4a]">
                  ATTESTED ON {kycRecord.registered_at_ist} IST
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActivePage('dashboard')}
              className="rc-sans rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-5 py-2 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5"
            >
              Open Credit Vault →
            </button>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
              <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
                Legal Name
              </div>
              <div className="mt-1 text-sm font-black text-[#1d2a1e]">{kycRecord.full_name}</div>
            </div>
            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fffdf4] p-4">
              <div className="rc-sans text-[10px] font-black uppercase text-[#5a6a5a]">
                Verified Document
              </div>
              <div className="mt-1 font-mono text-xs font-bold text-[#1d2a1e]">
                {kycRecord.country_code} · {kycRecord.id_type} ({kycRecord.masked_id})
              </div>
            </div>
            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#dff2d6] p-4">
              <div className="rc-sans text-[10px] font-black uppercase text-[#166534]">
                Bound Stellar Wallet
              </div>
              <div className="mt-1 font-mono text-xs font-black text-[#166534]">
                {shortenAddress(kycRecord.wallet_address, 8, 8)}
              </div>
            </div>
            <div className="rc-ledger rounded-xl border-2 border-[#1d2a1e] p-4 shadow-[3px_3px_0_#1d2a1e] sm:col-span-2">
              <div className="rc-sans flex items-center justify-between text-[10px] font-black uppercase text-[#5a6a5a]">
                <span>On-Chain Salted SHA-256 Nullifier (Zero-PII Sybil Hash)</span>
                <button
                  type="button"
                  onClick={() => handleCopyNullifier(kycRecord.kyc_nullifier)}
                  className="inline-flex items-center gap-1 font-black text-[#166534] underline"
                >
                  {copiedNullifier ? (
                    <>
                      <Check className="h-3 w-3 text-[#166534]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <div className="mt-1 truncate font-mono text-xs font-bold text-[#1d2a1e]">
                0x{kycRecord.kyc_nullifier}
              </div>
            </div>
            <div className="rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#fff3c4] p-4">
              <div className="rc-sans text-[10px] font-black uppercase text-[#8a5a17]">
                Soroban Attestation Tx
              </div>
              {kycRecord.onchain_tx_hash ? (
                <a
                  href={getExplorerTxUrl(kycRecord.onchain_tx_hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-xs font-black text-[#166534] underline"
                >
                  <span>{shortenAddress(kycRecord.onchain_tx_hash, 8, 6)}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <div className="mt-1 font-mono text-xs font-bold text-[#1d2a1e]">CONFIRMED</div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Registration Form */}
          <form
            onSubmit={handleSubmit}
            className="rc-paper relative space-y-4 overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[6px_6px_0_#1d2a1e] lg:col-span-8"
          >
            <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
              ⌜ CUSTOMER_ATTESTATION_FORM ⌝
            </span>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-[#1d2a1e]/30 pb-3.5">
              <div>
                <DroppingHeading
                  lines={['Submit SEP-12 Customer KYC']}
                  className="text-lg font-black text-[#1d2a1e]"
                />
                <p className="mt-0.5 font-mono text-xs font-bold text-[#4a5a4a]">
                  WALLET TO BIND: <span className="text-[#166534]">{address}</span>
                </p>
              </div>

              {!kycStarted || !modelsReady ? (
                <button
                  type="button"
                  onClick={handleStartKycNow}
                  disabled={isLoadingModels || isKycLoading}
                  className="rc-sans inline-flex items-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-2 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 disabled:opacity-60"
                >
                  {isLoadingModels ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Loading Models (Up to 30s)...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="h-4 w-4" />
                      <span>Will do KYC now</span>
                    </>
                  )}
                </button>
              ) : (
                <span className="rounded-full border-2 border-[#1d2a1e] bg-[#dff2d6] px-3 py-1 font-mono text-[11px] font-black text-[#166534]">
                  MODELS READY
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="rc-sans mb-1 block text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                  01 // Full Legal Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="Aarav Sharma"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    setIdOcrVerified(false);
                  }}
                  disabled={fieldsDisabled}
                  className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-medium text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              <div>
                <label className="rc-sans mb-1 block text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                  02 // Contact Email
                </label>
                <input
                  type="email"
                  required
                  placeholder="aarav@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={fieldsDisabled}
                  className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-medium text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>

              <div>
                <label className="rc-sans mb-1 block text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                  03 // Country Code (ISO)
                </label>
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  disabled={fieldsDisabled}
                  className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-bold text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <option value="IN">IN · India</option>
                  <option value="PH">PH · Philippines</option>
                  <option value="MX">MX · Mexico</option>
                  <option value="NG">NG · Nigeria</option>
                  <option value="US">US · United States</option>
                  <option value="AE">AE · United Arab Emirates</option>
                </select>
              </div>

              <div>
                <label className="rc-sans mb-1 block text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                  04 // Government ID Type
                </label>
                <select
                  value={idType}
                  onChange={(e) => {
                    setIdType(e.target.value);
                    setIdOcrVerified(false);
                  }}
                  disabled={fieldsDisabled}
                  className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-bold text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <option value="NATIONAL_ID">National ID</option>
                  <option value="PASSPORT">International Passport</option>
                  <option value="PAN">Tax ID / PAN / SSN</option>
                  <option value="DRIVERS_LICENSE">Driver&apos;s License</option>
                </select>
              </div>
            </div>

            <div>
              <label className="rc-sans mb-1 block text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                05 // Unmasked Government ID Number (Hashed via Salted SHA-256)
              </label>
              <input
                type="text"
                required
                placeholder={idType === 'PAN' ? 'ABCDE1234F' : 'Enter full unmasked ID number'}
                value={idNumber}
                onChange={(e) => {
                  setIdNumber(e.target.value);
                  setIdOcrVerified(false);
                }}
                disabled={fieldsDisabled}
                className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 font-mono text-sm font-bold text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>

            {/* 06 // ID Card Image Upload + Strict Face & Text Check */}
            <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-4 shadow-[2px_2px_0_#1d2a1e]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rc-sans text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                  06 // ID Card Image (Face + Text / ID &amp; Name)
                </span>
                <div className="flex items-center gap-2">
                  <label
                    className={`rc-sans inline-flex items-center gap-1.5 rounded-lg border-2 border-[#1d2a1e] bg-[#eef5e9] px-3 py-1.5 text-xs font-black text-[#166534] hover:bg-[#dff2d6] ${
                      fieldsDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{idImagePreview ? 'Replace ID Image' : 'Upload ID Card'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleIdFileChange}
                      disabled={fieldsDisabled}
                      className="hidden"
                    />
                  </label>
                  {idImagePreview && (
                    <button
                      type="button"
                      onClick={() => {
                        if (idImageRef.current) {
                          void runIdCardVerification(idImageRef.current, fullName, idType, idNumber);
                        }
                      }}
                      disabled={fieldsDisabled}
                      className="rc-sans rounded-lg border-2 border-[#1d2a1e] bg-[#fff3c4] px-3 py-1.5 text-xs font-black text-[#8a5a17] hover:bg-[#f6d482] disabled:opacity-50"
                    >
                      {isScanningId ? 'Scanning ID...' : 'Verify ID Face & Text'}
                    </button>
                  )}
                </div>
              </div>

              {idImagePreview && (
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <img
                    ref={idImageRef}
                    src={idImagePreview}
                    alt="Uploaded ID Card"
                    onLoad={() => {
                      if (
                        idImageRef.current &&
                        fullName.trim() &&
                        idNumber.trim() &&
                        !idDescriptor &&
                        !isScanningId &&
                        !fieldsDisabled
                      ) {
                        void runIdCardVerification(idImageRef.current, fullName, idType, idNumber);
                      }
                    }}
                    className="h-24 w-36 rounded-xl border-2 border-[#1d2a1e] object-cover"
                  />
                  <div className="space-y-1 font-mono text-xs text-[#344433]">
                    <div>
                      ID Face 128-D:{' '}
                      <strong className={idDescriptor ? 'text-[#166534]' : 'text-[#8a5a17]'}>
                        {idDescriptor
                          ? usedCroppedPortrait
                            ? 'ZOOMED CROP (128-D)'
                            : 'EXTRACTED (128-D)'
                          : 'PENDING'}
                      </strong>
                    </div>
                    <div>
                      ID Text (Name &amp; ID #):{' '}
                      <strong className={idOcrVerified ? 'text-[#166534]' : 'text-[#8a5a17]'}>
                        {idOcrVerified ? 'VERIFIED' : 'UNVERIFIED'}
                      </strong>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 07 // Modal Trigger for Live Camera Liveness, Object Check & 128-D Match */}
            <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-4 shadow-[2px_2px_0_#1d2a1e]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rc-sans text-[11px] font-black uppercase tracking-wider text-[#1d2a1e]">
                  07 // Live Camera Liveness &amp; 128-D Match
                </span>

                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setIsLivenessModalOpen(true);
                  }}
                  disabled={fieldsDisabled || !idDescriptor || !idOcrVerified}
                  className="rc-sans inline-flex items-center gap-1.5 rounded-lg border-2 border-[#1d2a1e] bg-[#166534] px-3.5 py-1.5 text-xs font-black text-white disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{cameraDescriptor ? 'Re-Verify Camera' : 'Open Camera'}</span>
                </button>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[#344433]">
                <span>
                  Liveness &amp; 128-D Status:{' '}
                  <strong className={cameraDescriptor ? 'text-[#166534]' : 'text-[#8a5a17]'}>
                    {cameraDescriptor ? 'VERIFIED (LEFT/RIGHT + ID)' : 'PENDING MODAL'}
                  </strong>
                </span>
                {idToCameraDistance !== null && (
                  <span>Euclidean Distance: {idToCameraDistance.toFixed(4)}</span>
                )}
              </div>
            </div>

            {infoMsg && !formError && !kycError && (
              <div className="rounded-xl border border-[#166534]/40 bg-[#eef5e9] p-3 font-mono text-xs font-bold text-[#166534]">
                {infoMsg}
              </div>
            )}

            {(formError || kycError) && (
              <div className="flex items-start gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#ffe4d6] p-3 text-xs font-bold text-[#7f1d1d]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                <span>{formError || kycError}</span>
              </div>
            )}

            {successTxHash && (
              <div className="flex items-center justify-between gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] p-3 text-xs font-bold text-[#166534]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#166534]" />
                  Identity verified and bound on Stellar Testnet!
                </span>
                <a
                  href={getExplorerTxUrl(successTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono font-black underline"
                >
                  View Tx ↗
                </a>
              </div>
            )}

            <button
              type="submit"
              disabled={fieldsDisabled}
              className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-5 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:translate-y-0 disabled:opacity-60"
            >
              {isKycLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Verifying &amp; Binding On-Chain...</span>
                </>
              ) : (
                <>
                  <UserCheck className="h-4 w-4" />
                  <span>Verify Identity &amp; Bind Wallet</span>
                </>
              )}
            </button>
          </form>

          {/* Privacy & Anti-Sybil Sidebar (Sticky Note Cards) */}
          <div className="space-y-5 lg:col-span-4">
            <div className="rc-tape -rotate-1 rounded-sm border-2 border-[#1d2a1e] bg-[#dff2d6] p-5 shadow-[5px_5px_0_#1d2a1e]">
              <div className="rc-sans flex items-center gap-2 text-xs font-black uppercase text-[#166534]">
                <Lock className="h-4 w-4" />
                <span>Zero-PII On-Chain</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#344433]">
                Your raw government ID number is never written to Google Sheets or Stellar. The
                Anchor computes{' '}
                <code className="rounded bg-white px-1 font-mono font-bold text-[#166534]">
                  SHA256(salt + country + type + id)
                </code>{' '}
                and stores only the 32-byte nullifier on-chain.
              </p>
            </div>

            <div className="rc-tape rotate-1 rounded-sm border-2 border-[#1d2a1e] bg-[#fff3c4] p-5 shadow-[5px_5px_0_#1d2a1e]">
              <div className="rc-sans flex items-center gap-2 text-xs font-black uppercase text-[#8a5a17]">
                <ShieldCheck className="h-4 w-4" />
                <span>One Wallet Per Human</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#344433]">
                Because RemitCredit offers <strong>0% collateral</strong> credit lines at 50%
                rolling 8-inflow LTV, enforcing a 1-to-1 human-to-wallet binding prevents Sybil
                attacks and multi-wallet default evasion.
              </p>
            </div>
          </div>
        </div>
      )}

      <LivenessCameraModal
        isOpen={isLivenessModalOpen}
        idDescriptor={idDescriptor}
        maxMatchDistance={ID_TO_CAMERA_MAX_DISTANCE}
        onClose={() => setIsLivenessModalOpen(false)}
        onVerified={(camVec, distance) => {
          setCameraDescriptor(camVec);
          setIdToCameraDistance(distance);
          setIsLivenessModalOpen(false);
          setInfoMsg(
            `Liveness (Left/Right) & ID face match verified (distance ${distance.toFixed(3)}). Ready to submit KYC.`
          );
        }}
      />
    </div>
  );
};