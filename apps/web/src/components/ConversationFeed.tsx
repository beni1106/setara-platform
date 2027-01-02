'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  MessageSquareText,
  RefreshCw,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ClarificationOption,
  ClarificationPrompt,
  SessionMessage,
} from '../types/setara';
import { cn, formatRupiah, formatTimeID } from '../utils/format';

interface ConversationFeedProps {
  messages: SessionMessage[];
  isProcessing?: boolean;
  onSelectClarificationOption: (
    messageId: string,
    promptId: string,
    option: ClarificationOption
  ) => void;
}

export function ConversationFeed({
  messages,
  isProcessing = false,
  onSelectClarificationOption,
}: ConversationFeedProps) {
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const handleToggleTts = (message: SessionMessage) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    if (speakingMessageId === message.id) {
      window.speechSynthesis.cancel();
      setSpeakingMessageId(null);
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message.content);
    utterance.lang = 'id-ID';
    utterance.rate = 0.96;
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = () => setSpeakingMessageId(null);
    setSpeakingMessageId(message.id);
    window.speechSynthesis.speak(utterance);
  };

  return (
    <section
      aria-label="Riwayat komunikasi dan klarifikasi"
      aria-live="polite"
      className="space-y-3"
    >
      <div className="flex items-center justify-between gap-4 px-0.5">
        <h2 className="font-display text-sm font-extrabold tracking-tight text-ink">
          Alur Komunikasi
        </h2>
        <span className="font-mono text-xs font-medium text-ink-secondary tabular-nums">
          {messages.length} pesan
        </span>
      </div>

      <div className="space-y-3">
        {messages.map((message) => {
          const isCustomer = message.role === 'customer';
          const isCashier = message.role === 'cashier';
          const isAgent = message.role === 'agent';

          return (
            <article
              key={message.id}
              className={cn(
                'nb-card-sm rounded-xl p-3.5 sm:p-4',
                isCustomer && 'ml-0 bg-accent-soft sm:ml-10',
                isAgent &&
                  (message.highlightType === 'warning'
                    ? 'bg-status-warn-bg'
                    : message.highlightType === 'error'
                    ? 'bg-status-err-bg'
                    : 'bg-surface'),
                isCashier && 'bg-status-ok-bg'
              )}
            >
              {/* Role & quiet unboxed metadata header */}
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {isCustomer && (
                    <User className="h-4 w-4 shrink-0 text-ink" strokeWidth={2.4} aria-hidden="true" />
                  )}
                  {isAgent &&
                    (message.highlightType === 'warning' ||
                    message.highlightType === 'error' ? (
                      <AlertTriangle
                        className="h-4 w-4 shrink-0 text-ink"
                        strokeWidth={2.4}
                        aria-hidden="true"
                      />
                    ) : (
                      <Bot className="h-4 w-4 shrink-0 text-ink" strokeWidth={2.4} aria-hidden="true" />
                    ))}
                  {isCashier && (
                    <MessageSquareText
                      className="h-4 w-4 shrink-0 text-ink"
                      strokeWidth={2.4}
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-display text-xs font-extrabold text-ink sm:text-sm">
                    {isCustomer
                      ? 'Anda'
                      : isCashier
                      ? 'Kasir'
                      : 'Asisten SETARA'}
                  </span>
                  <span className="text-xs font-bold text-ink-muted" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-medium text-ink-secondary">
                    {isCustomer
                      ? message.inputMode === 'voice'
                        ? 'Suara'
                        : message.inputMode === 'menu'
                        ? 'Menu'
                        : 'Teks'
                      : isCashier
                      ? 'Balasan langsung'
                      : 'Klarifikasi'}
                  </span>
                  {message.timestamp && (
                    <>
                      <span className="text-xs font-bold text-ink-muted" aria-hidden="true">
                        ·
                      </span>
                      <time
                        suppressHydrationWarning
                        className="font-mono text-xs text-ink-secondary tabular-nums"
                      >
                        {formatTimeID(message.timestamp)}
                      </time>
                    </>
                  )}
                </div>

                {/* Optional TTS playback button with permanent text caption guarantee */}
                {(isCashier || isAgent) && (
                  <button
                    type="button"
                    onClick={() => handleToggleTts(message)}
                    aria-label={
                      speakingMessageId === message.id
                        ? 'Hentikan pembacaan suara'
                        : 'Putar pesan sebagai suara'
                    }
                    className="nb-btn-flat inline-flex min-h-[32px] items-center gap-1 rounded-md bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:bg-highlight cursor-pointer"
                  >
                    {speakingMessageId === message.id ? (
                      <>
                        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Suara</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Message body — always readable as text */}
              <p className="max-w-[68ch] text-sm font-medium leading-relaxed text-ink sm:text-[15px]">
                {message.content}
              </p>

              {/* Revision callout note if present */}
              {message.highlightType === 'revision' && (
                <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-ink bg-highlight px-2.5 py-1 text-xs font-bold text-ink">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Versi diperbarui — tinjau ulang sebelum menyetujui</span>
                </div>
              )}

              {/* Interactive clarification cards */}
              {message.clarifications && message.clarifications.length > 0 && (
                <div className="mt-3.5 space-y-3 border-t-2 border-ink pt-3.5">
                  {message.clarifications.map((prompt: ClarificationPrompt) => (
                    <div key={prompt.id} className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-extrabold text-ink sm:text-sm">
                          {prompt.question}
                        </p>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 text-xs font-bold',
                            prompt.resolved ? 'text-status-ok' : 'text-status-warn'
                          )}
                        >
                          {prompt.resolved ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Terjawab</span>
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Pilih satu</span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {prompt.options.map((option) => {
                          const isSelected = prompt.selectedOptionId === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              disabled={!option.available}
                              onClick={() =>
                                onSelectClarificationOption(message.id, prompt.id, option)
                              }
                              aria-pressed={isSelected}
                              className={cn(
                                'nb-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-extrabold sm:text-sm cursor-pointer disabled:opacity-50',
                                isSelected
                                  ? 'bg-ink text-canvas'
                                  : 'bg-highlight text-ink hover:bg-[#ffe033]'
                              )}
                            >
                              <span>{option.label}</span>
                              {option.priceDelta !== undefined &&
                                option.priceDelta > 0 &&
                                option.meta?.kind !== 'replace_item' && (
                                  <span
                                    className={cn(
                                      'font-mono text-xs tabular-nums',
                                      isSelected ? 'text-highlight' : 'text-ink-secondary'
                                    )}
                                  >
                                    +{formatRupiah(option.priceDelta)}
                                  </span>
                                )}
                              {option.meta?.kind === 'replace_item' &&
                                option.priceDelta !== undefined && (
                                  <span
                                    className={cn(
                                      'font-mono text-xs tabular-nums',
                                      isSelected ? 'text-highlight' : 'text-ink-secondary'
                                    )}
                                  >
                                    {formatRupiah(option.priceDelta)}
                                  </span>
                                )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </article>
          );
        })}

        {isProcessing && (
          <div
            role="status"
            aria-live="polite"
            className="nb-card-sm flex items-center gap-2.5 rounded-xl bg-highlight p-3.5 text-xs font-extrabold text-ink sm:text-sm"
          >
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>Sedang memproses pesanan…</span>
          </div>
        )}
      </div>
    </section>
  );
}
