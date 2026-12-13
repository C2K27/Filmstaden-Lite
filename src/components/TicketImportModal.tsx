import jsQR from 'jsqr';
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  FileUp,
  QrCode,
  X,
} from 'lucide-react';
import {type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState} from 'react';
import {toLocalISODate, type TranslationBundle} from '../i18n/translations';
import {parsePkPassFile} from '../services/pkpass';
import {processUploadedTicketImage} from '../services/vault';
import type {StoredTicket} from '../types/cinema';

export interface TicketImportPrefill {
  movieTitle?: string;
  theaterName?: string;
  cityLabel?: string;
  hall?: string;
  dateISO?: string;
  time?: string;
}

export type TicketImportMode = 'qr_image' | 'camera' | 'manual';

interface TicketImportModalProps {
  open: boolean;
  initialMode?: TicketImportMode;
  editingTicket?: StoredTicket | null;
  prefill?: TicketImportPrefill | null;
  t: TranslationBundle;
  onClose: () => void;
  onSave: (ticket: StoredTicket, isEdit: boolean) => void;
}

export function TicketImportModal({
  open,
  initialMode = 'qr_image',
  editingTicket = null,
  prefill,
  t,
  onClose,
  onSave,
}: TicketImportModalProps) {
  const [mode, setMode] = useState<TicketImportMode>('qr_image');
  const [movieTitle, setMovieTitle] = useState('');
  const [theaterName, setTheaterName] = useState('');
  const [cityLabel, setCityLabel] = useState('');
  const [hall, setHall] = useState('1');
  const [row, setRow] = useState('');
  const [seat, setSeat] = useState('');
  const [dateISO, setDateISO] = useState(() => toLocalISODate(new Date()));
  const [time, setTime] = useState('19:00');
  const [bookingRef, setBookingRef] = useState('');
  const [qrImageDataUrl, setQrImageDataUrl] = useState<string | undefined>(undefined);
  const [detectedSource, setDetectedSource] = useState<StoredTicket['source']>('manual');
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  // On-demand camera state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    setStatusMessage(null);
    setValidationError(null);
    setCameraError(null);

    if (editingTicket) {
      setMode('manual');
      setMovieTitle(editingTicket.movieTitle);
      setTheaterName(editingTicket.theaterName);
      setCityLabel(editingTicket.cityLabel);
      setHall(editingTicket.hall);
      setRow(editingTicket.row === '-' ? '' : editingTicket.row);
      setSeat(editingTicket.seat === '-' ? '' : editingTicket.seat);
      setDateISO(editingTicket.dateISO);
      setTime(editingTicket.time);
      setBookingRef(editingTicket.qrPayload || editingTicket.bookingRef);
      setQrImageDataUrl(editingTicket.qrImageDataUrl);
      setDetectedSource(editingTicket.source);
    } else {
      setMode(prefill?.movieTitle ? 'manual' : initialMode);
      setMovieTitle(prefill?.movieTitle || '');
      setTheaterName(prefill?.theaterName || '');
      setCityLabel(prefill?.cityLabel || '');
      setHall(prefill?.hall || '1');
      setRow('');
      setSeat('');
      setDateISO(prefill?.dateISO || toLocalISODate(new Date()));
      setTime(prefill?.time || '19:00');
      setBookingRef('');
      setQrImageDataUrl(undefined);
      setDetectedSource('manual');
    }
  }, [open, editingTicket, prefill, initialMode, stopCamera]);

  useEffect(() => {
    if (mode !== 'camera') {
      stopCamera();
    }
  }, [mode, stopCamera]);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCameraScanner = async () => {
    setCameraError(null);
    setStatusMessage(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(t.tickets.cameraErrorDenied);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: {ideal: 'environment'}},
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', {willReadFrequently: true});

      const scanFrame = () => {
        const video = videoRef.current;
        if (!streamRef.current) return;

        if (video && video.readyState >= video.HAVE_ENOUGH_DATA && ctx) {
          const w = Math.min(video.videoWidth || 640, 640);
          const h = Math.round(w * ((video.videoHeight || 480) / (video.videoWidth || 640)));
          canvas.width = w;
          canvas.height = h;
          ctx.drawImage(video, 0, 0, w, h);
          const frame = ctx.getImageData(0, 0, w, h);
          const code = jsQR(frame.data, w, h, {inversionAttempts: 'dontInvert'});
          if (code?.data?.trim()) {
            setBookingRef(code.data.trim());
            setDetectedSource('camera');
            setStatusMessage({tone: 'success', text: t.tickets.cameraDetected});
            stopCamera();
            return;
          }
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };

      requestAnimationFrame(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.play().catch(() => {});
          rafRef.current = requestAnimationFrame(scanFrame);
        }
      });
    } catch {
      stopCamera();
      setCameraError(t.tickets.cameraErrorDenied);
    }
  };

  if (!open) return null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProcessing(true);
    setValidationError(null);
    setStatusMessage(null);

    const isPkPass =
      file.name.toLowerCase().endsWith('.pkpass') ||
      file.type === 'application/vnd.apple.pkpass';

    try {
      if (isPkPass) {
        const parsed = await parsePkPassFile(file);
        if (parsed.movieTitle) setMovieTitle(parsed.movieTitle);
        if (parsed.theaterName) setTheaterName(parsed.theaterName);
        if (parsed.hall) setHall(parsed.hall);
        if (parsed.row) setRow(parsed.row);
        if (parsed.seat) setSeat(parsed.seat);
        if (parsed.dateISO) setDateISO(parsed.dateISO);
        if (parsed.time) setTime(parsed.time);
        if (parsed.qrPayload || parsed.bookingRef) {
          setBookingRef(parsed.qrPayload || parsed.bookingRef || '');
        }
        setQrImageDataUrl(undefined);
        setDetectedSource('pkpass');
        setStatusMessage({tone: 'success', text: t.tickets.pkpassSuccess});
      } else {
        const result = await processUploadedTicketImage(file);
        setQrImageDataUrl(result.compressedDataUrl);
        setDetectedSource('qr_image');
        if (result.decodedPayload) {
          setBookingRef(result.decodedPayload);
          setStatusMessage({tone: 'success', text: t.tickets.qrDecodedSuccess});
        } else {
          setStatusMessage({tone: 'warning', text: t.tickets.qrDecodedFallback});
        }
      }
    } catch {
      setStatusMessage({
        tone: 'error',
        text: isPkPass ? t.tickets.pkpassError : t.tickets.qrDecodeError,
      });
    } finally {
      setProcessing(false);
      e.target.value = '';
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmedMovie = movieTitle.trim();
    const trimmedTheater = theaterName.trim();
    const trimmedRef = bookingRef.trim();

    if (!trimmedMovie || !trimmedTheater || (!trimmedRef && !qrImageDataUrl)) {
      setValidationError(t.tickets.validationRequired);
      return;
    }

    stopCamera();

    const savedTicket: StoredTicket = {
      id: editingTicket?.id || `tk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      movieTitle: trimmedMovie,
      theaterName: trimmedTheater,
      cityLabel: cityLabel.trim(),
      hall: hall.trim() || '1',
      row: row.trim() || '-',
      seat: seat.trim() || '-',
      dateISO: dateISO || toLocalISODate(new Date()),
      time: time || '19:00',
      bookingRef: trimmedRef || editingTicket?.bookingRef || 'LOCAL-QR-IMG',
      qrPayload: trimmedRef,
      qrImageDataUrl,
      source: editingTicket ? editingTicket.source : detectedSource,
      createdAt: editingTicket?.createdAt || Date.now(),
    };

    onSave(savedTicket, Boolean(editingTicket));
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/65 backdrop-blur-sm p-0 md:p-4"
      onClick={() => {
        stopCamera();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingTicket ? t.tickets.modalEditTitle : t.tickets.modalTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-full md:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#1B1B1F] border-t md:border border-black/10 dark:border-white/10 p-5 sm:p-6 space-y-5"
      >
        <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto md:hidden" />

        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-[#141417] dark:text-[#F5F5F7]">
            {editingTicket ? t.tickets.modalEditTitle : t.tickets.modalTitle}
          </h2>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label={t.tickets.cancelBtn}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[#71717A] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-Mode Segmented Control */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/[0.05] dark:bg-[#242429]">
          <button
            type="button"
            onClick={() => setMode('qr_image')}
            className={`min-h-[42px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              mode === 'qr_image'
                ? 'bg-white dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                : 'text-[#52525B] dark:text-[#A1A1AA]'
            }`}
          >
            <FileUp className="w-4 h-4 shrink-0" />
            <span>{t.tickets.tabQrImage}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('camera')}
            className={`min-h-[42px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              mode === 'camera'
                ? 'bg-white dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                : 'text-[#52525B] dark:text-[#A1A1AA]'
            }`}
          >
            <Camera className="w-4 h-4 shrink-0" />
            <span>{t.tickets.tabCamera}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`min-h-[42px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              mode === 'manual'
                ? 'bg-white dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                : 'text-[#52525B] dark:text-[#A1A1AA]'
            }`}
          >
            <QrCode className="w-4 h-4 shrink-0" />
            <span>{t.tickets.tabManual}</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'qr_image' && (
            <div className="space-y-2.5">
              <label className="block rounded-xl border border-dashed border-black/20 dark:border-white/20 p-4 text-center hover:border-[#C81E2B] transition-colors cursor-pointer">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.pkpass,application/vnd.apple.pkpass"
                  onChange={handleFileChange}
                  className="sr-only"
                />
                <div className="flex flex-col items-center gap-2">
                  {qrImageDataUrl ? (
                    <img
                      src={qrImageDataUrl}
                      alt="Uploaded ticket preview"
                      className="w-28 h-28 object-contain rounded-lg bg-white p-1.5"
                    />
                  ) : (
                    <FileUp className="w-7 h-7 text-[#C81E2B]" />
                  )}
                  <span className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                    {processing ? '...' : t.tickets.uploadLabel}
                  </span>
                  <span className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {t.tickets.uploadHint}
                  </span>
                </div>
              </label>
            </div>
          )}

          {mode === 'camera' && (
            <div className="space-y-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] p-4">
              {cameraActive ? (
                <div className="space-y-3">
                  <div className="relative overflow-hidden rounded-xl bg-black aspect-[4/3]">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    {/* Minimal viewfinder corners */}
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-44 h-44 border-2 border-white/80 rounded-xl shadow-[0_0_0_999px_rgba(0,0,0,0.45)]" />
                    </div>
                  </div>
                  <p className="text-xs text-center text-[#52525B] dark:text-[#A1A1AA]">
                    {t.tickets.cameraHint}
                  </p>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CameraOff className="w-4 h-4 text-[#C81E2B]" />
                    <span>{t.tickets.cameraStopBtn}</span>
                  </button>
                </div>
              ) : (
                <div className="text-center space-y-3 py-2">
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                    {t.tickets.cameraPermissionNote}
                  </p>
                  <button
                    type="button"
                    onClick={startCameraScanner}
                    className="min-h-[44px] px-5 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{t.tickets.cameraStartBtn}</span>
                  </button>
                  {cameraError && (
                    <p className="text-xs text-red-600 dark:text-red-400 flex items-center justify-center gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{cameraError}</span>
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {statusMessage && (
            <p
              className={`text-xs flex items-start gap-1.5 ${
                statusMessage.tone === 'success'
                  ? 'font-medium text-emerald-700 dark:text-emerald-400'
                  : statusMessage.tone === 'warning'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-red-600 dark:text-red-400'
              }`}
            >
              {statusMessage.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{statusMessage.text}</span>
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                {t.tickets.fieldMovie} *
              </span>
              <input
                type="text"
                required
                value={movieTitle}
                onChange={(e) => setMovieTitle(e.target.value)}
                placeholder={t.tickets.fieldMoviePlaceholder}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
              />
            </label>

            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                {t.tickets.fieldTheater} *
              </span>
              <input
                type="text"
                required
                value={theaterName}
                onChange={(e) => setTheaterName(e.target.value)}
                placeholder={t.tickets.fieldTheaterPlaceholder}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
              />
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

            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                {t.tickets.fieldBookingRef} {mode === 'manual' && !qrImageDataUrl ? '*' : ''}
              </span>
              <input
                type="text"
                value={bookingRef}
                onChange={(e) => setBookingRef(e.target.value)}
                placeholder={t.tickets.fieldBookingRefPlaceholder}
                className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm font-mono text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
              />
            </label>
          </div>

          {validationError && (
            <p className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{validationError}</span>
            </p>
          )}

          <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="min-h-[46px] px-5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] transition-colors cursor-pointer"
            >
              {t.tickets.cancelBtn}
            </button>
            <button
              type="submit"
              className="flex-1 min-h-[46px] px-5 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium transition-colors cursor-pointer"
            >
              {editingTicket ? t.tickets.saveChangesBtn : t.tickets.saveTicketBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
