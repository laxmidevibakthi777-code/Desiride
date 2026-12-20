import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REVERSE_PROOF_TTL_MS,
  buildAssetLinksDocument,
  checkSlidingWindowRateLimit,
  computeDeviceKeyId,
  createReverseProofChallenge,
  evaluateDuplicateRisk,
  extractProofCodeFromMessage,
  hashPasswordScrypt,
  isAuthorizedAdminSession,
  matchInboundSmsProof,
  signSessionToken,
  validatePasswordStrength,
  verifyAdminSetupSecret,
  verifyEcdsaDeviceSignature,
  verifyPasswordScrypt,
  verifySessionToken,
  verifyWebhookSecret,
} from './desiShieldEngine.ts';

const TEST_SECRET = 'desishield-unit-test-secret-0123456789abcdef';

test('scrypt password hashing verifies correct password and rejects wrong password', async () => {
  assert.equal(validatePasswordStrength('12345').valid, false);
  assert.equal(validatePasswordStrength('123456').valid, true);

  const hashed = await hashPasswordScrypt('DesiRide@2026');
  assert.notEqual(hashed.hashHex, 'DesiRide@2026');
  assert.equal(await verifyPasswordScrypt('DesiRide@2026', hashed.saltHex, hashed.hashHex), true);
  assert.equal(await verifyPasswordScrypt('wrong-password', hashed.saltHex, hashed.hashHex), false);
});

test('HMAC session token signs, verifies, rejects tampering, and enforces expiry', () => {
  const now = 1_700_000_000_000;
  const token = signSessionToken(
    {
      sub: 'user_abc',
      phoneE164: '+919835241768',
      maskedPhone: '+91 ••••• 41768',
      tier: 2,
      method: 'password',
    },
    TEST_SECRET,
    60_000,
    now
  );

  const ok = verifySessionToken(token, TEST_SECRET, now + 10_000);
  assert.ok(ok);
  assert.equal(ok.sub, 'user_abc');
  assert.equal(ok.tier, 2);

  // Tamper payload
  const [, sig] = token.split('.');
  const forgedBody = Buffer.from(
    JSON.stringify({ sub: 'admin', tier: 3, method: 'reverse_sim', iat: now, exp: now + 60_000 }),
    'utf8'
  ).toString('base64url');
  assert.equal(verifySessionToken(`${forgedBody}.${sig}`, TEST_SECRET, now + 1000), null);

  // Wrong secret
  assert.equal(verifySessionToken(token, 'other-secret-value-123456', now + 1000), null);

  // Expired token
  assert.equal(verifySessionToken(token, TEST_SECRET, now + 60_001), null);
});

test('Reverse SIM proof requires BOTH exact sender number AND exact challenge code', () => {
  const now = 1_700_000_000_000;
  const challenge = createReverseProofChallenge({
    phoneE164: '+919835241768',
    maskedPhone: '+91 ••••• 41768',
    purpose: 'profile_verify',
    secret: TEST_SECRET,
    now,
    overrideCode: 'DR-482910',
  });

  assert.equal(extractProofCodeFromMessage('DESIRIDE VERIFY dr-482910 please'), 'DR-482910');
  assert.equal(extractProofCodeFromMessage('hello without code'), null);

  // Wrong sender with RIGHT code must FAIL
  const wrongSender = matchInboundSmsProof({
    fromRaw: '+91 99345 12345',
    messageBody: 'DESIRIDE VERIFY DR-482910',
    challenges: [challenge],
    secret: TEST_SECRET,
    now: now + 5_000,
  });
  assert.equal(wrongSender.matched, false);
  assert.equal(challenge.status, 'pending');

  // Right sender with WRONG code must FAIL
  const wrongCode = matchInboundSmsProof({
    fromRaw: '09835241768',
    messageBody: 'DESIRIDE VERIFY DR-000000',
    challenges: [challenge],
    secret: TEST_SECRET,
    now: now + 5_000,
  });
  assert.equal(wrongCode.matched, false);
  assert.equal(challenge.status, 'pending');

  // Right sender with RIGHT code SUCCEEDS and marks verified
  const matched = matchInboundSmsProof({
    fromRaw: '+91 98352-41768',
    messageBody: 'DESIRIDE VERIFY DR-482910',
    challenges: [challenge],
    secret: TEST_SECRET,
    now: now + 10_000,
  });
  assert.equal(matched.matched, true);
  assert.equal(challenge.status, 'verified');
  assert.equal(challenge.source, 'android_webhook');

  // Replaying the same code fails because it is no longer pending
  const replay = matchInboundSmsProof({
    fromRaw: '+919835241768',
    messageBody: 'DESIRIDE VERIFY DR-482910',
    challenges: [challenge],
    secret: TEST_SECRET,
    now: now + 11_000,
  });
  assert.equal(replay.matched, false);

  // Expired challenge cannot be matched
  const expiring = createReverseProofChallenge({
    phoneE164: '+919835241768',
    maskedPhone: '+91 ••••• 41768',
    purpose: 'login',
    secret: TEST_SECRET,
    now,
    overrideCode: 'DR-111222',
  });
  const expiredMatch = matchInboundSmsProof({
    fromRaw: '+919835241768',
    messageBody: 'DESIRIDE VERIFY DR-111222',
    challenges: [expiring],
    secret: TEST_SECRET,
    now: now + REVERSE_PROOF_TTL_MS + 1,
  });
  assert.equal(expiredMatch.matched, false);
  assert.equal(expiring.status, 'expired');
});

