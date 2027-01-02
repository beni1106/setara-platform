'use client';

import { type CSSProperties, useEffect, useState } from 'react';
import { CheckCircle2, Sparkles } from 'lucide-react';
import { OrderTicket } from '../types/setara';
import { cn } from '../utils/format';

interface TicketIssuedOverlayProps {
  ticket: OrderTicket | null;
}

interface ConfettiPiece {
  id: number;
  color: string;
  shape: 'square' | 'bar' | 'diamond';
  tx: string;
  ty: string;
  rot: string;
  delay: string;
  size: string;
}

const CONFETTI_PIECES: ConfettiPiece[] = [
  { id: 1, color: 'bg-accent', shape: 'square', tx: '-240px', ty: '-140px', rot: '-210deg', delay: '0ms', size: 'h-4 w-4' },
  { id: 2, color: 'bg-highlight', shape: 'bar', tx: '-180px', ty: '-210px', rot: '185deg', delay: '40ms', size: 'h-3 w-7' },
  { id: 3, color: 'bg-status-ok-solid', shape: 'diamond', tx: '-110px', ty: '-160px', rot: '-140deg', delay: '20ms', size: 'h-4 w-4' },
  { id: 4, color: 'bg-surface', shape: 'square', tx: '-40px', ty: '-220px', rot: '260deg', delay: '60ms', size: 'h-3.5 w-3.5' },
  { id: 5, color: 'bg-accent', shape: 'bar', tx: '50px', ty: '-200px', rot: '-240deg', delay: '30ms', size: 'h-3 w-8' },
  { id: 6, color: 'bg-highlight', shape: 'square', tx: '130px', ty: '-170px', rot: '190deg', delay: '10ms', size: 'h-4 w-4' },
  { id: 7, color: 'bg-status-ok-solid', shape: 'bar', tx: '210px', ty: '-130px', rot: '150deg', delay: '50ms', size: 'h-3 w-7' },
  { id: 8, color: 'bg-surface', shape: 'diamond', tx: '260px', ty: '-80px', rot: '-190deg', delay: '70ms', size: 'h-4 w-4' },
  { id: 9, color: 'bg-highlight', shape: 'diamond', tx: '-260px', ty: '-60px', rot: '140deg', delay: '80ms', size: 'h-4 w-4' },
  { id: 10, color: 'bg-status-ok-solid', shape: 'square', tx: '-150px', ty: '-80px', rot: '-280deg', delay: '90ms', size: 'h-3.5 w-3.5' },
  { id: 11, color: 'bg-accent', shape: 'diamond', tx: '160px', ty: '-75px', rot: '230deg', delay: '85ms', size: 'h-3.5 w-3.5' },
  { id: 12, color: 'bg-ink', shape: 'square', tx: '-75px', ty: '-130px', rot: '175deg', delay: '55ms', size: 'h-3 w-3' },
  { id: 13, color: 'bg-ink', shape: 'bar', tx: '95px', ty: '-125px', rot: '-165deg', delay: '45ms', size: 'h-2.5 w-6' },
  { id: 14, color: 'bg-accent', shape: 'square', tx: '20px', ty: '-150px', rot: '120deg', delay: '75ms', size: 'h-3.5 w-3.5' },
];

export function TicketIssuedOverlay({ ticket }: TicketIssuedOverlayProps) {
  const [dismissedTicketKey, setDismissedTicketKey] = useState<string | null>(null);
  const ticketKey = ticket ? `${ticket.ticketNumber}-${ticket.issuedAt}` : null;

  useEffect(() => {
    if (!ticketKey) return;

    const timer = window.setTimeout(() => {
      setDismissedTicketKey(ticketKey);
    }, 2650);

    return () => window.clearTimeout(timer);
  }, [ticketKey]);

  if (!ticket || !ticketKey || dismissedTicketKey === ticketKey) return null;

  return (
    <div
      key={ticketKey}
      aria-live="assertive"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      {/* Top Neo-Brutalist Stamp Confirmation Banner */}
      <div className="nb-anim-banner absolute left-1/2 top-20 flex items-center gap-3 rounded-xl border-2 border-ink bg-highlight px-5 py-3 shadow-[6px_6px_0_#111111]">
        <div className="nb-anim-check flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-status-ok-solid">
          <CheckCircle2 className="h-5 w-5 text-ink" strokeWidth={2.8} aria-hidden="true" />
        </div>
        <div className="whitespace-nowrap">
          <p className="font-display text-sm font-extrabold uppercase tracking-tight text-ink sm:text-base">
            Tiket Diterbitkan!
          </p>
          <p className="font-mono text-xs font-bold text-ink tabular-nums">
            {ticket.ticketNumber} · Versi {ticket.version} Disetujui
          </p>
        </div>
        <Sparkles className="hidden h-5 w-5 shrink-0 text-ink sm:block" strokeWidth={2.4} aria-hidden="true" />
      </div>

      {/* Center-Top Geometric Hard-Bordered Neo-Brutalist Confetti Burst */}
      <div
        aria-hidden="true"
        className="absolute left-1/2 top-36 -translate-x-1/2"
      >
        {CONFETTI_PIECES.map((piece) => (
          <span
            key={piece.id}
            style={
              {
                '--tx': piece.tx,
                '--ty': piece.ty,
                '--rot': piece.rot,
                '--delay': piece.delay,
              } as CSSProperties
            }
            className={cn(
              'nb-anim-confetti absolute left-0 top-0 border-2 border-ink shadow-[2px_2px_0_#111111]',
              piece.color,
              piece.size,
              piece.shape === 'diamond' && 'rotate-45',
              piece.shape === 'square' && 'rounded-[2px]',
              piece.shape === 'bar' && 'rounded-[2px]'
            )}
          />
        ))}
      </div>
    </div>
  );
}
