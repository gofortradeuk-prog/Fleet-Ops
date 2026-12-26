import React, { useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  FileUp,
  KeyRound,
  LogOut,
  Phone,
  QrCode,
  ShieldAlert,
  Truck,
  X,
} from 'lucide-react';
import type { RecaptchaVerifier, ConfirmationResult } from 'firebase/auth';
import {
  createDriverPhoneRecaptcha,
  requestDriverPhoneOtp,
  signInDriverWithGoogle,
  signOutDriverApp,
  uploadDriverRenewalDocument,
} from '../../services/driverApp.service';
import type { DriverRecord } from '../../types/fleet';
import { DRIVER_MANDATORY_DOC_TYPES } from '../../types/fleet';
import type { VendorDocumentRecord } from '../../types/vendor';
import { PWAInstallButton } from './PWAInstallButton';
import { DriverAppQrModal } from './DriverAppQrModal';

interface DriverAuthGateProps {
  loading: boolean;
  authEmailOrPhone: string | null;
  enablePhoneOtp: boolean;
  lookupError: string | null;
  blockedDriver: DriverRecord | null;
  blockedReason: string | null;
  allBlockReasons: string[];
  driverDocuments: VendorDocumentRecord[];
  actorUid: string | null;
  deviceTakeoverRevoked: boolean;
  onRetryResolve: () => Promise<void>;
  onRenewalUploaded: (doc: VendorDocumentRecord) => void;
}

