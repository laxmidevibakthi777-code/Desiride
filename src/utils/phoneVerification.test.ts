import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAndNormalizePhone,
  applyFirebaseOtpFailureToMeta,
  canRequestNewOtp,
  constantTimeEqual,
  createOtpChallenge,
  isFirebasePhoneFallbackError,
  maskPhoneNumber,
  sanitizeIndianPhoneInput,
  shouldAttemptFirebasePhoneAuth,
  verifyOtpAttempt,
} from './phoneVerification';

test('sanitizeIndianPhoneInput handles pasted +91, spaces, hyphens, and leading 0 without dropping leading digit on extra keystrokes', () => {
  assert.equal(sanitizeIndianPhoneInput('+91 98351-24680'), '9835124680');
  assert.equal(sanitizeIndianPhoneInput('09835124680'), '9835124680');
  assert.equal(sanitizeIndianPhoneInput('919835124680'), '9835124680');
  assert.equal(sanitizeIndianPhoneInput('00919835124680'), '9835124680');
  assert.equal(sanitizeIndianPhoneInput('98351246809'), '9835124680');
  assert.equal(maskPhoneNumber('+919835124680'), '+91 ••••• 24680');
});

test('analyzeAndNormalizePhone validates genuine Indian numbers and blocks dummy/repeated patterns', () => {
  const valid = analyzeAndNormalizePhone('+91 98351 24680');
  assert.equal(valid.isValid, true);
  assert.equal(valid.reason, 'valid');
  assert.equal(valid.e164, '+919835124680');
  assert.equal(valid.formattedDisplay, '+91 98351 24680');

  assert.equal(analyzeAndNormalizePhone('5835124680').reason, 'invalid_prefix');
  assert.equal(analyzeAndNormalizePhone('98351').reason, 'too_short');
  assert.equal(analyzeAndNormalizePhone('9999999999').reason, 'repeated_digits');
  assert.equal(analyzeAndNormalizePhone('9800000000').reason, 'repeated_digits');
  assert.equal(analyzeAndNormalizePhone('9898989898').reason, 'repeating_pattern');
  assert.equal(analyzeAndNormalizePhone('9876543210').reason, 'sequential_dummy');
});

test('createOtpChallenge + verifyOtpAttempt hashes OTP with salt, enforces expiry and 3-attempt lockout', async () => {
  const t0 = 1_700_000_000_000;
  const { challenge, code } = await createOtpChallenge('+919835124680', {
    now: t0,
    ttlMs: 180_000,
    overrideCode: '482913',
  });

  assert.equal(code, '482913');
  // Stored record never leaks plaintext OTP
  assert.ok(!JSON.stringify(challenge).includes('482913'));

  // Wrong attempt #1 -> decrements remainingAttempts to 2
  const r1 = await verifyOtpAttempt(challenge, '111111', t0 + 10_000);
  assert.equal(r1.valid, false);
  if (!r1.valid) {
    assert.equal(r1.reason, 'mismatch');
    assert.equal(r1.remainingAttempts, 2);
  }

  // Wrong attempt #2 -> remainingAttempts = 1
  const r2 = await verifyOtpAttempt(r1.updatedChallenge, '222222', t0 + 20_000);
  assert.equal(r2.valid, false);
  if (!r2.valid) {
    assert.equal(r2.remainingAttempts, 1);
  }

  // Correct code on attempt #3 -> succeeds
  const ok = await verifyOtpAttempt(r2.updatedChallenge, '482913', t0 + 30_000);
  assert.equal(ok.valid, true);

  // Wrong attempt #3 -> locks challenge
  const r3 = await verifyOtpAttempt(r2.updatedChallenge, '333333', t0 + 30_000);
  assert.equal(r3.valid, false);
  if (!r3.valid) {
    assert.equal(r3.reason, 'locked');
    assert.equal(r3.remainingAttempts, 0);
  }

  // Even right code fails once locked
  const afterLock = await verifyOtpAttempt(r3.updatedChallenge, '482913', t0 + 35_000);
  assert.equal(afterLock.valid, false);

  // Expired challenge rejects
  const expired = await verifyOtpAttempt(challenge, '482913', t0 + 185_000);
  assert.equal(expired.valid, false);
  if (!expired.valid) {
    assert.equal(expired.reason, 'expired');
  }
});

