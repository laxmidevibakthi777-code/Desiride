import React, { useEffect, useRef, useState } from 'react';
import { CarFront, Compass, Globe, History, IndianRupee, Shield, ShieldCheck, User } from 'lucide-react';
import { CONFIG } from './config.js';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { RideProvider, useRideContext } from './context/RideContext';
import { AdminPortal } from './components/AdminPortal';
import { AuthGate } from './components/AuthGate';
import { DriverDashboard } from './components/DriverDashboard';
import { FirebaseStatusBanner } from './components/FirebaseStatusBanner';
import { MobileVerifierStudio } from './components/MobileVerifierStudio';
import { OfflineIndicator } from './components/OfflineIndicator';
import { CoordinateCalculatorModal } from './components/CoordinateCalculatorModal';
import { PastRides } from './components/PastRides';
import { ProfileModal } from './components/ProfileModal';
import { PWAInstallBanner } from './components/PWAInstallBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RiderFlow } from './components/RiderFlow';
import { VehicleIcon } from './components/VehicleIcon';
import { getVehicleConfig } from './utils/rideLogic';
import { getVehicleMaxSeats } from './utils/multiRideEngine';
import type { LanguageCode } from './utils/i18n';
import type { VehicleConfig } from './types/ride';

type MobileTab = 'home' | 'history' | 'rates' | 'verifier' | 'admin';

const TownRateDirectory: React.FC = () => {
  const [calcOpen, setCalcOpen] = useState(false);
  const { t } = useLanguage();
  const { fareSettings } = useRideContext();
  return (
    <>
      <section
        aria-label="Transparent town rate card"
        className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
      >
        <div className="border-b border-slate-100 pb-4">
          <h2 className="font-display text-base font-bold text-slate-900">
            {t('townRateCard')}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            {t('townRateSub')}
          </p>
          <button
            type="button"
            onClick={() => setCalcOpen(true)}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-left text-xs font-bold leading-snug text-emerald-800 transition hover:bg-emerald-100"
          >
            <span aria-hidden="true">📐</span>
            <span>{t('coordCalculator')}</span>
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {(CONFIG.VEHICLES as VehicleConfig[]).map((baseVehicle) => {
            const v = getVehicleConfig(baseVehicle.id, fareSettings);
            const seats = getVehicleMaxSeats(v.id);
            return (
              <div
                key={v.id}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3.5 first:pt-4 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <VehicleIcon type={v.id} className="h-9 w-12 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">{v.name}</p>
                    <p className="text-xs text-slate-500">
                      {seats} {seats === 1 ? t('seatLabel') : t('seatsLabel')} · {t('minFareShort')} ₹{v.minFare}
                    </p>
                  </div>
                </div>
                <p className="shrink-0 text-right text-xs font-bold text-slate-800 tabular-nums">
                  ₹{v.baseFare} {t('baseLabel')} + ₹{v.perKmRate}/km
                </p>
              </div>
            );
          })}
        </div>

        <div className="mt-5 border-t border-slate-100 pt-4">
          <p className="text-xs font-bold text-slate-800">{t('townCoverage')}</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            {CONFIG.POPULAR_LANDMARKS.map((l) => l.name).join(' · ')}
          </p>
        </div>
      </section>

      <CoordinateCalculatorModal
        isOpen={calcOpen}
        onClose={() => setCalcOpen(false)}
      />
    </>
  );
};

