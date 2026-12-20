import React, { useState } from 'react';
import { useRideContext } from '../context/RideContext';
import { ShieldCheck, Users, CarFront, IndianRupee, CheckCircle2, Ban, Clock } from 'lucide-react';
import type { RideRequest, UserProfile } from '../types/ride';

export const AdminPanel: React.FC = () => {
  const { allRides = [], allDrivers = [], approveDriver, blockDriver } = useRideContext();
  const [activeTab, setActiveTab] = useState<'drivers' | 'rides' | 'stats'>('drivers');

  const pendingDrivers = allDrivers.filter((d: UserProfile) => !d.isApproved && !d.isBlocked);
  const approvedDrivers = allDrivers.filter((d: UserProfile) => d.isApproved && !d.isBlocked);

  // Today stats
  const todayStart = new Date().setHours(0, 0, 0, 0);
  const todaysRides = allRides.filter((r: RideRequest) => r.createdAt >= todayStart);
  const completedToday = todaysRides.filter((r: RideRequest) => r.status === 'completed');
  const totalCashVolume = completedToday.reduce((sum, r) => sum + r.fareInr, 0);

  return (
    <div className="space-y-6">
      {/* Admin Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 to-slate-800 p-6 text-white shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500 text-slate-950 font-extrabold text-xl shadow-lg">
            🛡️
          </div>
          <div>
            <h1 className="font-display text-xl font-extrabold sm:text-2xl">
              DesiRide Admin Dispatch Hub
            </h1>
            <p className="mt-0.5 text-xs text-slate-300">
              Manage partner drivers, monitor live town dispatch, and view daily cash volume.
            </p>
          </div>
        </div>

        {/* Quick Stats Grid */}
        <div className="mt-6 grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-slate-800/80 p-3.5 border border-slate-700">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold">
              <CarFront className="h-4 w-4 text-emerald-400" />
              <span>Today’s Rides</span>
            </div>
            <p className="mt-1 text-xl font-extrabold tabular-nums">{todaysRides.length}</p>
          </div>
          <div className="rounded-xl bg-slate-800/80 p-3.5 border border-slate-700">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold">
              <IndianRupee className="h-4 w-4 text-amber-400" />
              <span>Cash Volume</span>
            </div>
            <p className="mt-1 text-xl font-extrabold tabular-nums text-amber-300">₹{totalCashVolume}</p>
          </div>
          <div className="rounded-xl bg-slate-800/80 p-3.5 border border-slate-700">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold">
              <Users className="h-4 w-4 text-blue-400" />
              <span>Active Drivers</span>
            </div>
            <p className="mt-1 text-xl font-extrabold tabular-nums">{approvedDrivers.length}</p>
          </div>
        </div>
      </div>

      {/* Admin Navigation Tabs */}
      <div className="flex gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('drivers')}
          className={`rounded-xl px-4 py-2.5 text-xs font-bold transition ${
            activeTab === 'drivers'
              ? 'bg-slate-900 text-white shadow-md'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          Partner Drivers ({pendingDrivers.length} pending)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('rides')}
          className={`rounded-xl px-4 py-2.5 text-xs font-bold transition ${
            activeTab === 'rides'
              ? 'bg-slate-900 text-white shadow-md'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          All Rides ({allRides.length})
        </button>
      </div>

      {/* Tab 1: Partner Drivers Approval */}
      {activeTab === 'drivers' && (
        <div className="space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900">
            Pending Driver Approvals
          </h2>
          {pendingDrivers.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-500">
              <ShieldCheck className="mx-auto h-10 w-10 text-emerald-600 mb-2" />
              <p className="text-sm font-bold">No pending driver verifications.</p>
              <p className="text-xs text-slate-400 mt-1">All registered drivers are approved.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {pendingDrivers.map((driver: UserProfile) => (
                <div
                  key={driver.uid}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-base font-bold text-slate-900">{driver.name}</p>
                      <p className="text-xs font-mono text-slate-500">{driver.phone}</p>
                    </div>
                    <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-700">
                      Pending Verification
                    </span>
                  </div>

                  <div className="rounded-xl bg-slate-50 p-3 text-xs space-y-1">
                    <p className="font-medium text-slate-700">
                      Vehicle: <span className="font-bold uppercase text-slate-900">{driver.vehicleType}</span>
                    </p>
                    <p className="font-medium text-slate-700">
                      Vehicle No: <span className="font-mono font-bold text-slate-900">{driver.vehicleNumber || 'Not provided'}</span>
                    </p>
                  </div>

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => approveDriver(driver.uid, true)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => blockDriver(driver.uid, true)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
                    >
                      <Ban className="h-4 w-4" />
                      <span>Block</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Approved Drivers list */}
          <div className="pt-4">
            <h3 className="font-display text-sm font-bold text-slate-900 mb-3">
              Approved Partner Drivers ({approvedDrivers.length})
            </h3>
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white overflow-hidden">
              {approvedDrivers.map((driver: UserProfile) => (
                <div key={driver.uid} className="flex items-center justify-between p-4 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">{driver.name} <span className="text-slate-400 font-normal">({driver.phone})</span></p>
                    <p className="text-slate-500 uppercase font-mono mt-0.5">{driver.vehicleType} · {driver.vehicleNumber || 'No number'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => approveDriver(driver.uid, false)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: All Rides */}
      {activeTab === 'rides' && (
        <div className="space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900">
            Town Ride History & Live Status
          </h2>
          {allRides.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-500">
              <Clock className="mx-auto h-10 w-10 text-slate-400 mb-2" />
              <p className="text-sm font-bold">No rides recorded yet.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {allRides.map((ride: RideRequest) => (
                <div key={ride.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-900">#{ride.id.slice(-6).toUpperCase()}</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${
                        ride.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-800'
                          : ride.status === 'started'
                          ? 'bg-blue-100 text-blue-800'
                          : ride.status === 'accepted'
                          ? 'bg-amber-100 text-amber-800'
                          : ride.status === 'searching'
                          ? 'bg-purple-100 text-purple-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {ride.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700">
                    <p><strong className="text-slate-900">Rider:</strong> {ride.riderName} ({ride.riderPhone})</p>
                    <p className="mt-0.5 truncate"><strong className="text-slate-900">Route:</strong> {ride.pickupLandmark} → {ride.dropLandmark}</p>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                    <span className="font-mono text-slate-500">{new Date(ride.createdAt).toLocaleTimeString()}</span>
                    <span className="font-bold text-emerald-700">₹{ride.fareInr} ({ride.vehicleType}) {ride.startPin ? `· PIN: ${ride.startPin}` : ''}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
