import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FileUp,
  Flashlight,
  FlashlightOff,
  Pencil,
  QrCode,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  X,
  Zap,
} from 'lucide-react';
import {type FormEvent, useCallback, useEffect, useRef, useState} from 'react';
import {toLocalISODate, type TranslationBundle} from '../i18n/translations';
import {
  type CameraDeviceInfo,
  type CameraErrorCode,
  classifyCameraError,
  createNativeQrDetector,
  detectQrFromVideoFrame,
  findDuplicateTicketByQr,
  getNextRoundedShowtime,
  getTrackTorchSupport,
  listVideoInputDevices,
  openCameraStream,
  type ParsedQrTicketData,
  parseScannedTicketPayload,
  setTrackTorch,
} from '../services/qrScanner';
import type {ResolvedLanguage, StoredTicket, Theater} from '../types/cinema';
import {QrCodeView} from './QrCodeView';

interface LiveQrScannerModalProps {
  open: boolean;
  tickets: StoredTicket[];
  theaters: Theater[];
  defaultTheater: Theater | null;
  lang: ResolvedLanguage;
  t: TranslationBundle;
  onClose: () => void;
  onImportTicket: (ticket: StoredTicket) => void;
  onEditTicket: (ticket: StoredTicket) => void;
  onOpenPass: (ticket: StoredTicket) => void;
  onSwitchToFileImport: () => void;
}

type ScannerPhase = 'starting' | 'scanning' | 'saved' | 'review' | 'duplicate' | 'error';

