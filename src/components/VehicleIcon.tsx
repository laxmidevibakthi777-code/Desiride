import React from 'react';
import type { VehicleId } from '../types/ride';

interface VehicleIconProps {
  type: VehicleId;
  className?: string;
}

export const VehicleIcon: React.FC<VehicleIconProps> = ({ type, className = 'h-10 w-10' }) => {
  if (type === 'bike') {
    return (
      <svg viewBox="0 0 64 48" fill="none" className={className} aria-hidden="true">
        <circle cx="14" cy="34" r="9" stroke="#0F172A" strokeWidth="3.5" fill="#F8FAFC" />
        <circle cx="50" cy="34" r="9" stroke="#0F172A" strokeWidth="3.5" fill="#F8FAFC" />
        <path
          d="M14 34L25 20H37L46 34M25 20L21 13H15M37 20L41 12H48"
          stroke="#0F172A"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="23" y="16" width="14" height="6" rx="3" fill="#D97706" />
      </svg>
    );
  }

  if (type === 'erickshaw') {
    return (
      <svg viewBox="0 0 64 48" fill="none" className={className} aria-hidden="true">
        <path d="M12 10H46L50 24H14L12 10Z" fill="#ECFDF5" stroke="#047857" strokeWidth="3" strokeLinejoin="round" />
        <path d="M10 24H52V33H10V24Z" fill="#047857" />
        <rect x="18" y="14" width="11" height="8" rx="1.5" fill="#0F172A" />
        <rect x="32" y="14" width="11" height="8" rx="1.5" fill="#0F172A" />
        <circle cx="18" cy="36" r="7" fill="#F8FAFC" stroke="#0F172A" strokeWidth="3.5" />
        <circle cx="46" cy="36" r="7" fill="#F8FAFC" stroke="#0F172A" strokeWidth="3.5" />
      </svg>
    );
  }

  // Auto Rickshaw (classic black & yellow/amber Indian auto)
  return (
    <svg viewBox="0 0 64 48" fill="none" className={className} aria-hidden="true">
      <path d="M14 11C14 8.8 15.8 7 18 7H42C47.5 7 52 11.5 52 17V24H14V11Z" fill="#F59E0B" stroke="#0F172A" strokeWidth="3" />
      <path d="M10 24H54V33H10V24Z" fill="#0F172A" />
      <rect x="19" y="12" width="12" height="9" rx="2" fill="#F8FAFC" stroke="#0F172A" strokeWidth="2" />
      <path d="M36 12H43C45.5 12 47 14 47 17V21H36V12Z" fill="#E0F2FE" stroke="#0F172A" strokeWidth="2" />
      <circle cx="17" cy="36" r="7" fill="#F8FAFC" stroke="#0F172A" strokeWidth="3.5" />
      <circle cx="47" cy="36" r="7" fill="#F8FAFC" stroke="#0F172A" strokeWidth="3.5" />
    </svg>
  );
};