export const DriverAuthGate: React.FC<DriverAuthGateProps> = ({
  loading,
  authEmailOrPhone,
  enablePhoneOtp,
  lookupError,
  blockedDriver,
  blockedReason,
  allBlockReasons,
  driverDocuments,
  actorUid,
  deviceTakeoverRevoked,
  onRetryResolve,
  onRenewalUploaded,
}) => {
  const [authTab, setAuthTab] = useState<'google' | 'phone'>('google');
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [confirmResult, setConfirmResult] = useState<ConfirmationResult | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  // Renewal upload drawer state for blocked drivers
  const [uploadOpen, setUploadOpen] = useState(false);
  const [docType, setDocType] = useState<string>(DRIVER_MANDATORY_DOC_TYPES[0]);
  const [docNumber, setDocNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await signInDriverWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneInput.trim()) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = createDriverPhoneRecaptcha('driver-phone-recaptcha');
      }
      const res = await requestDriverPhoneOtp(phoneInput, recaptchaRef.current);
      setConfirmResult(res);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to send OTP');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmResult || !otpInput.trim()) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      await confirmResult.confirm(otpInput.trim());
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid OTP code');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRenewalUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockedDriver || !actorUid || !docFile) return;
    setUploadingDoc(true);
    setAuthError(null);
    setUploadSuccess(null);
    try {
      const saved = await uploadDriverRenewalDocument({
        actorUid,
        driver: blockedDriver,
        docType,
        docNumber,
        expiryDate,
        file: docFile,
        existingDocs: driverDocuments,
      });
      onRenewalUploaded(saved);
      setUploadSuccess(`${docType} uploaded and sent to Compliance for review.`);
      setDocFile(null);
      setDocNumber('');
      setExpiryDate('');
      setUploadOpen(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Document upload failed');
    } finally {
      setUploadingDoc(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4 animate-pulse">
          <Truck className="w-6 h-6" />
        </div>
        <h1 className="text-base font-bold text-slate-900">Loading Driver Workspace</h1>
        <p className="text-xs text-slate-500 mt-1">Verifying compliance &amp; synced trips...</p>
      </div>
    );
  }

  // Device takeover screen (logged in on another phone)
  if (deviceTakeoverRevoked) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-5">
        <div className="w-full max-w-md bg-white border border-rose-200 rounded-2xl p-6 space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
            <AlertOctagon className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Signed Out on This Device</h1>
            <p className="text-sm text-slate-600 mt-1">
              Your driver account was signed in on another phone. Only one active device is
              permitted at a time.
            </p>
          </div>
          <div className="flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => void onRetryResolve()}
              className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
            >
              Re-activate This Device
            </button>
            <button
              type="button"
              onClick={() => void signOutDriverApp()}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Compliance / Status Blocked Screen
  if (blockedDriver && blockedReason) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col p-4 sm:p-6">
        <div className="max-w-md mx-auto w-full space-y-4 my-auto">
          <div className="bg-white border border-rose-200 rounded-2xl p-5 space-y-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-rose-700">
                    Access Blocked
                  </div>
                  <h1 className="text-lg font-bold text-slate-900">{blockedDriver.name}</h1>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void signOutDriverApp()}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 inline-flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>

            <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm font-semibold text-rose-900">
              {blockedReason}
            </div>

            {allBlockReasons.length > 1 && (
              <ul className="space-y-1.5 text-xs text-slate-700 bg-slate-50 rounded-xl p-3 border border-slate-200">
                {allBlockReasons.map((r, i) => (
                  <li key={`${r}_${i}`}>• {r}</li>
                ))}
              </ul>
            )}

            {uploadSuccess && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-800">
                {uploadSuccess}
              </div>
            )}
            {authError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
                {authError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-800"
              >
                <FileUp className="w-4 h-4" />
                Upload Renewed Document
              </button>
              <button
                type="button"
                onClick={() => void onRetryResolve()}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50"
              >
                Check Compliance Again
              </button>
            </div>
          </div>
        </div>

        {uploadOpen && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
            <form
              onSubmit={(e) => void handleRenewalUpload(e)}
              className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Upload Renewal Document</h2>
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  className="p-2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-3 text-sm">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Document Type
                  </label>
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  >
                    {[...DRIVER_MANDATORY_DOC_TYPES, 'Medical Fitness', 'Aadhaar Card'].map((dt) => (
                      <option key={dt} value={dt}>
                        {dt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Document No.
                    </label>
                    <input
                      type="text"
                      value={docNumber}
                      onChange={(e) => setDocNumber(e.target.value)}
                      placeholder="DL / Ref No."
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      New Expiry Date
                    </label>
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      required
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Photo or PDF
                  </label>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    required
                    onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                    className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 file:font-semibold"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={uploadingDoc || !docFile}
                className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold disabled:opacity-50"
              >
                {uploadingDoc ? 'Uploading...' : 'Submit to Compliance'}
              </button>
            </form>
          </div>
        )}
      </div>
    );
  }

  // Unauthenticated or Unmatched Driver Sign-In Screen
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-4 sm:p-6">
      <div className="max-w-md mx-auto w-full flex items-center justify-between pt-1">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center">
            <Truck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-slate-900">FleetOps Driver</div>
            <div className="text-[11px] text-slate-500">Trip &amp; Duty Companion</div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setQrOpen(true)}
            title="Show QR code to install on mobile"
            aria-label="Show QR code to install on mobile"
            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-teal-700 transition"
          >
            <QrCode className="w-4 h-4" />
          </button>
          <PWAInstallButton />
        </div>
      </div>

      <div className="max-w-md mx-auto w-full my-auto py-8">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Driver Sign In</h1>
            <p className="text-xs text-slate-600 mt-1">
              Sign in with your registered Gmail account
              {enablePhoneOtp ? ' or verified mobile number' : ''} to start duty and receive trips.
            </p>
          </div>

          {(lookupError || authError) && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 space-y-2">
              <p className="font-medium">{lookupError || authError}</p>
              {authEmailOrPhone && (
                <div className="flex items-center justify-between pt-1 border-t border-rose-200">
                  <span className="font-mono text-[11px]">{authEmailOrPhone}</span>
                  <button
                    type="button"
                    onClick={() => void signOutDriverApp()}
                    className="font-semibold underline text-rose-900"
                  >
                    Switch Account
                  </button>
                </div>
              )}
            </div>
          )}

          {enablePhoneOtp && (
            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setAuthTab('google')}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition ${
                  authTab === 'google' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Google Sign-In
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('phone')}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition inline-flex items-center justify-center gap-1.5 ${
                  authTab === 'phone' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Phone className="w-3.5 h-3.5" />
                Phone OTP
              </button>
            </div>
          )}

          {authTab === 'google' || !enablePhoneOtp ? (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void handleGoogleSignIn()}
              className="w-full min-h-[50px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 active:scale-[0.99] transition disabled:opacity-50"
            >
              {authBusy ? 'Signing in...' : 'Continue with Google'}
            </button>
          ) : !confirmResult ? (
            <form onSubmit={(e) => void handleSendOtp(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Registered Mobile Number
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  required
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="+91 98XXXXXXXX"
                  className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-base font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold disabled:opacity-50"
              >
                {authBusy ? 'Sending OTP...' : 'Send Login OTP'}
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Enter 6-Digit SMS OTP
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                    placeholder="123456"
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 pl-10 pr-3.5 text-base font-mono tracking-widest"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold disabled:opacity-50"
              >
                {authBusy ? 'Verifying...' : 'Verify & Sign In'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmResult(null);
                  setOtpInput('');
                }}
                className="w-full min-h-[40px] text-xs font-medium text-slate-600 underline"
              >
                Change phone number
              </button>
            </form>
          )}
          <div id="driver-phone-recaptcha" />
        </div>
      </div>

      <div className="max-w-md mx-auto w-full text-center text-[11px] text-slate-400 pb-2">
        One active device per driver · Works offline with auto-sync
      </div>

      <DriverAppQrModal open={qrOpen} onClose={() => setQrOpen(false)} hideOpenLink />
    </div>
  );
};
