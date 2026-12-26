import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  PlusSquare,
  QrCode,
  RotateCcw,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';

interface DriverAppQrModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional initial URL override; defaults to `${window.location.origin}/driver` */
  initialUrl?: string;
  /** Hide the "Open Driver App" link when already on /driver */
  hideOpenLink?: boolean;
}

function getDefaultDriverUrl(): string {
  if (typeof window === 'undefined') return '/driver';
  return `${window.location.origin}/driver`;
}

function isLocalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}

export const DriverAppQrModal: React.FC<DriverAppQrModalProps> = ({
  open,
  onClose,
  initialUrl,
  hideOpenLink = false,
}) => {
  const defaultUrl = initialUrl || getDefaultDriverUrl();
  const [targetUrl, setTargetUrl] = useState(defaultUrl);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setTargetUrl(initialUrl || getDefaultDriverUrl());
      setCopied(false);
    }
  }, [open, initialUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setQrDataUrl(null);
      setQrError('Enter a valid app URL to generate the QR code.');
      return;
    }

    let cancelled = false;
    setQrError(null);

    void (async () => {
      try {
        const QRCode = await import('qrcode');
        const dataUrl = await QRCode.toDataURL(trimmed, {
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 280,
          color: {
            dark: '#042f2e',
            light: '#ffffff',
          },
        });
        if (!cancelled) {
          setQrDataUrl(dataUrl);
        }
      } catch {
        if (!cancelled) {
          setQrDataUrl(null);
          setQrError('Could not generate QR code for this URL.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, targetUrl]);

  if (!open) return null;

  const trimmedUrl = targetUrl.trim();
  const showLocalWarning = trimmedUrl.length > 0 && isLocalUrl(trimmedUrl);

  const handleCopy = async () => {
    if (!trimmedUrl) return;
    try {
      await navigator.clipboard.writeText(trimmedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = 'fleetops-driver-app-qr.png';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Scan QR code to install Driver Mobile App"
    >
      <div
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-200/70">
              <QrCode className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Install Driver Mobile App
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Scan with a phone camera to open &amp; install
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
            aria-label="Close QR code modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* QR Card */}
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
            <div className="flex h-[248px] w-[248px] items-center justify-center rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="QR code for FleetOps Driver Mobile App"
                  className="h-full w-full object-contain"
                />
              ) : qrError ? (
                <p className="px-4 text-center text-xs text-rose-600">{qrError}</p>
              ) : (
                <div className="flex flex-col items-center gap-2 text-slate-400">
                  <Smartphone className="h-8 w-8 animate-pulse" />
                  <span className="text-xs">Generating QR…</span>
                </div>
              )}
            </div>
            <p className="mt-3 text-xs font-semibold text-slate-800">FleetOps Driver</p>
            <p className="text-[11px] text-slate-500 text-center">
              Point your Android or iPhone camera at this code
            </p>
          </div>

          {showLocalWarning && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              This is a local address (<span className="font-mono">localhost</span>). Paste your
              live app URL below so phones can open it.
            </div>
          )}

          {/* Editable URL */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="driver-qr-url-input"
                className="text-xs font-medium text-slate-700"
              >
                App link encoded in QR
              </label>
              {targetUrl !== defaultUrl && (
                <button
                  type="button"
                  onClick={() => setTargetUrl(defaultUrl)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:text-teal-900"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              )}
            </div>
            <input
              id="driver-qr-url-input"
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              placeholder="https://your-app-domain/driver"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            />
          </div>

          {/* Actions */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!trimmedUrl}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Link Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                  <span>Copy Link</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!qrDataUrl}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download QR</span>
            </button>
          </div>

          {/* Install Steps */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs text-slate-700">
            <p className="font-semibold text-slate-900">How to install after scanning</p>
            <div className="flex items-start gap-2.5">
              <Smartphone className="h-4 w-4 shrink-0 text-teal-600 mt-0.5" />
              <p>
                <span className="font-semibold text-slate-900">Android (Chrome):</span> Open the
                link, tap the menu (<strong>⋮</strong>), then tap{' '}
                <strong>Install app</strong> or <strong>Add to Home screen</strong>.
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <Share2 className="h-4 w-4 shrink-0 text-teal-600 mt-0.5" />
              <p>
                <span className="font-semibold text-slate-900">iPhone (Safari):</span> Open the
                link, tap <strong>Share</strong>, then tap{' '}
                <span className="inline-flex items-center gap-0.5 font-semibold text-slate-900">
                  <PlusSquare className="h-3.5 w-3.5 text-teal-600 inline" /> Add to Home Screen
                </span>
                .
              </p>
            </div>
            <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
              Drivers should allow Location permission when prompted so live trip tracking works
              during active duty.
            </p>
          </div>

          {!hideOpenLink && (
            <Link
              to="/driver"
              onClick={onClose}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 transition-colors"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open Driver App on this device</span>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
};
