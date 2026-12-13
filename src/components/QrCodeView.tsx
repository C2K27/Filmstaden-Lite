import {Eye, Shield} from 'lucide-react';
import {useEffect, useState} from 'react';
import {renderQrDataUrl} from '../services/vault';

interface QrCodeViewProps {
  payload: string;
  fallbackImageUrl?: string;
  size?: number;
  masked?: boolean;
  onReveal?: () => void;
  revealLabel?: string;
  alt: string;
  className?: string;
}

export function QrCodeView({
  payload,
  fallbackImageUrl,
  size = 220,
  masked = false,
  onReveal,
  revealLabel = 'Tap to reveal QR',
  alt,
  className = '',
}: QrCodeViewProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (!payload.trim()) {
      setQrDataUrl(null);
      return;
    }
    setFailed(false);
    renderQrDataUrl(payload.trim(), Math.max(size * 2, 320))
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [payload, size]);

  const imgSrc = !failed && qrDataUrl ? qrDataUrl : fallbackImageUrl || null;

  return (
    <div
      className={`relative overflow-hidden rounded-xl bg-white p-2.5 flex items-center justify-center select-none ${className}`}
      style={{width: size, height: size}}
    >
      {imgSrc ? (
        <img
          src={imgSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          className={`w-full h-full object-contain transition-[filter,opacity] duration-150 ${
            masked ? 'blur-md opacity-30' : 'blur-0 opacity-100'
          }`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center text-center text-zinc-500 p-2">
          <Shield className="w-6 h-6 mb-1.5 text-zinc-400" />
          <span className="text-[11px] font-mono break-all leading-tight">{payload || 'QR'}</span>
        </div>
      )}

      {masked && (
        <button
          type="button"
          onClick={onReveal}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-zinc-950/75 text-white px-3 text-center hover:bg-zinc-950/85 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B]"
        >
          <Eye className="w-5 h-5" />
          <span className="text-xs font-medium leading-snug">{revealLabel}</span>
        </button>
      )}
    </div>
  );
}
