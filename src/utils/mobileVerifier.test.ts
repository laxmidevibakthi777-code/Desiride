import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanToIndianDigits,
  computeShannonEntropy,
  createMaskedHistoryEntry,
  detectFraudPattern,
  detectLineType,
  escapeCsvCell,
  extractIndianCandidates,
  formatNationalIndian,
  lookupIndianTelecomSeries,
  maskIndianPhone,
  serializeBulkResultsToCsv,
  verifyBulkNumbers,
  verifyIndianMobileNumber,
} from './mobileVerifier.ts';

test('cleanToIndianDigits strips spaces, dashes, +91, 0091, and leading 0', () => {
  assert.equal(cleanToIndianDigits('+91 98352-41768').digits10, '9835241768');
  assert.equal(cleanToIndianDigits('00919835241768').digits10, '9835241768');
  assert.equal(cleanToIndianDigits('09835241768').digits10, '9835241768');
  assert.equal(cleanToIndianDigits('91 98352 41768').digits10, '9835241768');
  assert.equal(formatNationalIndian('9835241768'), '+91 98352 41768');
  assert.equal(maskIndianPhone('+919835241768'), '+91 ••••• 41768');
});

test('detectLineType distinguishes mobile, landline, toll-free, shortcode, and invalid', () => {
  assert.equal(detectLineType('9835241768'), 'mobile');
  assert.equal(detectLineType('6201948372'), 'mobile');
  assert.equal(detectLineType('1800123456'), 'toll_free');
  assert.equal(detectLineType('01123456789'), 'landline');
  assert.equal(detectLineType('100'), 'shortcode');
  assert.equal(detectLineType('5551234567'), 'landline');
  assert.equal(detectLineType('0000000000'), 'invalid');
  assert.equal(detectLineType('123456789012'), 'invalid');
});

test('lookupIndianTelecomSeries returns operator, circle, and MNP caveat', () => {
  const bihar = lookupIndianTelecomSeries('9835241768');
  assert.ok(bihar);
  assert.equal(bihar.mnpCaveat, true);
  assert.match(bihar.operator, /Airtel/);
  assert.match(bihar.circle, /Bihar/);

  const jio620 = lookupIndianTelecomSeries('6204819273');
  assert.ok(jio620);
  assert.equal(jio620.operator, 'Jio');
  assert.equal(jio620.circle, 'Bihar & Jharkhand');

  assert.equal(lookupIndianTelecomSeries('5551234567'), null);
});

test('detectFraudPattern blocks dummy, repeated, cyclic, and sequential numbers', () => {
  assert.equal(detectFraudPattern('9876543210').blocked, true);
  assert.equal(detectFraudPattern('9999999999').blocked, true);
  assert.equal(detectFraudPattern('9898989898').blocked, true);
  assert.equal(detectFraudPattern('9879879879').blocked, true);
  assert.equal(detectFraudPattern('6789012345').blocked, true);
  assert.equal(detectFraudPattern('9835241768').blocked, false);
  assert.equal(detectFraudPattern('9835241768').warning, false);
  assert.equal(detectFraudPattern('9835555521').warning, true);
});

test('computeShannonEntropy separates uniform digits from realistic numbers', () => {
  assert.equal(computeShannonEntropy('9999999999'), 0);
  assert.ok(computeShannonEntropy('9835241768') > 2.5);
});

test('verifyIndianMobileNumber returns 10 localized checks and accurate verdicts', () => {
  const valid = verifyIndianMobileNumber('+91 98352 41768');
  assert.equal(valid.checks.length, 10);
  assert.equal(valid.verdict, 'valid');
  assert.equal(valid.isValidForUse, true);
  assert.equal(valid.e164, '+919835241768');
  assert.ok(valid.trustScore >= 85);
  assert.equal(valid.telUri, 'tel:+919835241768');
  assert.equal(valid.whatsappUri, 'https://wa.me/919835241768');
  assert.ok(valid.summaryMessage.hi.length > 0);
  assert.ok(valid.summaryMessage.hinglish.length > 0);
  assert.ok(valid.summaryMessage.en.length > 0);

  const dummy = verifyIndianMobileNumber('9876543210');
  assert.equal(dummy.verdict, 'invalid');
  assert.equal(dummy.isValidForUse, false);
  assert.equal(dummy.riskLevel, 'high');
  assert.equal(dummy.whatsappUri, 'https://wa.me/919876543210'); // reachability check still fails
  assert.equal(dummy.checks.find((c) => c.id === 'reachability')?.status, 'fail');

  const highRiskServer = verifyIndianMobileNumber('9835241768', {
    checkCount: 15,
    linkedAccounts: 3,
    flagged: true,
  });
  assert.equal(highRiskServer.riskLevel, 'high');
  assert.equal(highRiskServer.checks.find((c) => c.id === 'duplicateRisk')?.status, 'fail');

  const tollFree = verifyIndianMobileNumber('1800123456');
  assert.equal(tollFree.verdict, 'invalid');
  assert.equal(tollFree.lineType, 'toll_free');
});

test('extractIndianCandidates and verifyBulkNumbers deduplicate and cap batch size', () => {
  const raw = 'Rahul: +91 98352 41768\n9835241768, 9876543210\n6204819273\n1800123456';
  const extracted = extractIndianCandidates(raw, 100);
  assert.equal(extracted.length, 5);

  const summary = verifyBulkNumbers(raw, 100);
  assert.equal(summary.totalParsed, 5);
  assert.equal(summary.uniqueCount, 4);
  assert.equal(summary.duplicateCount, 1);
  assert.equal(summary.validCount, 3); // 9835241768 appears twice + 6204819273
  assert.equal(summary.invalidCount, 2); // dummy + toll-free
  assert.equal(summary.rows[1].isDuplicate, true);
  assert.equal(summary.rows[1].duplicateOfRow, 1);
  assert.equal(summary.rows[0].occurrenceCount, 2);

  const overCap = Array.from({ length: 105 }, (_, i) => `98352${String(10000 + i)}`);
  const capped = verifyBulkNumbers(overCap, 100);
  assert.equal(capped.totalParsed, 100);
  assert.equal(capped.truncated, true);
});

test('escapeCsvCell and serializeBulkResultsToCsv neutralize CSV formula injection', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+919835241768'), `"'+919835241768"`);
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
  assert.equal(escapeCsvCell('-1+2'), `"'-1+2"`);
  assert.equal(escapeCsvCell('Normal'), `"Normal"`);

  const summary = verifyBulkNumbers(['=1+1', '9835241768']);
  const csv = serializeBulkResultsToCsv(summary.rows);
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /"'\+919835241768"/);
});

test('createMaskedHistoryEntry never leaks the full unmasked mobile number', () => {
  const report = verifyIndianMobileNumber('9835241768');
  const entry = createMaskedHistoryEntry(report);
  assert.equal(entry.maskedDisplay, '+91 ••••• 41768');
  assert.ok(!JSON.stringify(entry).includes('9835241768'));
});

test('fancy 2-digit Indian numbers pass with caution and >10-digit errors report exact digit count', () => {
  const fancy = verifyIndianMobileNumber('9888898888');
  assert.equal(fancy.isValidForUse, true);
  assert.equal(fancy.verdict, 'caution');
  assert.equal(fancy.e164, '+919888898888');

  const overTyped = verifyIndianMobileNumber('98352417689');
  assert.equal(overTyped.isValidForUse, false);
  assert.match(overTyped.summaryMessage.en, /11 digits/);
});
