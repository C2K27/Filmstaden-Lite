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
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {TranslationBundle} from '../i18n/translations';
import {
  buildPrivacyYoutubeEmbedUrl,
  isSafeVideoUrl,
  isValidYoutubeKey,
} from '../services/movies';
import type {TrailerMode} from '../types/cinema';

const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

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
  const [sessionMuted, setSessionMuted] = useState<boolean>(() =>
    trailerMode === 'auto' ? true : trailerMuted,
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const validYt = isValidYoutubeKey(youtubeKey) ? youtubeKey : null;
  const validDirectVideo = !validYt && isSafeVideoUrl(previewVideoUrl) ? previewVideoUrl : null;
  const hasActiveTrailer = Boolean(validYt || validDirectVideo);

  const shouldMountPlayer =
    hasActiveTrailer &&
    isOnline &&
    (trailerMode === 'auto' || (trailerMode === 'click' && userClickedPlay));

  // Sync play intent and start muted on auto-play whenever movie changes so browsers never block playback
  useEffect(() => {
    setUserClickedPlay(autoStartOnOpen);
    setSessionMuted(trailerMode === 'auto' ? true : trailerMuted);
  }, [movieTitle, validYt, validDirectVideo, trailerMode, autoStartOnOpen]);

  // Keep local session mute synced when user toggles mute from settings or keyboard shortcut ('M')
  useEffect(() => {
    if (trailerMode !== 'auto') {
      setSessionMuted(trailerMuted);
    }
  }, [trailerMuted, trailerMode]);

  const sendYoutubeCommand = useCallback((func: 'mute' | 'unMute' | 'playVideo') => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({event: 'command', func, args: []}),
        YOUTUBE_EMBED_ORIGIN,
      );
    } catch {
      // Ignore cross-origin messaging errors before iframe finishes bootstrapping
    }
  }, []);

  // Build stable YouTube embed URL per video key (always starts muted when autoplaying so autoplay succeeds)
  // Toggling audio uses postMessage so the iframe never reloads back to 0:00
  const initialIframeMuted = trailerMode === 'auto' ? true : trailerMuted;
  const embedUrl = useMemo(() => {
    if (!shouldMountPlayer || !validYt) return null;
    return buildPrivacyYoutubeEmbedUrl(validYt, {
      autoplay: true,
      muted: initialIframeMuted,
      enableJsApi: true,
    });
    // Intentionally omit `sessionMuted` so unmuting does not reload the iframe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldMountPlayer, validYt, trailerMode]);

  // Imperatively play direct <video> streams with automatic muted fallback if browser blocks unmuted autoplay
  useEffect(() => {
    if (!shouldMountPlayer || !validDirectVideo) return;
    const video = videoRef.current;
    if (!video) return;

    video.muted = sessionMuted;
    const attemptPlay = async () => {
      try {
        await video.play();
      } catch {
        // Browser blocked unmuted autoplay: fall back to muted and start immediately
        video.muted = true;
        setSessionMuted(true);
        try {
          await video.play();
        } catch {
          // User can still tap native video controls
        }
      }
    };
    void attemptPlay();
    // Only trigger initial play sequence when source or mount state changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldMountPlayer, validDirectVideo]);

  // Sync mute state seamlessly in place for both YouTube embeds and direct video streams
  useEffect(() => {
    if (!shouldMountPlayer) return;
    if (validDirectVideo && videoRef.current) {
      videoRef.current.muted = sessionMuted;
      if (!sessionMuted && videoRef.current.paused) {
        void videoRef.current.play().catch(() => {});
      }
    } else if (validYt) {
      sendYoutubeCommand(sessionMuted ? 'mute' : 'unMute');
      if (!sessionMuted) {
        sendYoutubeCommand('playVideo');
      }
    }
  }, [sessionMuted, shouldMountPlayer, validDirectVideo, validYt, sendYoutubeCommand]);

  const handleToggleAudio = useCallback(() => {
    const nextMuted = !sessionMuted;
    setSessionMuted(nextMuted);

    // Apply immediately inside the user gesture so mobile browsers allow unmuting reliably
    if (validDirectVideo && videoRef.current) {
      videoRef.current.muted = nextMuted;
      if (!nextMuted) {
        void videoRef.current.play().catch(() => {});
      }
    } else if (validYt) {
      sendYoutubeCommand(nextMuted ? 'mute' : 'unMute');
      if (!nextMuted) {
        sendYoutubeCommand('playVideo');
      }
    }

    if (nextMuted !== trailerMuted) {
      onToggleMuted();
    }
  }, [sessionMuted, validDirectVideo, validYt, sendYoutubeCommand, trailerMuted, onToggleMuted]);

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
            onClick={() => onChangeMode('auto')}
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
              key={validYt || embedUrl}
              ref={iframeRef}
              src={embedUrl}
              title={`${movieTitle} trailer`}
              className="w-full h-full border-0"
              referrerPolicy="strict-origin-when-cross-origin"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
            />
          ) : validDirectVideo ? (
            <video
              key={validDirectVideo}
              ref={videoRef}
              src={validDirectVideo}
              controls
              autoPlay
              muted={sessionMuted}
              playsInline
              onVolumeChange={(e) => {
                const el = e.currentTarget;
                setSessionMuted(el.muted || el.volume === 0);
              }}
              className="w-full h-full object-contain bg-black"
            />
          ) : null}

          {sessionMuted && (
            <button
              type="button"
              onClick={handleToggleAudio}
              aria-label={t.showtimes.trailerUnmuteBtn}
              className="absolute top-3 left-3 z-10 min-h-[44px] px-3.5 rounded-xl bg-black/80 hover:bg-[#C81E2B] active:scale-[0.97] text-white backdrop-blur-xs border border-white/15 shadow-lg inline-flex items-center gap-2 text-xs font-semibold whitespace-nowrap transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
            >
              <VolumeX className="w-4 h-4 shrink-0 text-[#FF7A85]" />
              <span>{t.showtimes.trailerUnmuteBtn}</span>
            </button>
          )}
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
              {id: 'auto', label: t.showtimes.trailerModeAuto},
              {id: 'click', label: t.showtimes.trailerModeClick},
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
              onClick={handleToggleAudio}
              aria-label={sessionMuted ? t.showtimes.trailerUnmuteBtn : t.showtimes.trailerMuteBtn}
              title={sessionMuted ? t.showtimes.trailerUnmuteBtn : t.showtimes.trailerMuteBtn}
              className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-[#F6F6F8] dark:bg-[#242429] text-[11px] font-medium text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {sessionMuted ? (
                <VolumeX className="w-4 h-4 text-[#C81E2B]" />
              ) : (
                <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              )}
              <span>
                {sessionMuted ? t.showtimes.trailerUnmuteBtn : t.showtimes.trailerMuteBtn}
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
