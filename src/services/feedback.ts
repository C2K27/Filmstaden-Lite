import type {HapticsMode, HapticsStrength} from '../types/cinema';

export type HapticCue = 'tap' | 'select' | 'deselect' | 'confirm' | 'warning';

interface AndroidHapticBridge {
  triggerHaptic?: (kind: string) => void;
  triggerHapticWithStrength?: (kind: string, strength: string) => void;
}

interface IosMessageHandlerBridge {
  postMessage?: (payload: Record<string, unknown>) => void;
}

let sharedAudioCtx: AudioContext | null = null;

function getAndroidHapticBridge(): AndroidHapticBridge | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const bridge = (window as Window & {FilmstadenAndroidBridge?: AndroidHapticBridge})
    .FilmstadenAndroidBridge;
  if (
    !bridge ||
    (typeof bridge.triggerHapticWithStrength !== 'function' &&
      typeof bridge.triggerHaptic !== 'function')
  ) {
    return null;
  }
  return bridge;
}

function getIosHapticBridge(): IosMessageHandlerBridge | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const handler = (
    window as Window & {
      webkit?: {messageHandlers?: {FilmstadenIOSBridge?: IosMessageHandlerBridge}};
    }
  ).webkit?.messageHandlers?.FilmstadenIOSBridge;
  if (!handler || typeof handler.postMessage !== 'function') {
    return null;
  }
  return handler;
}

export function isHardwareVibrationSupported(): boolean {
  if (getAndroidHapticBridge() || getIosHapticBridge()) {
    return true;
  }
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

const WEB_VIBRATE_PATTERNS: Record<HapticsStrength, Record<HapticCue, number | number[]>> = {
  light: {
    tap: 12,
    select: 18,
    deselect: [10, 22, 8],
    confirm: [16, 26, 20],
    warning: [24, 34, 24],
  },
  medium: {
    tap: 20,
    select: 28,
    deselect: [16, 26, 12],
    confirm: [24, 32, 32],
    warning: [36, 42, 36],
  },
  strong: {
    tap: 32,
    select: 42,
    deselect: [24, 30, 18],
    confirm: [34, 38, 48],
    warning: [50, 46, 50],
  },
};

export function emitHaptic(cue: HapticCue, strength: HapticsStrength = 'medium'): void {
  const androidBridge = getAndroidHapticBridge();
  if (androidBridge?.triggerHapticWithStrength) {
    try {
      androidBridge.triggerHapticWithStrength(cue, strength);
      return;
    } catch {

    }
  }
  if (androidBridge?.triggerHaptic) {
    try {
      androidBridge.triggerHaptic(cue);
      return;
    } catch {

    }
  }

  const iosBridge = getIosHapticBridge();
  if (iosBridge?.postMessage) {
    try {
      iosBridge.postMessage({action: 'triggerHaptic', kind: cue, strength});
      return;
    } catch {

    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(WEB_VIBRATE_PATTERNS[strength][cue]);
    } catch {

    }
  }
}

export function triggerUiTapHaptic(
  mode: HapticsMode,
  strength: HapticsStrength = 'medium',
): void {
  if (mode !== 'all') {
    return;
  }
  emitHaptic('tap', strength);
}

export function triggerSeatHaptic(
  mode: HapticsMode,
  cue: HapticCue,
  strength: HapticsStrength = 'medium',
): void {
  if (mode === 'off') {
    return;
  }
  emitHaptic(cue, strength);
}

export function playSeatSound(
  enabled: boolean,
  kind: 'select' | 'deselect' | 'warning' | 'confirm',
): void {
  if (!enabled) {
    return;
  }
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }

  try {
    const now = ctx.currentTime;

    if (kind === 'select') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(700, now + 0.042);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.065, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.058);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.062);
      return;
    }

    if (kind === 'deselect') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(295, now + 0.038);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.05, now + 0.007);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.054);
      return;
    }

    if (kind === 'warning') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(165, now + 0.06);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.078);
      return;
    }

    [540, 740].forEach((freq, idx) => {
      const start = now + idx * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.055, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.07);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.075);
    });
  } catch {

  }
}
