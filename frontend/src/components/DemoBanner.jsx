import { useEffect, useState } from 'react';

const STORAGE_KEY = 'demo-banner-dismissed';

export default function DemoBanner() {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === 'true') {
        setDismissed(true);
      }
    } catch {
      // localStorage unavailable — keep banner visible
    }
  }, []);

  const handleDismiss = () => {
    try {
      window.localStorage.setItem(STORAGE_KEY, 'true');
    } catch {
      // ignore storage errors
    }
    setDismissed(true);
  };

  if (dismissed) {
    return (
      <div
        role="status"
        aria-label="Demo environment warning dismissed"
        className="bg-yellow-500 text-slate-900 text-center py-1 px-4 text-xs sticky top-0 z-50 shadow-md"
      >
        <span aria-hidden="true">⚠️</span> Demo mode active — Stellar Testnet · simulated records · weekly data reset · no real medical data
      </div>
    );
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-atomic="true"
      className="bg-yellow-500 text-slate-900 text-center py-2 px-4 font-bold text-sm sticky top-0 z-50 shadow-md flex flex-wrap items-center justify-center gap-x-3 gap-y-1"
    >
      <span>
        <span aria-hidden="true">⚠️</span> PUBLIC DEMO ENVIRONMENT — Connected to{' '}
        <strong>Stellar Testnet</strong>. Records are <strong>simulated</strong> and the database is{' '}
        <strong>wiped weekly</strong>. <strong>Do not enter real medical data.</strong>
      </span>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss demo environment warning"
        className="ml-2 rounded border border-slate-900/40 bg-yellow-400 px-2 py-0.5 text-xs font-semibold hover:bg-yellow-300 focus:outline-none focus:ring-2 focus:ring-slate-900"
      >
        Dismiss
      </button>
    </div>
  );
}