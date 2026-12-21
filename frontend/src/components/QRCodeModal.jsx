import { useEffect, useRef, useState } from 'react';

function getFocusableElements(root) {
  if (!root) return [];
  const selectors = 'a[href],button:not([disabled]),textarea, input, select, [tabindex]:not([tabindex="-1"])';
  return Array.from(root.querySelectorAll(selectors)).filter((el) => el.offsetParent !== null);
}

// Only these origins may ever be encoded into a QR code. Anything else
// (including relative paths, javascript:, data:, or arbitrary hosts) is rejected.
const TRUSTED_QR_ORIGINS = (() => {
  const configured = typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_TRUSTED_VERIFICATION_ORIGINS
    : undefined;
  const list = typeof configured === 'string' && configured.trim()
    ? configured.split(',').map((o) => o.trim()).filter(Boolean)
    : [];
  if (typeof window !== 'undefined' && window.location && window.location.origin) {
    list.push(window.location.origin);
  }
  return Array.from(new Set(list));
})();

export function sanitizeVerificationUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  if (!TRUSTED_QR_ORIGINS.includes(parsed.origin)) return null;
  // Strip any fragment/credentials-like query params that should never be exported.
  parsed.hash = '';
  return parsed.toString();
}

export default function QRCodeModal({ url, onClose }) {
  const [failed, setFailed] = useState(false);
  const [safeUrl, setSafeUrl] = useState(null);
  const canvasRef = useRef(null);
  const overlayRef = useRef(null);
  const modalRef = useRef(null);

  const { onKeyDown } = useAccessibleDialog({
    dialogRef: modalRef,
    onClose,
    dismissible: true,
  });

  useEffect(() => {
    const validated = sanitizeVerificationUrl(url);
    setSafeUrl(validated);
    setFailed(!validated);
    if (!validated || !canvasRef.current) return undefined;

    let active = true;
    import('qrcode')
      .then(({ default: QRCode }) => {
        if (active && canvasRef.current) return QRCode.toCanvas(canvasRef.current, validated, { width: 256, margin: 2 });
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [url]);

  const handleDownload = () => {
    if (!safeUrl || !canvasRef.current) return;
    const link = document.createElement('a');
    link.download = 'vaccination-qr.png';
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  };

  return (
    <div
      onClick={(e) => e.target === overlayRef.current && onClose()}
      ref={overlayRef}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Vaccination QR Code"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        ref={modalRef}
        tabIndex={-1}
        style={{
          background: '#1e293b', borderRadius: 12, padding: '1.5rem',
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem',
        }}
      >
        <h3 style={{ color: '#e2e8f0', margin: 0 }}>Vaccination QR Code</h3>
        {failed && (
          <p role="alert">
            This verification link is not trusted or is malformed, so no QR code was generated.
          </p>
        )}
        <canvas ref={canvasRef} style={{ borderRadius: 8, display: failed ? 'none' : 'block' }} />
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            onClick={handleDownload}
            disabled={!safeUrl || failed}
            style={{ padding: '0.5rem 1.25rem', background: '#0ea5e9', color: '#fff', border: 'none', borderRadius: 8, cursor: (!safeUrl || failed) ? 'not-allowed' : 'pointer', opacity: (!safeUrl || failed) ? 0.5 : 1 }}
          >
            Download PNG
          </button>
          <button
            onClick={onClose}
            style={{ padding: '0.5rem 1.25rem', background: '#334155', color: '#e2e8f0', border: 'none', borderRadius: 8, cursor: 'pointer' }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
