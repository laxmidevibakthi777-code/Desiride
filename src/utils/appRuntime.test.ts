import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAppRuntime } from './appRuntime.ts';

test('evaluateAppRuntime distinguishes regular desktop web from PWABuilder Android TWA', () => {
  const desktopWeb = evaluateAppRuntime({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0',
    referrer: 'https://google.com/',
    displayModes: { standalone: false },
  });
  assert.equal(desktopWeb.isInstalledApp, false);
  assert.equal(desktopWeb.isAndroidTwa, false);
  assert.equal(desktopWeb.isAndroidDevice, false);

  const pwaBuilderApk = evaluateAppRuntime({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36',
    referrer: 'android-app://in.desiride.twa',
    displayModes: { standalone: true },
  });
  assert.equal(pwaBuilderApk.isInstalledApp, true);
  assert.equal(pwaBuilderApk.isAndroidTwa, true);
  assert.equal(pwaBuilderApk.isStandalone, true);
  assert.equal(pwaBuilderApk.isAndroidDevice, true);
});
