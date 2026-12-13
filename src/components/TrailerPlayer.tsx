import {
  Film,
  Maximize2,
  Minimize2,
  Play,
  Shield,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {TranslationBundle} from '../i18n/translations';
import {
  buildPrivacyYoutubeEmbedUrl,
  isSafeVideoUrl,
  isValidYoutubeKey,
} from '../services/movies';
import type {TrailerMode} from '../types/cinema';

interface TrailerPlayerProps {
  movieTitle: string;
  posterUrl?: string | null;
  youtubeKey?: string | null;
  previewVideoUrl?: string | null;
  trailerMode: TrailerMode;
  trailerMuted: boolean;
  autoStartOnOpen?: boolean;
  isOnline: boolean;
  t: TranslationBundle;
  onChangeMode: (mode: TrailerMode) => void;
  onToggleMuted: () => void;
  queueIndex?: number;
  queueTotal?: number;
  prevTitle?: string;
  nextTitle?: string;
  onPrevTrailer?: () => void;
  onNextTrailer?: () => void;
  isTheaterMode?: boolean;
  onToggleTheaterMode?: () => void;
}

export function TrailerPlayer({
  movieTitle,
  posterUrl,
  youtubeKey,
  previewVideoUrl,
  trailerMode,
  trailerMuted,
  autoStartOnOpen = false,
  isOnline,
  t,
  onChangeMode,
  onToggleMuted,
  queueIndex = -1,
  queueTotal = 0,
  prevTitle,
  nextTitle,
  onPrevTrailer,
  onNextTrailer,
  isTheaterMode = false,
  onToggleTheaterMode,
}: TrailerPlayerProps) {
  const [userClickedPlay, setUserClickedPlay] = useState(autoStartOnOpen);

  // Sync play intent whenever movie changes, quick-play intent changes, or playback mode switches
  useEffect(() => {
    setUserClickedPlay(autoStartOnOpen);
  }, [movieTitle, youtubeKey, previewVideoUrl, trailerMode, autoStartOnOpen]);

  const validYt = isValidYoutubeKey(youtubeKey) ? youtubeKey : null;
  const validDirectVideo = !validYt && isSafeVideoUrl(previewVideoUrl) ? previewVideoUrl : null;
  const hasActiveTrailer = Boolean(validYt || validDirectVideo);

  const shouldMountPlayer =
    hasActiveTrailer &&
    isOnline &&
    (trailerMode === 'auto' || (trailerMode === 'click' && userClickedPlay));

  const embedUrl =
    shouldMountPlayer && validYt
      ? buildPrivacyYoutubeEmbedUrl(validYt, {
          autoplay: true,
          muted: trailerMuted,
        })
      : null;

  const canSkipQueue = queueTotal > 1 && Boolean(onPrevTrailer && onNextTrailer);

  return (
    <div className="space-y-2.5">
      {/* Stage */}
      {trailerMode === 'off' ? (
        <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{t.showtimes.trailerDisabledNote}</span>
          </p>
          <button
            type="button"
            onClick={() => onChangeMode('click')}
            className="min-h-[40px] px-3.5 rounded-lg bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            {t.showtimes.trailerEnableBtn}
          </button>
        </div>
      ) : !hasActiveTrailer ? (
        <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] px-4 py-3.5 flex items-center gap-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
          <Film className="w-4 h-4 shrink-0" />
          <span>{t.showtimes.trailerUnavailable}</span>
        </div>
      ) : !isOnline ? (
        <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] px-4 py-3.5 flex items-center gap-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
          <WifiOff className="w-4 h-4 shrink-0 text-amber-500" />
          <span>{t.showtimes.trailerOfflineNote}</span>
        </div>
      ) : shouldMountPlayer ? (
        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black border border-black/15 dark:border-white/10">
          {embedUrl ? (
            <iframe
              src={embedUrl}
              title={`${movieTitle} trailer`}
              className="w-full h-full border-0"
              referrerPolicy="strict-origin-when-cross-origin"
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
            />
          ) : validDirectVideo ? (
            <video
              key={`${validDirectVideo}-${trailerMuted ? 'm' : 'u'}`}
              src={validDirectVideo}
              controls
              autoPlay
              muted={trailerMuted}
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          ) : null}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setUserClickedPlay(true)}
          className="group relative aspect-video w-full overflow-hidden rounded-xl bg-[#141418] border border-black/15 dark:border-white/10 flex items-center justify-center text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B]"
        >
          {posterUrl && (
            <img
              src={posterUrl}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-35 blur-[2px] scale-105 transition-transform duration-200 group-hover:scale-110"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/30" />

          <div className="relative z-10 flex flex-col items-center gap-2.5 px-4 text-center">
            <span className="w-14 h-14 rounded-full bg-[#C81E2B] group-hover:bg-[#B01824] text-white flex items-center justify-center shadow-lg transition-transform duration-150 group-hover:scale-105">
              <Play className="w-6 h-6 fill-current ml-0.5" />
            </span>
            <span className="text-sm font-semibold text-white">
              {t.showtimes.watchTrailerBtn}
            </span>
            <span className="text-[11px] text-white/75 max-w-xs leading-snug">
              {t.showtimes.trailerPrivacyNote}
            </span>
          </div>
        </button>
      )}

      {/* Minimal Trailer Control Strip: Playback Mode + Mute + Theater + Prev/Next */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-[#242429]">
          {(
            [
              {id: 'click', label: t.showtimes.trailerModeClick},
              {id: 'auto', label: t.showtimes.trailerModeAuto},
              {id: 'off', label: t.showtimes.trailerModeOff},
            ] as {id: TrailerMode; label: string}[]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeMode(opt.id)}
              className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                trailerMode === opt.id
                  ? 'bg-white dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                  : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {trailerMode !== 'off' && hasActiveTrailer && (
            <button
              type="button"
              onClick={onToggleMuted}
              aria-label={t.showtimes.trailerMutedLabel}
              title={t.showtimes.trailerMutedLabel}
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-[#F6F6F8] dark:bg-[#242429] text-[11px] font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {trailerMuted ? (
                <VolumeX className="w-4 h-4 text-[#C81E2B]" />
              ) : (
                <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              )}
              <span className="hidden lg:inline">
                {validYt ? t.showtimes.trailerPrivacyYoutube : t.showtimes.trailerPrivacyDirect}
              </span>
            </button>
          )}

          {onToggleTheaterMode && (
            <button
              type="button"
              onClick={onToggleTheaterMode}
              aria-pressed={isTheaterMode}
              title={isTheaterMode ? t.showtimes.theaterModeOn : t.showtimes.theaterModeOff}
              className={`hidden md:inline-flex min-h-[40px] px-2.5 rounded-lg text-[11px] font-medium items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isTheaterMode
                  ? 'bg-[#C81E2B]/12 text-[#B71C1C] dark:text-[#FF7A85]'
                  : 'bg-[#F6F6F8] dark:bg-[#242429] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
              }`}
            >
              {isTheaterMode ? (
                <Minimize2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isTheaterMode ? t.showtimes.theaterModeOn : t.showtimes.theaterModeOff}</span>
            </button>
          )}

          {canSkipQueue && (
            <div className="inline-flex items-center gap-1 bg-[#F6F6F8] dark:bg-[#242429] rounded-lg p-0.5">
              <button
                type="button"
                onClick={onPrevTrailer}
                aria-label={
                  prevTitle
                    ? `${t.showtimes.prevTrailerBtn}: ${prevTitle}`
                    : t.showtimes.prevTrailerBtn
                }
                title={
                  prevTitle
                    ? `${t.showtimes.prevTrailerBtn}: ${prevTitle}`
                    : t.showtimes.prevTrailerBtn
                }
                className="min-h-[38px] min-w-[38px] px-2 rounded-md text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              {queueIndex >= 0 && (
                <span className="px-1.5 text-[11px] font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                  {queueIndex + 1} / {queueTotal}
                </span>
              )}
              <button
                type="button"
                onClick={onNextTrailer}
                aria-label={
                  nextTitle
                    ? `${t.showtimes.nextTrailerBtn}: ${nextTitle}`
                    : t.showtimes.nextTrailerBtn
                }
                title={
                  nextTitle
                    ? `${t.showtimes.nextTrailerBtn}: ${nextTitle}`
                    : t.showtimes.nextTrailerBtn
                }
                className="min-h-[38px] min-w-[38px] px-2 rounded-md text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
