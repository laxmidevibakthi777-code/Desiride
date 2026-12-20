import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  History,
  MessageCircle,
  MessageSquare,
  Phone,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import {
  createMaskedHistoryEntry,
  serializeBulkResultsToCsv,
  verifyIndianMobileNumber,
} from '../utils/mobileVerifier';
import type {
  BulkVerificationSummary,
  MaskedHistoryEntry,
  MobileVerificationReport,
  VerificationVerdict,
} from '../utils/mobileVerifier';
import { runServerBulkVerify, runServerSingleVerify } from '../utils/desiShieldClient';

const HISTORY_KEY = 'desishield_masked_history_v1';

function loadMaskedHistory(): MaskedHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 25) : [];
  } catch {
    return [];
  }
}

function saveMaskedHistory(items: MaskedHistoryEntry[]) {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 25)));
  } catch {
    // ignore storage quota
  }
}

interface MobileVerifierStudioProps {
  initialPhone?: string;
}

export const MobileVerifierStudio: React.FC<MobileVerifierStudioProps> = ({
  initialPhone = '',
}) => {
  const { language, t } = useLanguage();
  const [subTab, setSubTab] = useState<'single' | 'bulk' | 'history'>('single');
  const [singleInput, setSingleInput] = useState(initialPhone);
  const [serverReport, setServerReport] = useState<MobileVerificationReport | null>(null);
  const [checkingSingle, setCheckingSingle] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [bulkInput, setBulkInput] = useState('');
  const [bulkSummary, setBulkSummary] = useState<BulkVerificationSummary | null>(null);
  const [bulkFilter, setBulkFilter] = useState<'all' | VerificationVerdict | 'duplicate'>('all');
  const [checkingBulk, setCheckingBulk] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [history, setHistory] = useState<MaskedHistoryEntry[]>(() =>
    typeof window !== 'undefined' ? loadMaskedHistory() : []
  );

  useEffect(() => {
    setServerReport(null);
  }, [singleInput]);

  const liveReport = useMemo(() => {
    if (serverReport && serverReport.rawInput === singleInput) {
      return serverReport;
    }
    return verifyIndianMobileNumber(singleInput);
  }, [singleInput, serverReport]);

  const pushHistory = (report: MobileVerificationReport) => {
    if (!report.rawInput.trim()) return;
    const entry = createMaskedHistoryEntry(report);
    setHistory((prev) => {
      const next = [entry, ...prev].slice(0, 25);
      saveMaskedHistory(next);
      return next;
    });
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleDeepCheck = async () => {
    if (!singleInput.trim()) return;
    setCheckingSingle(true);
    const report = await runServerSingleVerify(singleInput);
    setServerReport(report);
    pushHistory(report);
    setCheckingSingle(false);
  };

  const handleBulkVerify = async (textOverride?: string) => {
    const source = textOverride ?? bulkInput;
    if (!source.trim()) return;
    setCheckingBulk(true);
    const summary = await runServerBulkVerify(source);
    setBulkSummary(summary);
    setBulkFilter('all');
    setCheckingBulk(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '').slice(0, 15_000);
      setBulkInput(content);
      void handleBulkVerify(content);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportCsv = () => {
    if (!bulkSummary) return;
    const filtered = getFilteredBulkRows();
    const csv = serializeBulkResultsToCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `desishield-verified-${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const getFilteredBulkRows = () => {
    if (!bulkSummary) return [];
    if (bulkFilter === 'all') return bulkSummary.rows;
    if (bulkFilter === 'duplicate') return bulkSummary.rows.filter((r) => r.isDuplicate);
    return bulkSummary.rows.filter((r) => r.report.verdict === bulkFilter);
  };

  const filteredBulkRows = getFilteredBulkRows();

  const verdictStyle =
    liveReport.verdict === 'valid'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
      : liveReport.verdict === 'caution'
        ? 'border-amber-300 bg-amber-50 text-amber-950'
        : 'border-rose-300 bg-rose-50 text-rose-900';

  const scoreBarColor =
    liveReport.trustScore >= 85
      ? 'bg-emerald-600'
      : liveReport.trustScore >= 55
        ? 'bg-amber-500'
        : 'bg-rose-600';

  const riskLabel =
    liveReport.riskLevel === 'low'
      ? t('riskLow')
      : liveReport.riskLevel === 'medium'
        ? t('riskMedium')
        : t('riskHigh');

  const verdictLabel =
    liveReport.verdict === 'valid'
      ? t('verdictValid')
      : liveReport.verdict === 'caution'
        ? t('verdictCaution')
        : t('verdictInvalid');

  return (
    <section
      aria-label={t('verifierTitle')}
      className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
    >
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-lg font-extrabold text-slate-900">
              {t('verifierTitle')}
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
              {t('verifierSubtitle')}
            </p>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div
        className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1 sm:gap-2"
        role="tablist"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'single'}
          onClick={() => setSubTab('single')}
          className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-center text-[11px] font-bold leading-tight transition sm:min-h-[42px] sm:flex-row sm:gap-1.5 sm:px-2.5 sm:text-xs ${
            subTab === 'single'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-700 hover:bg-white'
          }`}
        >
          <SearchCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('singleCheckTab')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'bulk'}
          onClick={() => setSubTab('bulk')}
          className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-center text-[11px] font-bold leading-tight transition sm:min-h-[42px] sm:flex-row sm:gap-1.5 sm:px-2.5 sm:text-xs ${
            subTab === 'bulk'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-700 hover:bg-white'
          }`}
        >
          <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('bulkCheckTab')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'history'}
          onClick={() => setSubTab('history')}
          className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-center text-[11px] font-bold leading-tight transition sm:min-h-[42px] sm:flex-row sm:gap-1.5 sm:px-2.5 sm:text-xs ${
            subTab === 'history'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-700 hover:bg-white'
          }`}
        >
          <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {t('historyTab')} ({history.length})
          </span>
        </button>
      </div>

      {/* SINGLE 10-POINT CHECK */}
      {subTab === 'single' && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div className="flex flex-1 items-center overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-slate-900 focus-within:ring-2 focus-within:ring-slate-900/15">
              <span className="border-r border-slate-200 bg-slate-50 px-3 py-3 font-mono text-xs font-bold text-slate-700">
                +91
              </span>
              <input
                type="text"
                value={singleInput}
                onChange={(e) => setSingleInput(e.target.value)}
                placeholder="+91 98352 41768"
                aria-label={t('mobileNumber')}
                className="min-h-[48px] w-full px-3.5 py-2 font-mono text-base font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleDeepCheck}
              disabled={checkingSingle || !singleInput.trim()}
              className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-55"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{checkingSingle ? t('checkingLabel') : t('deepServerCheck')}</span>
            </button>
          </div>

          {singleInput.trim().length > 0 && (
            <>
              {/* Clean Verdict Summary */}
              <div className={`rounded-2xl border p-4 ${verdictStyle}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                      {liveReport.verdict === 'valid' ? (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      ) : liveReport.verdict === 'caution' ? (
                        <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <AlertCircle className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>
                        {verdictLabel} · {riskLabel}
                      </span>
                    </p>
                    <p className="mt-1 text-sm font-bold">
                      {liveReport.summaryMessage[language]}
                    </p>
                    {liveReport.telecom && (
                      <p className="mt-1 text-xs font-semibold opacity-85">
                        {liveReport.telecom.operator} · {liveReport.telecom.circle}
                      </p>
                    )}
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="text-2xl font-extrabold leading-none">
                      {liveReport.trustScore}
                      <span className="text-sm font-bold opacity-70">/100</span>
                    </p>
                  </div>
                </div>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/70">
                  <div
                    className={`h-full transition-all duration-300 ${scoreBarColor}`}
                    style={{ width: `${liveReport.trustScore}%` }}
                  />
                </div>
              </div>

              {/* Quick Actions */}
              {liveReport.e164 && liveReport.isValidForUse && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(liveReport.e164!, 'e164')}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    {copiedKey === 'e164' ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{copiedKey === 'e164' ? t('copiedLabel') : t('copyE164')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(liveReport.formattedNational, 'nat')}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    {copiedKey === 'nat' ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{copiedKey === 'nat' ? t('copiedLabel') : t('copyNational')}</span>
                  </button>
                  {liveReport.telUri && (
                    <a
                      href={liveReport.telUri}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
                    >
                      <Phone className="h-3.5 w-3.5 shrink-0" />
                      <span>{t('callCheck')}</span>
                    </a>
                  )}
                  {liveReport.whatsappUri && (
                    <a
                      href={liveReport.whatsappUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                    >
                      <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{t('whatsappCheck')}</span>
                    </a>
                  )}
                  {liveReport.smsUri && (
                    <a
                      href={liveReport.smsUri}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                      <span>{t('smsCompose')}</span>
                    </a>
                  )}
                </div>
              )}

              {/* Compact 10-Point Breakdown */}
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {liveReport.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {chk.status === 'pass' ? (
                        <CheckCircle2
                          className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
                          aria-hidden="true"
                        />
                      ) : chk.status === 'warn' ? (
                        <ShieldAlert
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">{chk.label[language]}</p>
                        {chk.status !== 'pass' && (
                          <p className="text-[11px] text-slate-500">{chk.detail[language]}</p>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-bold text-slate-700">
                      {chk.value}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* BULK CSV VERIFIER */}
      {subTab === 'bulk' && (
        <div className="mt-5 space-y-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="bulk-phone-input" className="text-xs font-bold text-slate-800">
                {t('bulkInputLabel')}
              </label>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('bulkUploadLabel')}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
            <textarea
              id="bulk-phone-input"
              rows={5}
              value={bulkInput}
              onChange={(e) => setBulkInput(e.target.value)}
              placeholder={'+91 98352 41768\n9431209876\n9876543210\n9835241768'}
              className="mt-2 w-full rounded-xl border border-slate-300 p-3 font-mono text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleBulkVerify()}
              disabled={checkingBulk || !bulkInput.trim()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-55"
            >
              <SearchCheck className="h-4 w-4" aria-hidden="true" />
              <span>{checkingBulk ? t('checkingLabel') : t('runBulkVerify')}</span>
            </button>
            {bulkSummary && bulkSummary.rows.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{t('exportCsv')}</span>
              </button>
            )}
          </div>

          {bulkSummary && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                  <p className="text-[11px] font-semibold text-slate-500">{t('totalLabel')}</p>
                  <p className="font-mono text-lg font-extrabold text-slate-900">
                    {bulkSummary.totalParsed}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center">
                  <p className="text-[11px] font-semibold text-emerald-700">{t('verdictValid')}</p>
                  <p className="font-mono text-lg font-extrabold text-emerald-900">
                    {bulkSummary.validCount}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-center">
                  <p className="text-[11px] font-semibold text-amber-800">{t('verdictCaution')}</p>
                  <p className="font-mono text-lg font-extrabold text-amber-950">
                    {bulkSummary.cautionCount}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-center">
                  <p className="text-[11px] font-semibold text-rose-700">{t('verdictInvalid')}</p>
                  <p className="font-mono text-lg font-extrabold text-rose-900">
                    {bulkSummary.invalidCount}
                  </p>
                </div>
                <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center sm:col-span-1">
                  <p className="text-[11px] font-semibold text-slate-500">
                    {t('duplicatesLabel')}
                  </p>
                  <p className="font-mono text-lg font-extrabold text-slate-900">
                    {bulkSummary.duplicateCount}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(['all', 'valid', 'caution', 'invalid', 'duplicate'] as const).map((flt) => (
                  <button
                    key={flt}
                    type="button"
                    onClick={() => setBulkFilter(flt)}
                    className={`min-h-[34px] rounded-lg border px-3 py-1 text-xs font-bold transition ${
                      bulkFilter === flt
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {flt === 'all'
                      ? t('filterAll')
                      : flt === 'valid'
                        ? t('verdictValid')
                        : flt === 'caution'
                          ? t('verdictCaution')
                          : flt === 'invalid'
                            ? t('verdictInvalid')
                            : t('duplicateBadge')}
                  </button>
                ))}
              </div>

              <div className="max-h-96 overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">{t('mobileNumber')}</th>
                      <th className="px-3 py-2">{t('trustScoreLabel')}</th>
                      <th className="px-3 py-2">{t('operatorOriginal')}</th>
                      <th className="px-3 py-2">{t('verdictValid')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBulkRows.map((row) => (
                      <tr key={row.rowIndex} className={row.isDuplicate ? 'bg-amber-50/40' : ''}>
                        <td className="px-3 py-2 font-mono text-slate-500">{row.rowIndex}</td>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                          {row.report.e164 || row.raw}
                          {row.isDuplicate && (
                            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-sans text-[10px] font-bold text-amber-900">
                              {t('duplicateBadge')} #{row.duplicateOfRow}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono font-bold tabular-nums">
                          {row.report.trustScore}/100
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {row.report.telecom?.operator || '—'}
                        </td>
                        <td className="px-3 py-2 font-bold">
                          <span
                            className={
                              row.report.verdict === 'valid'
                                ? 'text-emerald-700'
                                : row.report.verdict === 'caution'
                                  ? 'text-amber-700'
                                  : 'text-rose-700'
                            }
                          >
                            {row.report.verdict === 'valid'
                              ? t('verdictValid')
                              : row.report.verdict === 'caution'
                                ? t('verdictCaution')
                                : t('verdictInvalid')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* MASKED HISTORY */}
      {subTab === 'history' && (
        <div className="mt-5 space-y-3">
          {history.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
              {t('noHistoryYet')}
            </div>
          ) : (
            <>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setHistory([]);
                    saveMaskedHistory([]);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('clearHistory')}</span>
                </button>
              </div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-bold text-slate-900">{item.maskedDisplay}</p>
                      <p className="text-[11px] text-slate-500">
                        {item.operator} · {item.circle}
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <span
                        className={`font-extrabold ${
                          item.verdict === 'valid'
                            ? 'text-emerald-700'
                            : item.verdict === 'caution'
                              ? 'text-amber-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {item.trustScore}/100
                      </span>
                      <p className="font-sans text-[10px] text-slate-400">
                        {new Date(item.checkedAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};