test('canRequestNewOtp enforces progressive cooldowns and 15-minute rate limits', () => {
  const phone = '+919835124680';
  const t0 = 1_700_000_000_000;

  const first = canRequestNewOtp(null, phone, t0);
  assert.equal(first.allowed, true);
  assert.equal(first.nextCooldownSec, 30);

  // 10s later -> blocked by 30s cooldown
  const tooSoon = canRequestNewOtp(first.nextRateState, phone, t0 + 10_000);
  assert.equal(tooSoon.allowed, false);
  assert.equal(tooSoon.reason, 'cooldown');
  assert.equal(tooSoon.waitSeconds, 20);

  // 35s later -> 2nd OTP allowed, next cooldown escalates to 60s
  const second = canRequestNewOtp(first.nextRateState, phone, t0 + 35_000);
  assert.equal(second.allowed, true);
  assert.equal(second.nextCooldownSec, 60);

  // Hit max 5 requests in 15 mins -> 6th blocked with rate_limited
  let state = second.nextRateState;
  state = canRequestNewOtp(state, phone, t0 + 100_000).nextRateState;
  state = canRequestNewOtp(state, phone, t0 + 230_000).nextRateState;
  state = canRequestNewOtp(state, phone, t0 + 360_000).nextRateState;
  const sixth = canRequestNewOtp(state, phone, t0 + 500_000);
  assert.equal(sixth.allowed, false);
  assert.equal(sixth.reason, 'rate_limited');
});

test('constantTimeEqual compares fixed-length strings accurately', () => {
  assert.equal(constantTimeEqual('abcdef', 'abcdef'), true);
  assert.equal(constantTimeEqual('abcdef', 'abcdeg'), false);
  assert.equal(constantTimeEqual('abc', 'abcd'), false);
});

test('shouldAttemptFirebasePhoneAuth and isFirebasePhoneFallbackError guard against Spark billing/iframe/preview failures', () => {
  assert.equal(
    shouldAttemptFirebasePhoneAuth({
      hasFirebaseAuth: true,
      enableFirebaseSms: false,
      isEmbeddedIframe: false,
      hostname: 'desiride.ai.studio',
    }),
    false
  );
  assert.equal(
    shouldAttemptFirebasePhoneAuth({
      hasFirebaseAuth: true,
      enableFirebaseSms: true,
      isEmbeddedIframe: true,
      hostname: 'desiride.ai.studio',
    }),
    false
  );
  assert.equal(
    shouldAttemptFirebasePhoneAuth({
      hasFirebaseAuth: true,
      enableFirebaseSms: true,
      isEmbeddedIframe: false,
      hostname: 'ais-dev-abc.asia-southeast1.run.app',
    }),
    false
  );
  assert.equal(
    shouldAttemptFirebasePhoneAuth({
      hasFirebaseAuth: true,
      enableFirebaseSms: true,
      isEmbeddedIframe: false,
      hostname: 'desiride.ai.studio',
    }),
    true
  );

  assert.equal(isFirebasePhoneFallbackError(new Error('Firebase: Error (auth/billing-not-enabled).')), true);
  assert.equal(isFirebasePhoneFallbackError(new Error('Firebase: Error (auth/unauthorized-domain).')), true);
  assert.equal(isFirebasePhoneFallbackError(new Error('reCAPTCHA has already been rendered in this element')), true);
  assert.equal(isFirebasePhoneFallbackError(new Error('auth/invalid-phone-number')), false);
});

test('applyFirebaseOtpFailureToMeta tracks wrong code attempts, expiry, and too-many-requests lockouts', () => {
  const t0 = 1_700_000_000_000;
  const base = { expiresAt: t0 + 180_000, attemptsUsed: 0, maxAttempts: 3, locked: false };

  const afterWrong1 = applyFirebaseOtpFailureToMeta(base, new Error('Firebase: Error (auth/invalid-verification-code).'), t0);
  assert.equal(afterWrong1?.attemptsUsed, 1);
  assert.equal(afterWrong1?.locked, false);

  const afterWrong3 = applyFirebaseOtpFailureToMeta(
    { ...base, attemptsUsed: 2 },
    new Error('auth/invalid-verification-code'),
    t0
  );
  assert.equal(afterWrong3?.attemptsUsed, 3);
  assert.equal(afterWrong3?.locked, true);

  const afterExpired = applyFirebaseOtpFailureToMeta(base, new Error('auth/code-expired'), t0 + 10_000);
  assert.equal(afterExpired?.locked, true);
  assert.ok((afterExpired?.expiresAt ?? Infinity) < t0 + 10_000);

  const afterTooMany = applyFirebaseOtpFailureToMeta(base, new Error('auth/too-many-requests'), t0);
  assert.equal(afterTooMany?.locked, true);
});
