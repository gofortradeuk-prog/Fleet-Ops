import React from 'react';
import { Navigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { AlertCircle, MapPin, ShieldCheck, Smartphone, Truck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export const LoginPage: React.FC = () => {
  const { userProfile, authReady, loading, authError, signInWithGoogle, clearAuthError } =
    useAuth();

  if (authReady && userProfile) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="relative flex min-h-screen flex-col justify-center overflow-hidden bg-gradient-to-br from-[#042f2e] via-[#0f3d3e] to-slate-900 px-4 py-12 sm:px-6 lg:px-8">
      {/* Subtle geometric Teal background accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-96 w-96 rounded-full bg-teal-500/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-24 h-96 w-96 rounded-full bg-teal-400/10 blur-3xl"
      />

      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="relative mx-auto w-full max-w-md"
      >
        {/* Brand lockup */}
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-500 text-[#042f2e] shadow-lg shadow-teal-950/40">
            <Truck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              FleetOps
            </h1>
            <p className="text-xs text-teal-200/80">
              Employee Transportation Management System
            </p>
          </div>
        </div>

        <div className="mt-7 rounded-2xl border border-teal-200/20 bg-white p-6 sm:p-8 shadow-2xl">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Sign in to your workspace
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Invite-only access via Google Workspace or Gmail. Only pre-authorized accounts can enter.
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div className="flex-1">
                <p className="font-medium">{authError}</p>
              </div>
              <button
                type="button"
                onClick={clearAuthError}
                className="text-xs font-medium text-red-700 hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={signInWithGoogle}
            className="mt-6 flex w-full items-center justify-center gap-3 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60 transition-all duration-150 shadow-sm hover:shadow"
          >
            <svg className="h-4 w-4 rounded-full bg-white p-0.5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.7-2.6C16.9 3.3 14.7 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-2H12z"
              />
            </svg>
            <span>{loading ? 'Signing in…' : 'Continue with Google'}</span>
          </button>

          <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-600">
            <a
              href="/driver"
              className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:text-teal-900 hover:underline"
            >
              <Smartphone className="h-3.5 w-3.5" />
              Driver Mobile App
            </a>
            <span className="inline-flex items-center gap-1 text-slate-400">
              <MapPin className="h-3.5 w-3.5" />
              Live GPS ready
            </span>
          </div>

          <div className="mt-4 rounded-lg bg-teal-50/70 p-3 text-xs text-teal-900/80">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
              <p className="leading-relaxed">
                First-time setup: if no administrator is registered yet, the first Google account to sign in becomes Super Admin.
              </p>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
