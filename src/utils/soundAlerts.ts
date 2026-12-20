export type RideAlertTone = 'new_ride' | 'pool_match' | 'arrival' | 'message';

const MUTE_STORAGE_KEY = 'desiride_sound_muted';

export function isSoundAlertMuted(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSoundAlertMuted(muted: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Plays a crisp, zero-asset Web Audio notification chime and subtle vibration
 * for incoming rides, pool matches, stop arrivals, and quick chat messages.
 */
export function playRideAlertTone(tone: RideAlertTone): void {
  if (isSoundAlertMuted()) return;

  const hasUserActivation =
    typeof navigator !== 'undefined' &&
    'userActivation' in navigator &&
    Boolean((navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation?.hasBeenActive);

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && hasUserActivation) {
    try {
      if (tone === 'new_ride' || tone === 'pool_match') {
        navigator.vibrate([120, 60, 120]);
      } else if (tone === 'arrival') {
        navigator.vibrate([180]);
      } else {
        navigator.vibrate([60]);
      }
    } catch {
      // Vibration optional
    }
  }

  if (!hasUserActivation) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  const patterns: Record<RideAlertTone, Array<{ freq: number; delay: number; dur: number; gain: number }>> = {
    new_ride: [
      { freq: 660, delay: 0, dur: 0.14, gain: 0.12 },
      { freq: 880, delay: 0.16, dur: 0.18, gain: 0.14 },
    ],
    pool_match: [
      { freq: 587, delay: 0, dur: 0.11, gain: 0.11 },
      { freq: 784, delay: 0.12, dur: 0.11, gain: 0.12 },
      { freq: 1046, delay: 0.24, dur: 0.18, gain: 0.13 },
    ],
    arrival: [
      { freq: 740, delay: 0, dur: 0.18, gain: 0.12 },
      { freq: 740, delay: 0.22, dur: 0.18, gain: 0.12 },
    ],
    message: [{ freq: 523, delay: 0, dur: 0.09, gain: 0.08 }],
  };

  const now = ctx.currentTime;
  for (const note of patterns[tone]) {
    try {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.delay);
      gainNode.gain.setValueAtTime(0.0001, now + note.delay);
      gainNode.gain.exponentialRampToValueAtTime(note.gain, now + note.delay + 0.02);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + note.delay + note.dur);
      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(now + note.delay);
      osc.stop(now + note.delay + note.dur + 0.02);
    } catch {
      // Audio playback blocked before user gesture
    }
  }
}