const AppShell: React.FC = () => {
  const { language, setLanguage, t } = useLanguage();
  const {
    authState,
    userProfile,
    role,
    incomingDriverRides,
    activeDriverRide,
  } = useRideContext();

  const [mobileTab, setMobileTab] = useState<MobileTab>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('admin') === '1' || window.location.hash === '#admin') {
        return 'admin';
      }
    }
    return 'home';
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const prevAuthStateRef = useRef(authState);

  useEffect(() => {
    const prev = prevAuthStateRef.current;
    prevAuthStateRef.current = authState;
    if ((prev === 'ready' || prev === 'needs_onboarding') && authState === 'signed_out') {
      setMobileTab('home');
    }
  }, [authState]);

  const isDriverMode = userProfile?.role === 'driver' || role === 'driver';
  const driverAlertCount = activeDriverRide ? 1 : incomingDriverRides.length;

  const openAdminPortalFromFooter = () => {
    setMobileTab(mobileTab === 'admin' ? 'home' : 'admin');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f7f5] text-slate-900">
      {/* Strict 3-Zone Top Navigation Bar + Language Selector */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-13 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <a
            href="/"
            onClick={(e) => {
              if (mobileTab !== 'home') {
                e.preventDefault();
                setMobileTab('home');
              }
            }}
            className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            {t('appName')}
          </a>

          {authState === 'ready' ? (
            <nav
              aria-label="Primary navigation"
              className="hidden items-center gap-7 md:flex"
            >
              <button
                type="button"
                onClick={() => setMobileTab('home')}
                className={`inline-flex min-h-[44px] items-center gap-1.5 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mobileTab === 'home'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <span>{isDriverMode ? t('driverDuty') : t('bookRide')}</span>
                {isDriverMode && driverAlertCount > 0 && (
                  <span className="font-mono text-xs font-bold text-amber-700 tabular-nums">
                    ({driverAlertCount})
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('history')}
                className={`inline-flex min-h-[44px] items-center gap-1.5 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mobileTab === 'history'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <span>{t('pastRides')}</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('rates')}
                className={`inline-flex min-h-[44px] items-center gap-1.5 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  mobileTab === 'rates'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <span>{t('townRates')}</span>
              </button>

              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                className="inline-flex min-h-[44px] items-center text-sm font-semibold text-slate-500 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                {t('account')}
              </button>
            </nav>
          ) : (
            <nav
              aria-label="Overview sections"
              className="hidden items-center gap-7 md:flex"
            >
              <a
                href="#fare-preview"
                onClick={() => setMobileTab('home')}
                className="text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                {t('navFixedFares')}
              </a>
              <a
                href="#town-stops"
                onClick={() => setMobileTab('home')}
                className="text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                {t('navTownStops')}
              </a>
            </nav>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {/* Functional Language Dropdown */}
            <div className="relative inline-flex items-center">
              <Globe className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as LanguageCode)}
                aria-label="Select language"
                className="min-h-[38px] max-w-[130px] rounded-xl border border-slate-300 bg-white pl-7 pr-6 text-xs font-bold text-slate-800 transition hover:bg-slate-50 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 sm:max-w-none sm:pl-8 sm:pr-7"
              >
                <option value="hi">हिंदी (Hindi)</option>
                <option value="hinglish">Hinglish</option>
                <option value="en">English</option>
              </select>
            </div>

            <PWAInstallButton />

            {authState === 'ready' && userProfile && (
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                aria-label="Open account settings"
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-900 transition hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <User className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <span className="max-w-[110px] truncate">{userProfile.name}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="flex-1">
        {mobileTab === 'admin' ? (
          <main className="mx-auto max-w-6xl space-y-4 px-4 py-4 sm:px-6 sm:py-6">
            {authState === 'ready' && <FirebaseStatusBanner />}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-8">
                <AdminPortal onBackToApp={() => setMobileTab('home')} />
              </div>
              <aside id="town-rates" className="hidden lg:col-span-4 lg:block">
                <TownRateDirectory />
              </aside>
            </div>
          </main>
        ) : authState !== 'ready' ? (
          <main>
            <AuthGate />
          </main>
        ) : (
          <main className="mx-auto max-w-6xl space-y-4 px-4 py-4 sm:px-6 sm:py-6">
            <FirebaseStatusBanner />

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-8">
                {mobileTab === 'verifier' ? (
                  <MobileVerifierStudio initialPhone={userProfile?.phone || ''} />
                ) : mobileTab === 'rates' ? (
                  <TownRateDirectory />
                ) : mobileTab === 'history' ? (
                  <PastRides />
                ) : isDriverMode ? (
                  <DriverDashboard onOpenAccount={() => setProfileOpen(true)} />
                ) : (
                  <RiderFlow onOpenAccount={() => setProfileOpen(true)} />
                )}
              </div>

              <aside id="town-rates" className="hidden lg:col-span-4 lg:block">
                <TownRateDirectory />
              </aside>
            </div>
          </main>
        )}
      </div>

      {/* Bottom Website Footer with Passkey Admin Portal Access */}
      <footer
        aria-label="Website footer"
        className={`border-t border-slate-200/90 bg-white/90 ${
          authState === 'ready' ? 'pb-20 md:pb-6' : 'pb-6'
        }`}
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 sm:px-6">
          <div className="text-xs text-slate-500">
            <span className="font-display font-bold text-slate-800">{t('appName')}</span>
          </div>

          <button
            type="button"
            id="footer-admin-portal"
            onClick={openAdminPortalFromFooter}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-extrabold transition ${
              mobileTab === 'admin'
                ? 'border-slate-300 bg-slate-100 text-slate-900 hover:bg-slate-200'
                : 'border-slate-300 bg-white text-slate-800 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-900'
            }`}
          >
            <Shield className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span>{mobileTab === 'admin' ? 'Back to App' : t('adminPortal')}</span>
          </button>
        </div>
      </footer>

      {/* Role-Specific Mobile Bottom Navigation Bar */}
      {authState === 'ready' && (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/90 bg-white/95 backdrop-blur-md md:hidden pb-safe"
        >
          <div className="mx-auto grid h-14 max-w-md grid-cols-4 items-center">
            <button
              type="button"
              onClick={() => setMobileTab('home')}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-bold transition whitespace-nowrap ${
                mobileTab === 'home'
                  ? 'text-slate-950'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {isDriverMode ? (
                <>
                  <CarFront
                    className={`h-4.5 w-4.5 ${mobileTab === 'home' ? 'text-emerald-700' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="max-w-full truncate">
                    {t('driverDuty')}{driverAlertCount > 0 ? ` (${driverAlertCount})` : ''}
                  </span>
                </>
              ) : (
                <>
                  <Compass
                    className={`h-4.5 w-4.5 ${mobileTab === 'home' ? 'text-amber-600' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="max-w-full truncate">{t('bookRide')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileTab('history')}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-bold transition whitespace-nowrap ${
                mobileTab === 'history'
                  ? 'text-slate-950'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <History
                className={`h-4.5 w-4.5 ${mobileTab === 'history' ? 'text-emerald-700' : ''}`}
                aria-hidden="true"
              />
              <span className="max-w-full truncate">{t('pastRides')}</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileTab('rates')}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-bold transition whitespace-nowrap ${
                mobileTab === 'rates'
                  ? 'text-slate-950'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <IndianRupee
                className={`h-4.5 w-4.5 ${mobileTab === 'rates' ? 'text-amber-600' : ''}`}
                aria-hidden="true"
              />
              <span className="max-w-full truncate">{t('rates')}</span>
            </button>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] font-bold text-slate-500 transition hover:text-slate-800 whitespace-nowrap"
            >
              <User className="h-4.5 w-4.5" aria-hidden="true" />
              <span className="max-w-full truncate">{t('account')}</span>
            </button>
          </div>
        </nav>
      )}

      <ProfileModal
        key={`${userProfile?.uid || 'anon'}-${profileOpen}`}
        isOpen={profileOpen}
        onClose={() => setProfileOpen(false)}
      />
      <PWAInstallBanner />
      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <LanguageProvider>
      <RideProvider>
        <AppShell />
      </RideProvider>
    </LanguageProvider>
  );
}
