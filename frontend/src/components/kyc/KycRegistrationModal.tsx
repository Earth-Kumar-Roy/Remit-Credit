import React, { useEffect, useRef, useState } from 'react';
import * as faceapi from '@vladmandic/face-api';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Fingerprint,
  Loader2,
  Lock,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { LivenessCameraModal } from '@/components/kyc/LivenessCameraModal';
import { useWallet } from '@/context/WalletContext';
import { KycRegistrationInput } from '@/hooks/useKycStatus';
import {
  computeEuclideanDistance,
  validateUnmaskedIdNumber,
  verifyIdCardOcrAndFace,
} from '@/utils/kycOcrFace';
import { shortenAddress } from '@/utils/stroops';

interface KycRegistrationModalProps {
  isOpen: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmitKyc: (input: KycRegistrationInput) => Promise<unknown>;
  onSuccess: () => Promise<void>;
}

const MODELS_URL = '/models';
const ID_TO_CAMERA_MAX_DISTANCE = 0.5;

let modelsLoadedPromise: Promise<void> | null = null;

async function ensureFaceApiModelsLoaded(): Promise<void> {
  if (!modelsLoadedPromise) {
    modelsLoadedPromise = (async () => {
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODELS_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODELS_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODELS_URL),
      ]);
    })().catch((err) => {
      modelsLoadedPromise = null;
      throw err;
    });
  }
  await modelsLoadedPromise;
}

