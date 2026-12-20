import React, { useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useRideContext } from '../context/RideContext';
import { calculateDistanceKm, calculateApproxRoadDistanceKm, calculateFare } from '../utils/rideLogic';
import { CONFIG } from '../config';

interface CoordinateCalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPickup?: { lat: number; lng: number };
  initialDrop?: { lat: number; lng: number };
}

export const CoordinateCalculatorModal: React.FC<CoordinateCalculatorModalProps> = ({
  isOpen,
  onClose,
  initialPickup = CONFIG.TOWN_DEFAULT_CENTER,
  initialDrop = { lat: CONFIG.TOWN_DEFAULT_CENTER.lat + 0.015, lng: CONFIG.TOWN_DEFAULT_CENTER.lng + 0.02 },
}) => {
  const { t } = useLanguage();
  const { fareSettings } = useRideContext();

  const [pickupLat, setPickupLat] = useState<string>(initialPickup.lat.toString());
  const [pickupLng, setPickupLng] = useState<string>(initialPickup.lng.toString());
  const [dropLat, setDropLat] = useState<string>(initialDrop.lat.toString());
  const [dropLng, setDropLng] = useState<string>(initialDrop.lng.toString());

  if (!isOpen) return null;

  const pLat = parseFloat(pickupLat) || CONFIG.TOWN_DEFAULT_CENTER.lat;
  const pLng = parseFloat(pickupLng) || CONFIG.TOWN_DEFAULT_CENTER.lng;
  const dLat = parseFloat(dropLat) || (CONFIG.TOWN_DEFAULT_CENTER.lat + 0.015);
  const dLng = parseFloat(dropLng) || (CONFIG.TOWN_DEFAULT_CENTER.lng + 0.02);

  const pCoords = { lat: pLat, lng: pLng };
  const dCoords = { lat: dLat, lng: dLng };

  const straightKm = calculateDistanceKm(pCoords, dCoords);
  const roadKm = calculateApproxRoadDistanceKm(pCoords, dCoords);

  const bikeFare = calculateFare('bike', roadKm, fareSettings);
  const autoFare = calculateFare('auto', roadKm, fareSettings);
  const erickFare = calculateFare('erickshaw', roadKm, fareSettings);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl dark:bg-zinc-900 dark:text-zinc-100">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-4 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 font-bold">
              🗺️
            </span>
            <h2 className="text-lg font-bold">{t('coordCalculator')}</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Pickup Coords */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              {t('pickupCoords')}
            </label>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.0001"
                value={pickupLat}
                onChange={(e) => setPickupLat(e.target.value)}
                placeholder="Latitude"
                className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800"
              />
              <input
                type="number"
                step="0.0001"
                value={pickupLng}
                onChange={(e) => setPickupLng(e.target.value)}
                placeholder="Longitude"
                className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800"
              />
            </div>
          </div>

          {/* Drop Coords */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              {t('dropCoords')}
            </label>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.0001"
                value={dropLat}
                onChange={(e) => setDropLat(e.target.value)}
                placeholder="Latitude"
                className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800"
              />
              <input
                type="number"
                step="0.0001"
                value={dropLng}
                onChange={(e) => setDropLng(e.target.value)}
                placeholder="Longitude"
                className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800"
              />
            </div>
          </div>

          {/* Automatic Calculation Results */}
          <div className="rounded-xl bg-emerald-50 p-4 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
            <div className="flex justify-between items-center text-sm font-medium text-emerald-900 dark:text-emerald-200">
              <span>{t('calculatedDistance')} (Road):</span>
              <span className="text-xl font-extrabold text-emerald-700 dark:text-emerald-300">
                {roadKm} km
              </span>
            </div>
            <div className="mt-1 flex justify-between text-xs text-emerald-700/80 dark:text-emerald-400/80">
              <span>Straight-line (Haversine): {straightKm} km</span>
              <span>Automatic Coords Algorithm</span>
            </div>
          </div>

          {/* Fare Estimates */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400 mb-2">
              {t('townRates')}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-center dark:border-zinc-800 dark:bg-zinc-800/60">
                <div className="text-lg">🏍️</div>
                <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Bike</div>
                <div className="mt-1 font-bold text-emerald-600 dark:text-emerald-400">₹{bikeFare.totalFare}</div>
              </div>
              <div className="rounded-xl border border-emerald-500 bg-emerald-50/50 p-3 text-center dark:bg-emerald-950/40">
                <div className="text-lg">🛺</div>
                <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Auto</div>
                <div className="mt-1 font-bold text-emerald-600 dark:text-emerald-400">₹{autoFare.totalFare}</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-center dark:border-zinc-800 dark:bg-zinc-800/60">
                <div className="text-lg">⚡</div>
                <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400">E-Rickshaw</div>
                <div className="mt-1 font-bold text-emerald-600 dark:text-emerald-400">₹{erickFare.totalFare}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            onClick={onClose}
            className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white shadow-md hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
          >
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  );
};
