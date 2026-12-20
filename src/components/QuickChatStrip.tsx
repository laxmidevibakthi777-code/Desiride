import React, { useEffect, useRef } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { AppRole, QuickMessage } from '../types/ride';
import { playRideAlertTone } from '../utils/soundAlerts';

interface QuickChatStripProps {
  messages: QuickMessage[];
  role: AppRole;
  onSend: (text: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

export const QuickChatStrip: React.FC<QuickChatStripProps> = ({
  messages,
  role,
  onSend,
  disabled = false,
  compact = false,
}) => {
  const { t } = useLanguage();
  const prevCountRef = useRef(messages.length);

  // Play subtle alert tone when the other party sends a new quick message
  useEffect(() => {
    if (messages.length > prevCountRef.current) {
      const latest = messages[messages.length - 1];
      if (latest && latest.senderRole !== role) {
        playRideAlertTone('message');
      }
    }
    prevCountRef.current = messages.length;
  }, [messages, role]);

  const chips =
    role === 'rider'
      ? [
          t('msgRiderAtPickup'),
          t('msgRiderMainGate'),
          t('msgRiderCalling'),
          t('msgRiderWait2Min'),
        ]
      : [
          t('msgDriver2MinAway'),
          t('msgDriverReached'),
          t('msgDriverSharePin'),
          t('msgDriverTraffic'),
        ];

  const recentMessages = messages.slice(-3);

  return (
    <div
      data-testid={`quick-chat-${role}`}
      className={`rounded-xl border border-slate-200 bg-slate-50/80 ${compact ? 'p-2.5' : 'p-3.5'}`}
    >
      <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
        <MessageSquare className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
        <span>{t('quickChatTitle')}</span>
      </div>

      {recentMessages.length > 0 ? (
        <ul className="mt-2 space-y-1.5" aria-label={t('quickChatTitle')}>
          {recentMessages.map((msg) => {
            const isMine = msg.senderRole === role;
            return (
              <li
                key={msg.id}
                className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                    isMine
                      ? 'bg-slate-900 text-white'
                      : 'border border-emerald-200 bg-white text-slate-900'
                  }`}
                >
                  <span className={`mr-1.5 text-[10px] font-extrabold ${isMine ? 'text-amber-300' : 'text-emerald-700'}`}>
                    {isMine ? 'You' : msg.senderName.split(' ')[0]}
                  </span>
                  <span>{msg.text}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-1 text-[11px] text-slate-500">{t('noMessagesYet')}</p>
      )}

      <div className="mt-2 flex flex-wrap gap-1.5">
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={disabled}
            onClick={() => onSend(chip)}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 transition hover:border-emerald-700 hover:bg-emerald-50 hover:text-emerald-950 disabled:opacity-50"
          >
            <Send className="h-3 w-3 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{chip}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