export const KycRegistrationModal: React.FC<KycRegistrationModalProps> = ({
  isOpen,
  isSubmitting,
  onClose,
  onSubmitKyc,
  onSuccess,
}) => {
  const { address } = useWallet();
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

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [titleDropKey, setTitleDropKey] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setIsLivenessModalOpen(false);
      return;
    }
    setErrorMsg(null);
    setInfoMsg(null);
    setDone(false);
    setTitleDropKey((k) => k + 1);
  }, [isOpen]);

  if (!isOpen || !address) return null;

  const titleWords = ['Quick', 'SEP-12', 'KYC', 'Verification'];

  const runIdCardVerification = async (
    imgElement: HTMLImageElement,
    candidateName: string,
    candidateIdType: string,
    candidateIdNumber: string
  ) => {
    setIsScanningId(true);
    setErrorMsg(null);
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

      await ensureFaceApiModelsLoaded();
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
      setErrorMsg(err instanceof Error ? err.message : 'ID card verification failed.');
    } finally {
      setIsScanningId(false);
    }
  };

  const handleIdFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setErrorMsg(null);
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
      setErrorMsg('Upload a valid image file (PNG, JPG, WEBP) for the ID card.');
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
    setErrorMsg(null);

    if (!fullName.trim() || !email.trim() || !idNumber.trim()) {
      setErrorMsg('Complete all required SEP-12 identity fields.');
      return;
    }

    const idCheck = validateUnmaskedIdNumber(idType, idNumber);
    if (!idCheck.valid) {
      setErrorMsg(idCheck.reason || 'Provide a valid unmasked government ID number.');
      return;
    }

    if (!idImagePreview || !idImageRef.current) {
      setErrorMsg('Upload an ID card image containing both a face and text.');
      return;
    }

    if (!idDescriptor || !idOcrVerified) {
      await runIdCardVerification(idImageRef.current, fullName, idType, idCheck.normalizedId);
      return;
    }

    if (!cameraDescriptor || cameraDescriptor.length !== 128) {
      setErrorMsg('Complete the live camera liveness & 128-D face match modal before submitting.');
      return;
    }

    const dist = computeEuclideanDistance(idDescriptor, cameraDescriptor);
    if (dist > ID_TO_CAMERA_MAX_DISTANCE) {
      setErrorMsg(
        `ID-to-camera face match failed (distance ${dist.toFixed(3)}). Re-open camera liveness.`
      );
      return;
    }

    try {
      await onSubmitKyc({
        full_name: fullName,
        email,
        country_code: countryCode,
        id_type: idType,
        id_number: idCheck.normalizedId,
        id_face_descriptor_128d: idDescriptor,
        camera_face_descriptor_128d: cameraDescriptor,
        id_card_ocr_verified: idOcrVerified,
      });
      setDone(true);
      await onSuccess();
      setTimeout(() => {
        setDone(false);
        setIdNumber('');
        setIdImagePreview(null);
        setIdDescriptor(null);
        setIdOcrVerified(false);
        setUsedCroppedPortrait(false);
        setCameraDescriptor(null);
        setIdToCameraDistance(null);
        onClose();
      }, 1100);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'SEP-12 verification failed.');
    }
  };

  return (
    <div className="rc-human fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#1d2a1e]/75 p-4 text-[#1d2a1e] backdrop-blur-sm">
      <style>{`
        .rc-human{font-family: Georgia,'Times New Roman',serif}
        .rc-sans{font-family: ui-sans-serif,system-ui,sans-serif}
        .rc-hand{font-family:'Segoe Print','Bradley Hand','Comic Sans MS',cursive}
        .rc-paper{background:#f7f1de;background-image:radial-gradient(#1d2a1e12 1px,transparent 1px);background-size:22px 22px}
        @keyframes rc-word{0%{transform:translateY(-42px) rotate(-6deg);opacity:0}25%{opacity:1}100%{transform:translateY(0) rotate(0deg);opacity:1}}
        .rc-word{display:inline-block;opacity:0;animation:rc-word 1.2s cubic-bezier(.2,.9,.3,1.2) forwards}
      `}</style>

      <div className="rc-paper relative my-6 w-full max-w-lg overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e]">
        <span className="pointer-events-none absolute left-4 top-2.5 select-none font-mono text-[9px] font-bold text-[#5a6a5a]">
          ⌜ SEP-12_ATTESTATION // NULLIFIER_BIND ⌝
        </span>

        <div className="mt-2 flex items-start justify-between border-b-2 border-dashed border-[#1d2a1e]/30 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] shadow-[2px_2px_0_#1d2a1e]">
              <Fingerprint className="h-5 w-5 text-[#166534]" />
            </div>
            <div>
              <h3
                key={titleDropKey}
                className="text-lg font-black text-[#1d2a1e]"
                aria-label="Quick SEP-12 KYC Verification"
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
              </h3>
              <p className="font-mono text-xs text-[#4a5a4a]">
                1 human = 1 wallet · Bound to{' '}
                <span className="font-black text-[#166534]">{shortenAddress(address, 5, 4)}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setIsLivenessModalOpen(false);
              onClose();
            }}
            disabled={isSubmitting || isScanningId}
            className="rounded-lg border-2 border-[#1d2a1e] bg-[#fffdf4] p-1.5 text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] transition hover:bg-[#ffe4d6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="rc-sans mb-1 block text-[11px] font-black uppercase text-[#1d2a1e]">
                Full Legal Name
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
                disabled={isSubmitting || done}
                className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-medium text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
              />
            </div>

            <div>
              <label className="rc-sans mb-1 block text-[11px] font-black uppercase text-[#1d2a1e]">
                Email
              </label>
              <input
                type="email"
                required
                placeholder="aarav@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isSubmitting || done}
                className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-medium text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
              />
            </div>

            <div>
              <label className="rc-sans mb-1 block text-[11px] font-black uppercase text-[#1d2a1e]">
                Country
              </label>
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                disabled={isSubmitting || done}
                className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-bold text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
              >
                <option value="IN">IN · India</option>
                <option value="PH">PH · Philippines</option>
                <option value="MX">MX · Mexico</option>
                <option value="NG">NG · Nigeria</option>
                <option value="US">US · United States</option>
                <option value="AE">AE · UAE</option>
              </select>
            </div>

            <div>
              <label className="rc-sans mb-1 block text-[11px] font-black uppercase text-[#1d2a1e]">
                ID Type
              </label>
              <select
                value={idType}
                onChange={(e) => {
                  setIdType(e.target.value);
                  setIdOcrVerified(false);
                }}
                disabled={isSubmitting || done}
                className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-bold text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
              >
                <option value="NATIONAL_ID">National ID</option>
                <option value="PASSPORT">International Passport</option>
                <option value="PAN">Tax ID / PAN / SSN</option>
                <option value="DRIVERS_LICENSE">Driver&apos;s License</option>
              </select>
            </div>
          </div>

          <div>
            <label className="rc-sans mb-1 block text-[11px] font-black uppercase text-[#1d2a1e]">
              Unmasked Government ID Number (Must Match ID Text)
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
              disabled={isSubmitting || done}
              className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 font-mono text-sm font-bold text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
            />
          </div>

          {/* ID Card Image Upload + OCR & 128-D Descriptor */}
          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-3.5 shadow-[2px_2px_0_#1d2a1e]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="rc-sans inline-flex cursor-pointer items-center gap-1.5 rounded-lg border-2 border-[#1d2a1e] bg-[#eef5e9] px-3 py-1.5 text-xs font-black text-[#166534] hover:bg-[#dff2d6]">
                <Upload className="h-3.5 w-3.5" />
                <span>{idImagePreview ? 'Replace ID Card Image' : 'Upload ID Card Image'}</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleIdFileChange}
                  disabled={isSubmitting || isScanningId || done}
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
                  disabled={isScanningId || isSubmitting || done}
                  className="rc-sans rounded-lg border border-[#1d2a1e] bg-[#fff3c4] px-2.5 py-1 text-[11px] font-black text-[#8a5a17] hover:bg-[#f6d482]"
                >
                  {isScanningId ? 'Verifying ID...' : 'Verify ID Face & Text'}
                </button>
              )}
            </div>

            {idImagePreview && (
              <div className="mt-3 flex items-center gap-3">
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
                      !isScanningId
                    ) {
                      void runIdCardVerification(idImageRef.current, fullName, idType, idNumber);
                    }
                  }}
                  className="h-20 w-28 rounded-lg border-2 border-[#1d2a1e] object-cover"
                />
                <div className="font-mono text-[11px] text-[#344433]">
                  <div>
                    ID 128-D Face:{' '}
                    <strong className={idDescriptor ? 'text-[#166534]' : 'text-[#8a5a17]'}>
                      {idDescriptor
                        ? usedCroppedPortrait
                          ? 'ZOOMED CROP (128-D)'
                          : 'EXTRACTED (128-D)'
                        : 'PENDING'}
                    </strong>
                  </div>
                  <div>
                    ID Name &amp; Number:{' '}
                    <strong className={idOcrVerified ? 'text-[#166534]' : 'text-[#8a5a17]'}>
                      {idOcrVerified ? 'MATCHED' : 'UNVERIFIED'}
                    </strong>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Modal Trigger for Live Camera Liveness, Object Check & 128-D Match */}
          <div className="rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] p-3.5 shadow-[2px_2px_0_#1d2a1e]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rc-sans text-xs font-black uppercase text-[#1d2a1e]">
                Live Camera Liveness &amp; 128-D Match
              </span>

              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setIsLivenessModalOpen(true);
                }}
                disabled={!idDescriptor || !idOcrVerified || isSubmitting || isScanningId || done}
                className="rc-sans inline-flex items-center gap-1.5 rounded-lg border-2 border-[#1d2a1e] bg-[#166534] px-3 py-1.5 text-xs font-black text-white disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{cameraDescriptor ? 'Re-Verify Camera' : 'Open Camera'}</span>
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#344433]">
              <span>
                Liveness &amp; 128-D:{' '}
                <strong className={cameraDescriptor ? 'text-[#166534]' : 'text-[#8a5a17]'}>
                  {cameraDescriptor ? 'VERIFIED (LEFT/RIGHT + ID)' : 'PENDING MODAL'}
                </strong>
              </span>
              {idToCameraDistance !== null && (
                <span>L2 Distance: {idToCameraDistance.toFixed(4)}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#eef5e9] px-3 py-2 font-mono text-[11px] font-bold text-[#344433]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#166534]" />
            <span>Zero-PII guarantee: only a 32-byte salted SHA-256 digest is stored on Soroban.</span>
          </div>

          {infoMsg && !errorMsg && (
            <div className="rounded-xl border border-[#166534]/40 bg-[#eef5e9] px-3 py-2 font-mono text-xs font-bold text-[#166534]">
              {infoMsg}
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#ffe4d6] p-3 text-xs font-bold text-[#7f1d1d]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              <span>{errorMsg}</span>
            </div>
          )}

          {done && (
            <div className="flex items-center gap-2 rounded-xl border-2 border-[#1d2a1e] bg-[#dff2d6] p-3 font-mono text-xs font-black text-[#166534]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#166534]" />
              <span>SEP-12 Identity Bound On-Chain!</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || isScanningId || done}
            className="rc-sans inline-flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#1d2a1e] bg-[#166534] px-4 py-3 text-xs font-black uppercase tracking-wider text-white shadow-[3px_3px_0_#1d2a1e] transition hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1d2a1e] disabled:translate-y-0 disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Binding Identity On-Chain...</span>
              </>
            ) : (
              <>
                <UserCheck className="h-4 w-4" />
                <span>Verify &amp; Bind Wallet</span>
              </>
            )}
          </button>
        </form>
      </div>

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
            `Liveness (Left/Right) & ID face match verified (distance ${distance.toFixed(3)}). Ready to bind KYC.`
          );
        }}
      />
    </div>
  );
};