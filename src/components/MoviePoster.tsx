import {Film} from 'lucide-react';
import {useEffect, useState} from 'react';
import {sanitizeAllowedPosterUrl} from '../services/nativeEnrichment';

interface MoviePosterProps {
  src: string;
  title: string;
  accentTone?: string;
  className?: string;
}

export function MoviePoster({src, title, accentTone = '#2A2A32', className = ''}: MoviePosterProps) {
  const safeSrc = sanitizeAllowedPosterUrl(src);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [safeSrc]);

  if (hasError || !safeSrc) {
    return (
      <div
        className={`relative aspect-[3/4] overflow-hidden rounded-xl flex flex-col items-center justify-center p-3 text-center border border-black/10 dark:border-white/10 ${className}`}
        style={{
          background: `linear-gradient(155deg, ${accentTone} 0%, #141418 100%)`,
        }}
      >
        <Film className="w-6 h-6 text-white/60 mb-2" />
        <span className="text-xs font-semibold text-white/90 leading-snug line-clamp-3">
          {title}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`relative aspect-[3/4] overflow-hidden rounded-xl bg-zinc-200 dark:bg-zinc-900 border border-black/8 dark:border-white/8 ${className}`}
    >
      <img
        src={safeSrc}
        alt={title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className="w-full h-full object-cover"
      />
    </div>
  );
}
