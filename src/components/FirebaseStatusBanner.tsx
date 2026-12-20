import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useRideContext } from '../context/RideContext';

interface FirebaseStatusBannerProps {
  hideActionError?: boolean;
}

export const FirebaseStatusBanner: React.FC<FirebaseStatusBannerProps> = ({
  hideActionError = false,
}) => {
  const { isFirebaseConfigured, firebaseInitError, actionError, clearActionError } = useRideContext();

  return (
    <div className="space-y-2">
      {(!isFirebaseConfigured || Boolean(firebaseInitError)) && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong>Demo Preview Mode:</strong>{' '}
              {firebaseInitError
                ? `Firebase config error (${firebaseInitError}). `
                : 'src/firebase.js mein abhi placeholder keys (YOUR_API_KEY, YOUR_PROJECT_ID) hain. '}
              Real multi-device sync aur Google login ke liye apna Firebase config paste karein — tab tak aap safely Rider aur Driver test kar sakte hain.
            </p>
          </div>
        </div>
      )}

      {!hideActionError && actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={clearActionError}
            aria-label="Dismiss error"
            className="inline-flex min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-lg text-rose-700 hover:bg-rose-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
};