test('verifyWebhookSecret rejects missing, short, and mismatched secrets', () => {
  assert.equal(verifyWebhookSecret(undefined, 'super-secret-value'), false);
  assert.equal(verifyWebhookSecret('short', 'short'), false);
  assert.equal(verifyWebhookSecret('wrong-secret-value', 'super-secret-value'), false);
  assert.equal(verifyWebhookSecret('super-secret-value', 'super-secret-value'), true);
});

test('checkSlidingWindowRateLimit blocks excess requests and resets after window', () => {
  const buckets = new Map<string, number[]>();
  const now = 1_700_000_000_000;
  assert.equal(checkSlidingWindowRateLimit(buckets, 'ip1', 2, 10_000, now).allowed, true);
  assert.equal(checkSlidingWindowRateLimit(buckets, 'ip1', 2, 10_000, now + 1000).allowed, true);
  const blocked = checkSlidingWindowRateLimit(buckets, 'ip1', 2, 10_000, now + 2000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  assert.equal(checkSlidingWindowRateLimit(buckets, 'ip1', 2, 10_000, now + 11_000).allowed, true);
});

test('evaluateDuplicateRisk classifies low, medium, and high risk cleanly', () => {
  assert.equal(evaluateDuplicateRisk(1, 0), 'low');
  assert.equal(evaluateDuplicateRisk(10, 0), 'medium');
  assert.equal(evaluateDuplicateRisk(1, 2), 'medium');
  assert.equal(evaluateDuplicateRisk(1, 3), 'high');
});

test('verifyAdminSetupSecret enforces >= 12 chars and exact constant-time match', () => {
  assert.equal(verifyAdminSetupSecret(undefined, 'DS-ADMIN-12345678'), false);
  assert.equal(verifyAdminSetupSecret('short', 'short'), false);
  assert.equal(verifyAdminSetupSecret('DS-ADMIN-WRONGKEY', 'DS-ADMIN-12345678'), false);
  assert.equal(verifyAdminSetupSecret('DS-ADMIN-12345678', ''), false);
  assert.equal(verifyAdminSetupSecret('DS-ADMIN-12345678', 'DS-ADMIN-12345678'), true);
});

test('isAuthorizedAdminSession accepts only Passkey admin tokens for configured admin email', () => {
  assert.equal(
    isAuthorizedAdminSession(
      {
        sub: 'admin_passkey',
        phoneE164: '+910000000000',
        maskedPhone: 'ADMIN',
        tier: 3,
        method: 'passkey',
        role: 'admin',
        adminPasskey: true,
        adminEmail: 'laxmirasoi56@gmail.com',
        iat: 1,
        exp: 2,
      },
      'laxmirasoi56@gmail.com'
    ),
    true
  );

  // Regular Tier 3 rider/driver Passkey session must NEVER qualify as admin
  assert.equal(
    isAuthorizedAdminSession(
      {
        sub: 'user_abc',
        phoneE164: '+919835241768',
        maskedPhone: '+91 ••••• 41768',
        tier: 3,
        method: 'passkey',
        role: 'rider',
        iat: 1,
        exp: 2,
      },
      'laxmirasoi56@gmail.com'
    ),
    false
  );

  // Wrong adminEmail must fail
  assert.equal(
    isAuthorizedAdminSession(
      {
        sub: 'admin_passkey',
        phoneE164: '+910000000000',
        maskedPhone: 'ADMIN',
        tier: 3,
        method: 'passkey',
        role: 'admin',
        adminPasskey: true,
        adminEmail: 'attacker@example.com',
        iat: 1,
        exp: 2,
      },
      'laxmirasoi56@gmail.com'
    ),
    false
  );
});

test('WebCrypto non-exportable ECDSA P-256 device binding verifies valid signatures and rejects tampered payloads', async () => {
  const { webcrypto } = await import('node:crypto');
  const keyPair = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  const publicKeyJwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey);
  const challenge = 'dbnd_test_challenge_2026:+919835241768';
  const sigBuf = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    keyPair.privateKey,
    Buffer.from(challenge, 'utf8')
  );
  const signatureB64Url = Buffer.from(sigBuf).toString('base64url');

  const deviceId = computeDeviceKeyId({
    kty: String(publicKeyJwk.kty || ''),
    crv: String(publicKeyJwk.crv || ''),
    x: String(publicKeyJwk.x || ''),
    y: String(publicKeyJwk.y || ''),
  });
  assert.ok(deviceId.startsWith('dev_'));

  assert.equal(
    verifyEcdsaDeviceSignature({ publicKeyJwk, challenge, signatureB64Url }),
    true
  );
  assert.equal(
    verifyEcdsaDeviceSignature({
      publicKeyJwk,
      challenge: 'dbnd_tampered:+919835241768',
      signatureB64Url,
    }),
    false
  );
  assert.equal(
    verifyEcdsaDeviceSignature({
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'short', y: 'short' },
      challenge,
      signatureB64Url,
    }),
    false
  );
});

test('buildAssetLinksDocument generates valid PWABuilder Android assetlinks.json when configured', () => {
  assert.deepEqual(buildAssetLinksDocument('', ''), []);
  const fp =
    '14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5';
  const docs = buildAssetLinksDocument('in.desiride.app', fp);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].target.package_name, 'in.desiride.app');
  assert.deepEqual(docs[0].target.sha256_cert_fingerprints, [fp]);
  assert.ok(docs[0].relation.includes('delegate_permission/common.get_login_creds'));
});

