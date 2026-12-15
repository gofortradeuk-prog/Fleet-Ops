import React from 'react';
import { Download, Share2, PlusSquare, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isStandalone, isIos, showIosGuide, setShowIosGuide, triggerInstall } = usePWAInstall();

  if (isStandalone) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void triggerInstall()}
        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 active:scale-[0.98] transition shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Install App
      </button>

      {showIosGuide && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Install FleetOps Driver App</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Add to your home screen for full-screen navigation, offline trips, and instant trip alerts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Close install instructions"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIos ? (
              <ol className="space-y-3 text-sm text-slate-800 bg-slate-50 rounded-xl p-4 border border-slate-200">
                <li className="flex items-center gap-2.5">
                  <Share2 className="w-5 h-5 text-indigo-600 shrink-0" />
                  <span>
                    1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <PlusSquare className="w-5 h-5 text-indigo-600 shrink-0" />
                  <span>
                    2. Scroll down and tap <strong>Add to Home Screen</strong>.
                  </span>
                </li>
              </ol>
            ) : (
              <div className="text-sm text-slate-700 bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-1.5">
                <p>
                  Open your browser menu (<strong>⋮</strong>) and tap{' '}
                  <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
