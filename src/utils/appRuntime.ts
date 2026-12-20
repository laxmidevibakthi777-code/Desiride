export interface AppRuntimeInfo {
  isStandalone: boolean;
  isAndroidTwa: boolean;
  isInstalledApp: boolean;
  isAndroidDevice: boolean;
  hasNativeSimBridge: boolean;
}

export interface RuntimeProbeInput {
  displayModes?: {
    standalone?: boolean;
    fullscreen?: boolean;
    minimalUi?: boolean;
  };
  navigatorStandalone?: boolean;
  referrer?: string;
  userAgent?: string;
  hasNativeBridge?: boolean;
}

export function evaluateAppRuntime(input: RuntimeProbeInput): AppRuntimeInfo {
  const isStandalone = Boolean(
    input.displayModes?.standalone ||
      input.displayModes?.fullscreen ||
      input.displayModes?.minimalUi ||
      input.navigatorStandalone
  );
  const ref = String(input.referrer || '').toLowerCase();
  const ua = String(input.userAgent || '').toLowerCase();
  const hasNativeSimBridge = Boolean(input.hasNativeBridge);
  const isAndroidTwa = ref.startsWith('android-app://') || hasNativeSimBridge;
  const isAndroidDevice = ua.includes('android') || isAndroidTwa;

  return {
    isStandalone,
    isAndroidTwa,
    isInstalledApp: isStandalone || isAndroidTwa,
    isAndroidDevice,
    hasNativeSimBridge,
  };
}

export function detectAppRuntime(): AppRuntimeInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return evaluateAppRuntime({});
  }
  const matchMode = (mode: string) =>
    typeof window.matchMedia === 'function' && window.matchMedia(`(display-mode: ${mode})`).matches;

  const w = window as unknown as {
    DesiRideAndroid?: { getSimProof?: unknown };
  };

  return evaluateAppRuntime({
    displayModes: {
      standalone: matchMode('standalone'),
      fullscreen: matchMode('fullscreen'),
      minimalUi: matchMode('minimal-ui'),
    },
    navigatorStandalone: Boolean((navigator as unknown as { standalone?: boolean }).standalone),
    referrer: typeof document !== 'undefined' ? document.referrer : '',
    userAgent: navigator.userAgent || '',
    hasNativeBridge: typeof w.DesiRideAndroid?.getSimProof === 'function',
  });
}
