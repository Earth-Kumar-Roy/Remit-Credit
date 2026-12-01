import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Fingerprint,
  Loader2,
  Lock,
  UserCheck,
  X,
} from 'lucide-react';
import { useWallet } from '@/context/WalletContext';
import { KycRegistrationInput } from '@/hooks/useKycStatus';
import { shortenAddress } from '@/utils/stroops';

interface KycRegistrationModalProps {
  isOpen: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmitKyc: (input: KycRegistrationInput) => Promise<unknown>;
  onSuccess: () => Promise<void>;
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
  const [idType, setIdType] = useState('AADHAAR');
  const [idNumber, setIdNumber] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [titleDropKey, setTitleDropKey] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setDone(false);
    setTitleDropKey((k) => k + 1);
  }, [isOpen]);

  if (!isOpen || !address) return null;

  const titleWords = ['Quick', 'SEP-12', 'KYC', 'Verification'];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!fullName.trim() || !email.trim() || !idNumber.trim()) {
      setErrorMsg('Complete all required SEP-12 identity fields.');
      return;
    }

    try {
      await onSubmitKyc({
        full_name: fullName,
        email,
        country_code: countryCode,
        id_type: idType,
        id_number: idNumber,
      });
      setDone(true);
      await onSuccess();
      setTimeout(() => {
        setDone(false);
        setIdNumber('');
        onClose();
      }, 1100);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'SEP-12 verification failed.');
    }
  };

  return (
    <div className="rc-human fixed inset-0 z-50 flex items-center justify-center bg-[#1d2a1e]/75 p-4 text-[#1d2a1e] backdrop-blur-sm">
      <style>{`
        .rc-human{font-family: Georgia,'Times New Roman',serif}
        .rc-sans{font-family: ui-sans-serif,system-ui,sans-serif}
        .rc-hand{font-family:'Segoe Print','Bradley Hand','Comic Sans MS',cursive}
        .rc-paper{background:#f7f1de;background-image:radial-gradient(#1d2a1e12 1px,transparent 1px);background-size:22px 22px}
        @keyframes rc-word{0%{transform:translateY(-42px) rotate(-6deg);opacity:0}25%{opacity:1}100%{transform:translateY(0) rotate(0deg);opacity:1}}
        .rc-word{display:inline-block;opacity:0;animation:rc-word 1.2s cubic-bezier(.2,.9,.3,1.2) forwards}
      `}</style>

      <div className="rc-paper relative w-full max-w-lg overflow-hidden rounded-[24px] border-2 border-[#1d2a1e] p-6 shadow-[8px_8px_0_#1d2a1e]">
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
            onClick={onClose}
            disabled={isSubmitting}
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
                onChange={(e) => setFullName(e.target.value)}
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
                onChange={(e) => setIdType(e.target.value)}
                disabled={isSubmitting || done}
                className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 text-sm font-bold text-[#1d2a1e] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
              >
                <option value="AADHAAR">National ID / Aadhaar</option>
                <option value="PASSPORT">International Passport</option>
                <option value="PAN">Tax ID / PAN / SSN</option>
                <option value="DRIVERS_LICENSE">Driver&apos;s License</option>
              </select>
            </div>
          </div>

          <div>
            <label className="rc-sans mb-1 block text-[11px] font-black uppercase text-[#1d2a1e]">
              Government ID Number
            </label>
            <input
              type="text"
              required
              placeholder="Enter unique ID number"
              value={idNumber}
              onChange={(e) => setIdNumber(e.target.value)}
              disabled={isSubmitting || done}
              className="w-full rounded-xl border-2 border-[#1d2a1e] bg-[#fffdf4] px-3.5 py-2.5 font-mono text-sm font-bold text-[#1d2a1e] placeholder-[#8a9a8a] shadow-[2px_2px_0_#1d2a1e] focus:border-[#166534] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-dashed border-[#1d2a1e]/50 bg-[#eef5e9] px-3 py-2 font-mono text-[11px] font-bold text-[#344433]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#166534]" />
            <span>Zero-PII guarantee: only a 32-byte salted SHA-256 digest is stored on Soroban.</span>
          </div>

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
            disabled={isSubmitting || done}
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
    </div>
  );
};