export function LiveQrScannerModal({
  open,
  tickets,
  theaters,
  defaultTheater,
  lang,
  t,
  onClose,
  onImportTicket,
  onEditTicket,
  onOpenPass,
  onSwitchToFileImport,
}: LiveQrScannerModalProps) {
  const [phase, setPhase] = useState<ScannerPhase>('starting');
  const [instantSave, setInstantSave] = useState(true);
  const [errorCode, setErrorCode] = useState<CameraErrorCode | null>(null);

  const [cameras, setCameras] = useState<CameraDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | undefined>(undefined);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [sessionCount, setSessionCount] = useState(0);
  const [lastSavedTicket, setLastSavedTicket] = useState<StoredTicket | null>(null);
  const [duplicateTicket, setDuplicateTicket] = useState<StoredTicket | null>(null);
  const [capturedData, setCapturedData] = useState<ParsedQrTicketData | null>(null);

  // Review form fields (when Instant Save is off)
  const [movieTitle, setMovieTitle] = useState('');
  const [theaterName, setTheaterName] = useState('');
  const [cityLabel, setCityLabel] = useState('');
  const [hall, setHall] = useState('1');
  const [row, setRow] = useState('');
  const [seat, setSeat] = useState('');
  const [dateISO, setDateISO] = useState(() => toLocalISODate(new Date()));
  const [time, setTime] = useState(() => getNextRoundedShowtime());

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const scanningLockRef = useRef(false);
  const mountedRef = useRef(false);

  // Keep latest props available inside async scan callbacks without restarting camera
  const ticketsRef = useRef(tickets);
  ticketsRef.current = tickets;
  const instantSaveRef = useRef(instantSave);
  instantSaveRef.current = instantSave;

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    scanningLockRef.current = false;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const buildTicketFromParsed = useCallback(
    (parsed: ParsedQrTicketData): StoredTicket => {
      const fallbackTheater = defaultTheater?.name || t.tickets.liveScannerDefaultTheater;
      const fallbackCity = defaultTheater ? defaultTheater.cityName[lang] : '';
      return {
        id: `tk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        movieTitle: parsed.movieTitle || t.tickets.liveScannerDefaultMovie,
        theaterName: parsed.theaterName || fallbackTheater,
        cityLabel: parsed.cityLabel || (parsed.theaterName ? '' : fallbackCity),
        hall: parsed.hall || '1',
        row: parsed.row || '-',
        seat: parsed.seat || '-',
        dateISO: parsed.dateISO || toLocalISODate(new Date()),
        time: parsed.time || getNextRoundedShowtime(),
        bookingRef: parsed.bookingRef,
        qrPayload: parsed.qrPayload,
        source: 'camera',
        createdAt: Date.now(),
      };
    },
    [defaultTheater, lang, t.tickets.liveScannerDefaultMovie, t.tickets.liveScannerDefaultTheater]
  );

  const populateReviewForm = useCallback(
    (parsed: ParsedQrTicketData) => {
      setMovieTitle(parsed.movieTitle || '');
      setTheaterName(parsed.theaterName || defaultTheater?.name || '');
      setCityLabel(parsed.cityLabel || (parsed.theaterName ? '' : defaultTheater?.cityName[lang] || ''));
      setHall(parsed.hall || '1');
      setRow(parsed.row || '');
      setSeat(parsed.seat || '');
      setDateISO(parsed.dateISO || toLocalISODate(new Date()));
      setTime(parsed.time || getNextRoundedShowtime());
    },
    [defaultTheater, lang]
  );

  const handleQrDetected = useCallback(
    (rawPayload: string) => {
      if (scanningLockRef.current) return;
      scanningLockRef.current = true;

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(60);
      }

      const parsed = parseScannedTicketPayload(rawPayload, theaters, lang);
      setCapturedData(parsed);

      const existing = findDuplicateTicketByQr(ticketsRef.current, parsed.qrPayload);
      if (existing) {
        stopCamera();
        setDuplicateTicket(existing);
        setPhase('duplicate');
        return;
      }

      if (instantSaveRef.current) {
        stopCamera();
        const ticket = buildTicketFromParsed(parsed);
        onImportTicket(ticket);
        setLastSavedTicket(ticket);
        setSessionCount((c) => c + 1);
        setPhase('saved');
      } else {
        stopCamera();
        populateReviewForm(parsed);
        setPhase('review');
      }
    },
    [buildTicketFromParsed, lang, onImportTicket, populateReviewForm, stopCamera, theaters]
  );

  const startScanner = useCallback(
    async (preferredDeviceId?: string) => {
      stopCamera();
      setErrorCode(null);
      setDuplicateTicket(null);
      setCapturedData(null);
      setPhase('starting');

      try {
        const stream = await openCameraStream(preferredDeviceId);
        if (!mountedRef.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        streamRef.current = stream;
        const activeTrack = stream.getVideoTracks()[0];
        const trackDeviceId = activeTrack?.getSettings?.().deviceId;
        if (trackDeviceId) {
          setActiveDeviceId(trackDeviceId);
        }
        setTorchSupported(getTrackTorchSupport(stream));

        const deviceList = await listVideoInputDevices();
        if (mountedRef.current) {
          setCameras(deviceList);
        }

        const nativeDetector = await createNativeQrDetector();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', {willReadFrequently: true});

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        if (!mountedRef.current || !streamRef.current) return;
        setPhase('scanning');

        const scanTick = async () => {
          if (!mountedRef.current || !streamRef.current || scanningLockRef.current) return;
          const video = videoRef.current;
          if (video) {
            const payload = await detectQrFromVideoFrame(video, canvas, ctx, nativeDetector);
            if (payload && mountedRef.current && !scanningLockRef.current) {
              handleQrDetected(payload);
              return;
            }
          }
          if (mountedRef.current && streamRef.current && !scanningLockRef.current) {
            scanTimerRef.current = window.setTimeout(scanTick, 110);
          }
        };

        scanTimerRef.current = window.setTimeout(scanTick, 180);
      } catch (err) {
        if (!mountedRef.current) return;
        stopCamera();
        setErrorCode(classifyCameraError(err));
        setPhase('error');
      }
    },
    [handleQrDetected, stopCamera]
  );

  useEffect(() => {
    mountedRef.current = open;
    if (!open) {
      stopCamera();
      return;
    }

    setSessionCount(0);
    setLastSavedTicket(null);
    startScanner();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCamera();
        onClose();
      }
    };
    const handleVisibility = () => {
      if (document.hidden) {
        stopCamera();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('visibilitychange', handleVisibility);
      stopCamera();
    };
  }, [open, onClose, startScanner, stopCamera]);

  if (!open) return null;

  const handleToggleTorch = async () => {
    const next = !torchOn;
    const ok = await setTrackTorch(streamRef.current, next);
    if (ok) setTorchOn(next);
  };

  const handleSwitchCamera = () => {
    if (cameras.length < 2) return;
    const currentIdx = cameras.findIndex((c) => c.deviceId === activeDeviceId);
    const nextCam = cameras[(currentIdx + 1) % cameras.length];
    if (nextCam) {
      setActiveDeviceId(nextCam.deviceId);
      startScanner(nextCam.deviceId);
    }
  };

  const handleSaveReviewForm = (e: FormEvent) => {
    e.preventDefault();
    if (!capturedData) return;

    const selectedTheater = theaters.find((th) => th.name === theaterName.trim());
    const ticket: StoredTicket = {
      id: `tk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      movieTitle: movieTitle.trim() || t.tickets.liveScannerDefaultMovie,
      theaterName: theaterName.trim() || defaultTheater?.name || t.tickets.liveScannerDefaultTheater,
      cityLabel: selectedTheater ? selectedTheater.cityName[lang] : cityLabel.trim(),
      hall: hall.trim() || '1',
      row: row.trim() || '-',
      seat: seat.trim() || '-',
      dateISO: dateISO || toLocalISODate(new Date()),
      time: time || getNextRoundedShowtime(),
      bookingRef: capturedData.bookingRef,
      qrPayload: capturedData.qrPayload,
      source: 'camera',
      createdAt: Date.now(),
    };

    onImportTicket(ticket);
    setLastSavedTicket(ticket);
    setSessionCount((c) => c + 1);
    setPhase('saved');
  };

  const handleSaveDuplicateAnyway = () => {
    if (!capturedData) return;
    const ticket = buildTicketFromParsed(capturedData);
    onImportTicket(ticket);
    setLastSavedTicket(ticket);
    setDuplicateTicket(null);
    setSessionCount((c) => c + 1);
    setPhase('saved');
  };

  const getErrorMessage = (code: CameraErrorCode | null): string => {
    switch (code) {
      case 'permission_denied':
        return t.tickets.cameraErrorPermission;
      case 'no_camera':
        return t.tickets.cameraErrorNoCamera;
      case 'camera_in_use':
        return t.tickets.cameraErrorBusy;
      case 'insecure_context':
        return t.tickets.cameraErrorInsecure;
      case 'unsupported':
        return t.tickets.cameraErrorUnsupported;
      default:
        return t.tickets.cameraErrorDenied;
    }
  };

  const isLiveViewVisible = phase === 'starting' || phase === 'scanning';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/75 backdrop-blur-sm p-0 md:p-4"
      onClick={() => {
        stopCamera();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.tickets.liveScannerTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-full md:max-w-xl max-h-[88dvh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#1B1B1F] border-t md:border border-black/10 dark:border-white/10 p-4 sm:p-6 sheet-pb-safe md:pb-6 space-y-3.5 sm:space-y-4"
      >
        <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto md:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className="text-lg font-bold text-[#141417] dark:text-[#F5F5F7]">
              {t.tickets.liveScannerTitle}
            </h2>
            <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
              {t.tickets.liveScannerSub}
              {sessionCount > 0 && (
                <>
                  {' '}
                  <span aria-hidden="true">·</span>{' '}
                  <span className="font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                    {sessionCount} {t.tickets.liveScannerBatchCount}
                  </span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label={t.settings.closeBtn}
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[#71717A] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Instant Save Mode Switch */}
        <div className="flex items-center justify-between gap-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-[#141417] dark:text-[#F5F5F7]">
            <Zap
              className={`w-4 h-4 shrink-0 ${
                instantSave ? 'text-[#C81E2B] dark:text-[#FF7A85]' : 'text-[#71717A]'
              }`}
            />
            <span>
              {instantSave ? t.tickets.liveScannerInstantOn : t.tickets.liveScannerInstantOff}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={instantSave}
            aria-label={t.tickets.liveScannerInstantOn}
            onClick={() => setInstantSave((v) => !v)}
            className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${
              instantSave ? 'bg-[#C81E2B]' : 'bg-zinc-300 dark:bg-zinc-700'
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white transition-transform ${
                instantSave ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Live Camera Viewfinder */}
        {isLiveViewVisible && (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-2xl bg-black aspect-[4/3] sm:aspect-[16/11]">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="w-full h-full object-cover"
              />

              {/* Top Camera Action Scrim */}
              <div className="absolute inset-x-0 top-0 p-3 flex items-center justify-end gap-2 bg-gradient-to-b from-black/70 via-black/30 to-transparent">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    aria-label={torchOn ? t.tickets.liveScannerTorchOn : t.tickets.liveScannerTorchOff}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap ${
                      torchOn
                        ? 'bg-amber-400 text-[#111113]'
                        : 'bg-black/55 text-white hover:bg-black/75'
                    }`}
                  >
                    {torchOn ? (
                      <FlashlightOff className="w-4 h-4 shrink-0" />
                    ) : (
                      <Flashlight className="w-4 h-4 shrink-0" />
                    )}
                    <span>{torchOn ? t.tickets.liveScannerTorchOn : t.tickets.liveScannerTorchOff}</span>
                  </button>
                )}

                {cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    aria-label={t.tickets.liveScannerSwitchCamera}
                    className="min-h-[44px] px-3 rounded-xl bg-black/55 hover:bg-black/75 text-white text-xs font-medium inline-flex items-center gap-1.5 backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <SwitchCamera className="w-4 h-4 shrink-0" />
                    <span>{t.tickets.liveScannerSwitchCamera}</span>
                  </button>
                )}
              </div>

              {/* Target Reticle Frame */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative w-52 h-52 sm:w-56 sm:h-56 shadow-[0_0_0_999px_rgba(0,0,0,0.48)] rounded-2xl">
                  {/* Corner Brackets */}
                  <span className="absolute top-0 left-0 w-7 h-7 border-t-[3px] border-l-[3px] border-white rounded-tl-xl" />
                  <span className="absolute top-0 right-0 w-7 h-7 border-t-[3px] border-r-[3px] border-white rounded-tr-xl" />
                  <span className="absolute bottom-0 left-0 w-7 h-7 border-b-[3px] border-l-[3px] border-white rounded-bl-xl" />
                  <span className="absolute bottom-0 right-0 w-7 h-7 border-b-[3px] border-r-[3px] border-white rounded-br-xl" />

                  {/* Smooth compositor scan line */}
                  {phase === 'scanning' && (
                    <div className="absolute inset-x-3 top-3 bottom-3 overflow-hidden">
                      <div className="h-0.5 w-full bg-gradient-to-r from-transparent via-[#FF4D5A] to-transparent animate-qr-scan" />
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom Caption Scrim */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 px-4 py-3 bg-gradient-to-t from-black/80 via-black/45 to-transparent text-center">
                <p className="text-xs font-medium text-white">
                  {phase === 'starting'
                    ? t.tickets.liveScannerStarting
                    : t.tickets.liveScannerScanning}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                {t.tickets.cameraPermissionNote}
              </p>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onSwitchToFileImport();
                }}
                className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileUp className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerImportPhoto}</span>
              </button>
            </div>
          </div>
        )}

        {/* Saved Immediately Confirmation State */}
        {phase === 'saved' && lastSavedTicket && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F6F6F8] dark:bg-[#242429] p-4 sm:p-5 flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{t.tickets.liveScannerSavedTitle}</span>
                </div>

                <div>
                  <h3 className="text-base font-bold text-[#141417] dark:text-[#F5F5F7] leading-snug">
                    {lastSavedTicket.movieTitle}
                  </h3>
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                    {lastSavedTicket.theaterName}
                    {lastSavedTicket.cityLabel ? `, ${lastSavedTicket.cityLabel}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-[#27272A] dark:text-[#D4D4D8]">
                  <span>{lastSavedTicket.dateISO}</span>
                  <span aria-hidden="true" className="text-[#71717A]">
                    ·
                  </span>
                  <span>{lastSavedTicket.time}</span>
                  <span aria-hidden="true" className="text-[#71717A]">
                    ·
                  </span>
                  <span>
                    {t.tickets.hallLabel} {lastSavedTicket.hall}
                  </span>
                  {lastSavedTicket.row !== '-' && (
                    <>
                      <span aria-hidden="true" className="text-[#71717A]">
                        ·
                      </span>
                      <span>
                        {t.tickets.rowLabel} {lastSavedTicket.row}
                      </span>
                    </>
                  )}
                  {lastSavedTicket.seat !== '-' && (
                    <>
                      <span aria-hidden="true" className="text-[#71717A]">
                        ·
                      </span>
                      <span>
                        {t.tickets.seatLabel} {lastSavedTicket.seat}
                      </span>
                    </>
                  )}
                </div>

                <p className="text-xs font-mono text-[#52525B] dark:text-[#A1A1AA] break-all">
                  {t.tickets.bookingRefLabel}: {lastSavedTicket.bookingRef}
                </p>
              </div>

              <div className="shrink-0">
                <QrCodeView
                  payload={lastSavedTicket.qrPayload}
                  size={88}
                  alt={lastSavedTicket.movieTitle}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => startScanner(activeDeviceId)}
                className="min-h-[46px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerScanNext}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                  onEditTicket(lastSavedTicket);
                }}
                className="min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Pencil className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerEditDetails}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                  onOpenPass(lastSavedTicket);
                }}
                className="min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <QrCode className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerOpenPass}</span>
              </button>
            </div>
          </div>
        )}

        {/* Review Before Saving Form */}
        {phase === 'review' && capturedData && (
          <form onSubmit={handleSaveReviewForm} className="space-y-4">
            <div className="rounded-2xl bg-[#F6F6F8] dark:bg-[#242429] p-4 flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{t.tickets.liveScannerCapturedTitle}</span>
                </p>
                <p className="text-xs font-mono text-[#141417] dark:text-[#F5F5F7] break-all">
                  {capturedData.bookingRef}
                </p>
                {capturedData.hasStructuredMetadata && (
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {t.tickets.liveScannerParsedNote}
                  </p>
                )}
              </div>
              <div className="shrink-0">
                <QrCodeView payload={capturedData.qrPayload} size={76} alt={capturedData.bookingRef} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                  {t.tickets.fieldMovie}
                </span>
                <input
                  type="text"
                  value={movieTitle}
                  onChange={(e) => setMovieTitle(e.target.value)}
                  placeholder={t.tickets.liveScannerDefaultMovie}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                  {t.tickets.fieldTheater}
                </span>
                <input
                  type="text"
                  list="fslite-verified-theaters"
                  value={theaterName}
                  onChange={(e) => setTheaterName(e.target.value)}
                  placeholder={t.tickets.fieldTheaterPlaceholder}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                />
                <datalist id="fslite-verified-theaters">
                  {theaters.map((th) => (
                    <option key={th.id} value={th.name} />
                  ))}
                </datalist>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                  {t.tickets.fieldDate}
                </span>
                <input
                  type="date"
                  value={dateISO}
                  onChange={(e) => setDateISO(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                  {t.tickets.fieldTime}
                </span>
                <input
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                />
              </label>

              <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                    {t.tickets.fieldHall}
                  </span>
                  <input
                    type="text"
                    value={hall}
                    onChange={(e) => setHall(e.target.value)}
                    placeholder="1"
                    className="w-full h-11 px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                    {t.tickets.fieldRow}
                  </span>
                  <input
                    type="text"
                    value={row}
                    onChange={(e) => setRow(e.target.value)}
                    placeholder="6"
                    className="w-full h-11 px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                    {t.tickets.fieldSeat}
                  </span>
                  <input
                    type="text"
                    value={seat}
                    onChange={(e) => setSeat(e.target.value)}
                    placeholder="14"
                    className="w-full h-11 px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => startScanner(activeDeviceId)}
                className="min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerScanNext}</span>
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[46px] px-5 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                {t.tickets.liveScannerSaveNow}
              </button>
            </div>
          </form>
        )}

        {/* Duplicate QR Guard */}
        {phase === 'duplicate' && duplicateTicket && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4 space-y-2">
              <p className="inline-flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerDuplicateTitle}</span>
              </p>
              <p className="text-xs text-[#141417] dark:text-[#F5F5F7]">
                {duplicateTicket.movieTitle} · {duplicateTicket.theaterName} ·{' '}
                <span className="font-mono tabular-nums">
                  {duplicateTicket.dateISO} {duplicateTicket.time}
                </span>
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                  onOpenPass(duplicateTicket);
                }}
                className="min-h-[46px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <QrCode className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerOpenExisting}</span>
              </button>

              <button
                type="button"
                onClick={() => startScanner(activeDeviceId)}
                className="min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerScanNext}</span>
              </button>

              <button
                type="button"
                onClick={handleSaveDuplicateAnyway}
                className="min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>{t.tickets.liveScannerSaveAnyway}</span>
              </button>
            </div>
          </div>
        )}

        {/* Camera Permission / Device Error Fallback */}
        {phase === 'error' && (
          <div className="rounded-2xl bg-[#F6F6F8] dark:bg-[#242429] p-5 text-center space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-red-500/12 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" />
            </div>
            <p className="text-sm text-[#141417] dark:text-[#F5F5F7] max-w-sm mx-auto leading-relaxed">
              {getErrorMessage(errorCode)}
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => startScanner(activeDeviceId)}
                className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerRetry}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onSwitchToFileImport();
                }}
                className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <FileUp className="w-4 h-4 shrink-0" />
                <span>{t.tickets.liveScannerImportPhoto}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
