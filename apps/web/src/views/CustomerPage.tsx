'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  History,
  Keyboard,
  MessageSquareText,
  Mic,
  RefreshCw,
  RotateCcw,
  Send,
  ShoppingBag,
  Square,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { ConversationFeed } from '../components/ConversationFeed';
import { ApiErrorBanner, NetworkStatusBanner } from '../components/NetworkStatusBanner';
import { OrderDraftPanel } from '../components/OrderDraftPanel';
import { OrderHistoryList } from '../components/OrderHistoryList';
import { type MascotState, SetaraMascot } from '../components/SetaraMascot';
import { TicketIssuedOverlay } from '../components/TicketIssuedOverlay';
import { DEMO_QUICK_UTTERANCES } from '../data/seedCatalog';
import {
  ApiErrorState,
  AppRoute,
  ClarificationOption,
  FulfillmentType,
  OrderDraft,
  OrderTicket,
  Product,
  RevisionChange,
  SelectedModifier,
  SessionMessage,
} from '../types/setara';
import { cn, formatRupiah } from '../utils/format';

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

const FALLBACK_VOICE_SAMPLES = [
  'Es kopi susu satu less sugar ya',
  'Saya mau pesan caffe latte panas dan butter croissant satu',
  'Kentang goreng satu yang pedas sedang buat makan di tempat',
  'Americano dingin dua dan banana bread satu bawa pulang',
];

const SHORT_DEMO_LABELS = [
  { label: 'Kopi susu less sugar', phrase: DEMO_QUICK_UTTERANCES[0] },
  { label: 'Latte + croissant', phrase: DEMO_QUICK_UTTERANCES[1] },
  { label: 'Kentang pedas sedang', phrase: DEMO_QUICK_UTTERANCES[2] },
  { label: 'Coklat klasik (habis)', phrase: DEMO_QUICK_UTTERANCES[3] },
];

interface CustomerPageProps {
  sessionCode: string;
  syncError: string | null;
  products: Product[];
  messages: SessionMessage[];
  draft: OrderDraft;
  ticket: OrderTicket | null;
  history: OrderTicket[];
  revisionAlert: string | null;
  isProcessing: boolean;
  isMutating: boolean;
  isApproving: boolean;
  isOnline: boolean;
  justReconnected: boolean;
  apiError: ApiErrorState | null;
  toast: { id: string; text: string; tone: 'ok' | 'warn' } | null;
  onDismissToast: () => void;
  onClearApiError: () => void;
  onRetryError?: () => void;
  onDismissRevisionAlert: () => void;
  onNavigate: (route: AppRoute) => void;
  onNewSession: () => void;
  onCustomerSubmit: (rawText: string, mode: 'voice' | 'text') => Promise<boolean>;
  onSelectClarificationOption: (
    messageId: string,
    promptId: string,
    option: ClarificationOption
  ) => Promise<void>;
  onAddProduct: (
    product: Product,
    quantity: number,
    modifiers: SelectedModifier[],
    note?: string
  ) => Promise<void>;
  onApplyRevision: (
    changes: RevisionChange[],
    revisionNote?: string,
    toastText?: string
  ) => Promise<void>;
  onApproveOrder: () => Promise<void>;
  onSttErrorToast: (msg: string) => void;
}

export function CustomerPage({
  sessionCode,
  syncError,
  products,
  messages,
  draft,
  ticket,
  history,
  revisionAlert,
  isProcessing,
  isMutating,
  isApproving,
  isOnline,
  justReconnected,
  apiError,
  toast,
  onDismissToast,
  onClearApiError,
  onRetryError,
  onDismissRevisionAlert,
  onNavigate,
  onNewSession,
  onCustomerSubmit,
  onSelectClarificationOption,
  onApplyRevision,
  onApproveOrder,
  onSttErrorToast,
}: CustomerPageProps) {
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isChatDrawerOpen, setIsChatDrawerOpen] = useState(false);
  const [isTextInputOpen, setIsTextInputOpen] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [pendingTranscript, setPendingTranscript] = useState('');
  const [transcriptSource, setTranscriptSource] = useState<'voice' | 'text'>('voice');
  const [textInput, setTextInput] = useState('');
  const [sttNotice, setSttNotice] = useState<string | null>(null);
  const [sampleCursor, setSampleCursor] = useState(0);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const summarySectionRef = useRef<HTMLElement | null>(null);

  const totalItemCount = draft.items.reduce(
    (sum, item) => (item.status === 'unavailable' ? sum : sum + item.quantity),
    0
  );
  const hasOrderSummary = draft.items.length > 0 || Boolean(ticket);

  // Latest AI or Cashier message shown inside the speech bubble above the mascot
  const latestReplyMessage = [...messages]
    .reverse()
    .find((m) => m.role === 'agent' || m.role === 'cashier');

  const mascotState: MascotState = isRecording
    ? 'listening'
    : isProcessing || isMutating || isApproving
    ? 'processing'
    : ticket
    ? 'approved'
    : apiError || !isOnline
    ? 'error'
    : 'idle';

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    if (pendingTranscript && transcriptInputRef.current) {
      transcriptInputRef.current.focus();
    }
  }, [pendingTranscript]);

  useEffect(() => {
    if (isTextInputOpen && textInputRef.current) {
      textInputRef.current.focus();
    }
  }, [isTextInputOpen]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore cleanup error
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopRecording = () => {
    setIsRecording(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore stop error
      }
      recognitionRef.current = null;
    }
  };

  const handleToggleMascotSpeech = () => {
    if (ticket || isProcessing || isApproving) {
      if (ticket) {
        summarySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }

    if (isRecording) {
      stopRecording();
      if (!pendingTranscript) {
        const sample = FALLBACK_VOICE_SAMPLES[sampleCursor % FALLBACK_VOICE_SAMPLES.length];
        setSampleCursor((c) => c + 1);
        setPendingTranscript(sample);
        setTranscriptSource('voice');
        setSttNotice('Periksa hasil transkrip sebelum dikirim.');
      }
      return;
    }

    setSttNotice(null);
    setIsTextInputOpen(false);
    setRecordingSeconds(0);

    const win = window as WindowWithSpeech;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const recognition = new SpeechRec();
        recognition.lang = 'id-ID';
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.maxAlternatives = 1;

        let capturedText = '';

        recognition.onresult = (event) => {
          const segments: string[] = [];
          for (let i = 0; i < event.results.length; i += 1) {
            const alt = event.results[i][0];
            if (alt?.transcript) segments.push(alt.transcript);
          }
          capturedText = segments.join(' ').trim();
          if (capturedText) {
            setPendingTranscript(capturedText);
            setTranscriptSource('voice');
          }
        };

        recognition.onerror = (event) => {
          setIsRecording(false);
          recognitionRef.current = null;
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            const msg = 'Izin mikrofon ditolak browser. Ketuk tombol Ketik di bawah.';
            setSttNotice(msg);
            onSttErrorToast(msg);
            setIsTextInputOpen(true);
          } else {
            const sample = FALLBACK_VOICE_SAMPLES[sampleCursor % FALLBACK_VOICE_SAMPLES.length];
            setSampleCursor((c) => c + 1);
            setPendingTranscript(sample);
            setTranscriptSource('voice');
            setSttNotice('Audio kurang jelas. Sunting contoh transkrip berikut sebelum kirim.');
          }
        };

        recognition.onend = () => {
          setIsRecording(false);
          recognitionRef.current = null;
          if (!capturedText) {
            setSttNotice('Ucapan belum tertangkap. Ketuk maskot lagi atau tekan Ketik.');
          }
        };

        recognitionRef.current = recognition;
        setIsRecording(true);
        recognition.start();
        return;
      } catch {
        // Fallback to simulated capture
      }
    }

    setIsRecording(true);
    setSttNotice('Mode simulasi suara aktif — ketuk maskot lagi untuk selesai.');
  };

  const handleConfirmTranscript = async () => {
    const trimmed = pendingTranscript.trim();
    if (!trimmed || isProcessing) return;
    if (!isOnline) {
      setSttNotice(
        'Tidak ada koneksi internet — pesan belum terkirim. Draf teks Anda tetap tersimpan.'
      );
      return;
    }
    const ok = await onCustomerSubmit(trimmed, transcriptSource);
    if (ok) {
      setPendingTranscript('');
      setSttNotice(null);
    }
  };

  const handleSendText = async () => {
    const value = textInput.trim();
    if (!value || isProcessing) return;
    if (!isOnline) {
      setSttNotice(
        'Tidak ada koneksi internet — pesan belum terkirim. Ketikan Anda tidak dihapus.'
      );
      return;
    }
    const ok = await onCustomerSubmit(value, 'text');
    if (ok) {
      setTextInput('');
      setIsTextInputOpen(false);
      setSttNotice(null);
    }
  };

  const handleToggleTts = (message: SessionMessage) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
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

  const mascotStageRef = useRef<HTMLElement | null>(null);

  const scrollToSummary = () => {
    summarySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const scrollToMascot = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const unresolvedClarifications =
    latestReplyMessage?.clarifications?.filter((c) => !c.resolved) ?? [];

  const bubbleToneClass =
    pendingTranscript !== ''
      ? 'bg-highlight-soft'
      : isRecording
      ? 'bg-highlight'
      : isProcessing || isMutating || isApproving
      ? 'bg-highlight-soft'
      : !isOnline
      ? 'bg-status-err-bg'
      : ticket
      ? 'bg-status-ok-solid'
      : latestReplyMessage?.role === 'cashier'
      ? 'bg-status-ok-bg'
      : latestReplyMessage?.highlightType === 'warning'
      ? 'bg-status-warn-bg'
      : latestReplyMessage?.highlightType === 'error'
      ? 'bg-status-err-bg'
      : 'bg-surface';

  const bubbleKey = pendingTranscript
    ? 'transcript-edit'
    : isRecording
    ? 'recording'
    : isProcessing
    ? 'processing'
    : ticket
    ? `ticket-${ticket.ticketNumber}`
    : latestReplyMessage?.id ?? 'welcome';

  const mascotCaption = isRecording
    ? `Mendengarkan · ${String(recordingSeconds).padStart(2, '0')}d — ketuk untuk selesai`
    : isProcessing || isMutating || isApproving
    ? 'Sedang mencatat pesanan Anda…'
    : ticket
    ? `Tiket ${ticket.ticketNumber} siap ditunjukkan ke kasir`
    : 'Ketuk maskot untuk bicara';

  const canResetSession =
    hasOrderSummary || messages.length > 1 || pendingTranscript !== '';

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip text-ink">
      {/* Slim Borderless Floating Top Bar */}
      <header className="sticky top-0 z-30 bg-canvas/80 backdrop-blur-md">
        <div className="mx-auto flex h-12 w-full max-w-5xl items-center justify-between gap-2 px-3 sm:h-[52px] sm:px-5 lg:px-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            title="Kembali ke pilih peran"
            className="inline-flex h-8 shrink-0 items-center rounded-md border-2 border-ink bg-highlight px-2.5 font-display text-sm font-extrabold tracking-tight text-ink shadow-[2px_2px_0_#111111] whitespace-nowrap transition-transform hover:-translate-y-[1px] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none cursor-pointer sm:h-9 sm:px-3 sm:text-[15px]"
          >
            SETARA
          </button>
          {sessionCode && (
            <span className="rounded-lg border-2 border-ink bg-surface px-2 py-1 text-xs font-bold">
              Sesi <strong aria-label="Kode sesi" className="font-mono">{sessionCode}</strong>
            </span>
          )}

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              aria-label={
                history.length > 0
                  ? `Riwayat pesanan (${history.length})`
                  : 'Riwayat pesanan'
              }
              title="Riwayat tiket saya"
              className="relative inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-ink/70 bg-surface/90 px-2 text-xs font-bold text-ink whitespace-nowrap transition-colors hover:border-ink hover:bg-highlight/50 cursor-pointer sm:h-9 sm:px-2.5"
            >
              <History className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              <span className="hidden sm:inline">Riwayat</span>
              {history.length > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-extrabold leading-none text-ink tabular-nums">
                  {history.length}
                </span>
              )}
            </button>

            {canResetSession && (
              <button
                type="button"
                onClick={() => {
                  stopRecording();
                  setPendingTranscript('');
                  setTextInput('');
                  setIsTextInputOpen(false);
                  setSttNotice(null);
                  onNewSession();
                }}
                aria-label="Mulai sesi baru"
                title="Mulai sesi baru"
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-ink/70 bg-surface/90 px-2 text-xs font-bold text-ink whitespace-nowrap transition-colors hover:border-ink hover:bg-highlight/50 cursor-pointer sm:h-9 sm:px-2.5"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" strokeWidth={2.2} aria-hidden="true" />
                <span className="hidden sm:inline">Sesi Baru</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <NetworkStatusBanner
        isOnline={isOnline}
        justReconnected={justReconnected}
      />

      <TicketIssuedOverlay ticket={ticket} />

      <main className="flex w-full flex-1 flex-col px-4 sm:px-6 lg:px-8">
        {syncError && <p role="alert" className="mx-auto py-2 text-sm font-bold text-status-err">{syncError}</p>}
        {apiError && (
          <div className="mx-auto w-full max-w-2xl pt-3">
            <ApiErrorBanner
              error={apiError}
              isRetrying={isProcessing || isMutating || isApproving}
              onRetry={isOnline ? onRetryError : undefined}
              onDismiss={onClearApiError}
            />
          </div>
        )}

        {/* Full-Viewport Mascot Interaction Stage (Summary stays below the fold on every device) */}
        <section
          ref={mascotStageRef}
          aria-label="Interaksi pesanan dengan maskot SETARA"
          className="mx-auto flex min-h-[calc(100dvh-48px)] w-full max-w-3xl flex-col items-center justify-center py-3 sm:min-h-[calc(100dvh-52px)] sm:py-4 lg:py-5"
        >
          {/* Speech Bubble Above Mascot */}
          <div className="relative mb-2 w-full max-w-lg sm:mb-2.5 sm:max-w-xl lg:max-w-2xl">
            <div
              key={bubbleKey}
              role="status"
              aria-live="polite"
              className={cn(
                'nb-card nb-anim-bubble-in relative rounded-2xl p-3.5 sm:p-4 lg:p-5',
                bubbleToneClass
              )}
            >
              {pendingTranscript !== '' ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="mascot-transcript-editor"
                      className="font-display text-xs font-extrabold text-ink sm:text-sm"
                    >
                      Cek &amp; Edit Transkrip Sebelum Kirim
                    </label>
                    <span className="text-[11px] font-semibold text-ink-secondary">
                      Belum dikirim
                    </span>
                  </div>

                  {sttNotice && (
                    <p className="text-xs font-semibold text-ink-secondary">
                      {sttNotice}
                    </p>
                  )}

                  <textarea
                    ref={transcriptInputRef}
                    id="mascot-transcript-editor"
                    rows={2}
                    value={pendingTranscript}
                    onChange={(e) => setPendingTranscript(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleConfirmTranscript();
                      }
                    }}
                    className="w-full rounded-xl border-2 border-ink bg-surface px-3.5 py-2.5 text-sm font-medium text-ink focus:border-accent"
                  />

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => {
                        setPendingTranscript('');
                        setSttNotice(null);
                      }}
                      className="nb-btn-flat inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-surface px-3.5 py-1.5 text-xs font-bold text-ink hover:bg-surface-subtle cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Batal</span>
                    </button>
                    <button
                      type="button"
                      disabled={isProcessing || !pendingTranscript.trim()}
                      onClick={() => void handleConfirmTranscript()}
                      className="nb-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-extrabold text-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
                      <span>{isProcessing ? 'Mengirim…' : 'Kirim Pesanan'}</span>
                    </button>
                  </div>
                </div>
              ) : isRecording ? (
                <div className="flex items-center justify-center gap-2.5 py-1 text-center">
                  <Mic className="h-5 w-5 shrink-0 text-accent" strokeWidth={2.5} aria-hidden="true" />
                  <p className="font-display text-sm font-extrabold text-ink sm:text-base">
                    {sttNotice ?? 'Silakan sebutkan pesanan Anda sekarang…'}
                  </p>
                </div>
              ) : isProcessing || isMutating || isApproving ? (
                <div className="flex items-center justify-center gap-2.5 py-1 text-center">
                  <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-ink" aria-hidden="true" />
                  <p className="font-display text-sm font-extrabold text-ink sm:text-base">
                    {isApproving
                      ? 'Sebentar ya, sedang mengirim persetujuan pesanan…'
                      : 'Sebentar ya, saya sedang mencatat pesanan Anda…'}
                  </p>
                </div>
              ) : !isOnline ? (
                <div className="flex items-start gap-2.5">
                  <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-status-err" strokeWidth={2.4} aria-hidden="true" />
                  <p className="text-sm font-bold leading-relaxed text-ink">
                    Koneksi internet terputus. Pesanan yang sudah tercatat tetap aman, tunggu hingga online kembali untuk mengirim pesan baru.
                  </p>
                </div>
              ) : ticket ? (
                <div className="space-y-1 text-center">
                  <p className="font-display text-base font-extrabold text-ink">
                    Pesanan disetujui! Tiket <span className="wrap-anywhere">{ticket.ticketNumber}</span> sudah terbit.
                  </p>
                  <p className="text-xs font-semibold text-ink">
                    Tunjukkan ringkasan tiket di bawah saat dipanggil kasir.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Quiet speaker / cashier label & optional TTS / chat history trigger */}
                  <div className="flex items-center justify-between gap-2 text-xs lg:text-sm">
                    <span className="font-display font-extrabold text-ink">
                      {latestReplyMessage?.role === 'cashier'
                        ? 'Pesan dari Kasir'
                        : 'Asisten SETARA'}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {latestReplyMessage && (
                        <button
                          type="button"
                          onClick={() => handleToggleTts(latestReplyMessage)}
                          aria-label={
                            speakingMessageId === latestReplyMessage.id
                              ? 'Hentikan suara'
                              : 'Bacakan pesan'
                          }
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-ink/40 bg-canvas text-ink hover:bg-highlight cursor-pointer lg:h-9 lg:w-9"
                        >
                          {speakingMessageId === latestReplyMessage.id ? (
                            <VolumeX className="h-3.5 w-3.5 lg:h-4 lg:w-4" aria-hidden="true" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5 lg:h-4 lg:w-4" aria-hidden="true" />
                          )}
                        </button>
                      )}

                      {messages.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setIsChatDrawerOpen(true)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-ink/40 bg-canvas px-2.5 text-[11px] font-bold text-ink hover:bg-highlight cursor-pointer lg:min-h-[36px] lg:text-xs"
                        >
                          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Chat ({messages.length})</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-sm font-semibold leading-relaxed text-ink sm:text-[15px] lg:text-base">
                    {latestReplyMessage?.content ??
                      'Halo! Ketuk saya untuk mulai bicara, atau tekan tombol Ketik di bawah untuk menyampaikan pesanan Anda.'}
                  </p>

                  {sttNotice && (
                    <div className="flex items-center gap-2 rounded-lg border-2 border-ink bg-status-warn-bg px-3 py-2 text-xs font-semibold text-ink">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="flex-1">{sttNotice}</span>
                      <button
                        type="button"
                        onClick={() => setSttNotice(null)}
                        aria-label="Tutup pemberitahuan"
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-ink bg-surface cursor-pointer"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {/* Quick clarification buttons straight inside the speech bubble */}
                  {latestReplyMessage && unresolvedClarifications.length > 0 && (
                    <div className="space-y-2.5 border-t-2 border-dashed border-ink/25 pt-3">
                      {unresolvedClarifications.map((clr) => (
                        <div key={clr.id} className="space-y-1.5">
                          <p className="text-xs font-extrabold text-ink">
                            {clr.question}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {clr.options.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={!opt.available || isMutating || !isOnline}
                                onClick={() =>
                                  void onSelectClarificationOption(
                                    latestReplyMessage.id,
                                    clr.id,
                                    opt
                                  )
                                }
                                className="nb-btn-flat inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-canvas px-3 py-1.5 text-xs font-extrabold text-ink hover:bg-highlight disabled:opacity-50 cursor-pointer"
                              >
                                <span>{opt.label}</span>
                                {opt.priceDelta !== undefined && opt.priceDelta > 0 && (
                                  <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                                    +{formatRupiah(opt.priceDelta)}
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Speech Bubble Pointer Tail */}
            <div
              aria-hidden="true"
              className={cn(
                'mx-auto -mt-[11px] h-5 w-5 rotate-45 border-b-2 border-r-2 border-ink',
                bubbleToneClass
              )}
            />
          </div>

          {/* Interactive Mascot in the Center */}
          <button
            type="button"
            onClick={handleToggleMascotSpeech}
            aria-pressed={isRecording}
            aria-label={
              isRecording
                ? 'Hentikan rekaman suara'
                : ticket
                ? 'Lihat tiket pesanan'
                : 'Ketuk maskot untuk mulai bicara'
            }
            className="group relative flex flex-col items-center rounded-full p-1 focus-visible:outline-offset-4 cursor-pointer active:scale-[0.98] transition-transform sm:p-1.5"
          >
            <SetaraMascot state={mascotState} />
          </button>

          {/* Clear Mascot Action Label */}
          <p className="mt-1 inline-flex items-center gap-1.5 text-center font-display text-xs font-extrabold text-ink-secondary sm:text-[13px] lg:text-sm">
            {isRecording ? (
              <Square className="h-3.5 w-3.5 fill-accent text-accent" aria-hidden="true" />
            ) : !ticket && !isProcessing ? (
              <Mic className="h-3.5 w-3.5 text-accent lg:h-4 lg:w-4" strokeWidth={2.5} aria-hidden="true" />
            ) : null}
            <span>{mascotCaption}</span>
          </p>

          {/* Bottom Controls: Text Input Toggle + Optional Jump to Summary */}
          <div className="mt-2.5 w-full max-w-lg space-y-2 sm:mt-3 sm:max-w-xl lg:mt-3.5 lg:max-w-2xl lg:space-y-2.5">
            {isTextInputOpen && !ticket ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendText();
                }}
                className="flex items-center gap-2"
              >
                <label htmlFor="mascot-text-input" className="sr-only">
                  Ketik pesanan Anda
                </label>
                <input
                  ref={textInputRef}
                  id="mascot-text-input"
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  disabled={isProcessing || isRecording}
                  placeholder='Contoh: "Es kopi susu less sugar"'
                  className="h-12 min-w-0 flex-1 rounded-xl border-2 border-ink bg-surface px-3.5 text-sm font-medium text-ink shadow-[2px_2px_0_#111111] placeholder:text-ink-muted focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={isProcessing || !isOnline || !textInput.trim()}
                  aria-label="Kirim pesanan"
                  className="nb-btn inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-extrabold text-ink hover:bg-accent-hover disabled:bg-surface-subtle disabled:text-ink-muted cursor-pointer disabled:cursor-not-allowed"
                >
                  <Send className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                  <span className="hidden sm:inline">Kirim</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsTextInputOpen(false)}
                  aria-label="Tutup kolom ketik"
                  className="nb-btn-flat inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-surface text-ink hover:bg-surface-subtle cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                </button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {!ticket && (
                  <button
                    type="button"
                    disabled={isProcessing || isRecording}
                    onClick={() => setIsTextInputOpen(true)}
                    className="nb-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-surface px-5 py-2 text-sm font-extrabold text-ink hover:bg-highlight disabled:opacity-50 cursor-pointer lg:min-h-[48px] lg:px-6 lg:text-[15px]"
                  >
                    <Keyboard className="h-4 w-4 shrink-0 lg:h-[18px] lg:w-[18px]" strokeWidth={2.4} aria-hidden="true" />
                    <span>Ketik Pesanan</span>
                  </button>
                )}

                {hasOrderSummary && (
                  <button
                    type="button"
                    onClick={scrollToSummary}
                    className="nb-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2 text-sm font-extrabold text-ink hover:bg-accent-hover cursor-pointer lg:min-h-[48px] lg:px-6 lg:text-[15px]"
                  >
                    <ShoppingBag className="h-4 w-4 shrink-0 lg:h-[18px] lg:w-[18px]" strokeWidth={2.4} aria-hidden="true" />
                    <span>
                      {ticket
                        ? 'Lihat Tiket'
                        : `Ringkasan (${totalItemCount})`}
                    </span>
                    <ArrowDown className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {/* Quick sample chips only before any item is ordered */}
            {!hasOrderSummary && !pendingTranscript && !isRecording && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                <span className="text-[11px] font-bold text-ink-muted sm:text-xs">Coba:</span>
                {SHORT_DEMO_LABELS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      setPendingTranscript(item.phrase);
                      setTranscriptSource('voice');
                      setSttNotice('Teks contoh siap ditinjau sebelum dikirim.');
                    }}
                    className="rounded-md border border-ink bg-surface-subtle px-2.5 py-1 text-[11px] font-semibold text-ink transition-colors hover:bg-highlight cursor-pointer disabled:opacity-50 sm:px-3 sm:text-xs"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Post-Order Summary & Dual Approval Panel (Always below the fold; reached via Ringkasan button) */}
        {hasOrderSummary && (
          <section
            ref={summarySectionRef}
            id="order-summary-section"
            aria-label="Ringkasan pesanan Anda"
            className="mx-auto w-full max-w-2xl scroll-mt-16 border-t-2 border-dashed border-ink/25 pb-8 pt-6"
          >
            <div className="mb-3 flex items-center justify-between gap-2 px-0.5">
              <div>
                <h2 className="font-display text-base font-extrabold text-ink">
                  {ticket ? 'Tiket Pesanan Anda' : 'Ringkasan Pesanan Anda'}
                </h2>
                <span className="font-mono text-xs font-bold text-ink-secondary tabular-nums wrap-anywhere">
                  {draft.orderNumber} · v{draft.version}
                </span>
              </div>

              <button
                type="button"
                onClick={scrollToMascot}
                className="nb-btn-flat inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-extrabold text-ink hover:bg-highlight cursor-pointer"
              >
                <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                <span>Kembali ke Maskot</span>
              </button>
            </div>

            <OrderDraftPanel
              draft={draft}
              ticket={ticket}
              products={products}
              isMutating={isMutating}
              isApproving={isApproving}
              isOffline={!isOnline}
              revisionAlert={revisionAlert}
              onDismissRevisionAlert={onDismissRevisionAlert}
              onUpdateQuantity={(itemId, nextQty) =>
                void onApplyRevision(
                  [{ type: 'update_quantity', itemId, quantity: nextQty }],
                  'Mengubah jumlah item'
                )
              }
              onRemoveItem={(itemId) =>
                void onApplyRevision(
                  [{ type: 'remove_item', itemId }],
                  'Menghapus item',
                  'Item dihapus dari pesanan.'
                )
              }
              onSetFulfillment={(fulfillment: FulfillmentType) =>
                void onApplyRevision(
                  [{ type: 'set_fulfillment', fulfillment }],
                  `Mengubah layanan ke ${fulfillment}`
                )
              }
              onSetModifier={(itemId, groupId, choiceId) =>
                void onApplyRevision(
                  [{ type: 'set_modifier', itemId, groupId, choiceId }],
                  'Memilih varian item'
                )
              }
              onReplaceItem={(itemId, replacementProductId) =>
                void onApplyRevision(
                  [{ type: 'replace_item', itemId, replacementProductId }],
                  'Mengganti menu yang habis',
                  'Menu pengganti diterapkan.'
                )
              }
              onSetNote={(itemId, note) =>
                void onApplyRevision(
                  [{ type: 'set_note', itemId, note }],
                  'Memperbarui catatan item',
                  'Catatan disimpan.'
                )
              }
              onApproveOrder={() => void onApproveOrder()}
              onOpenOrder={handleToggleMascotSpeech}
              onOpenMenu={() => setIsTextInputOpen(true)}
              onStartNewSession={() => {
                stopRecording();
                setPendingTranscript('');
                setTextInput('');
                setIsTextInputOpen(false);
                setSttNotice(null);
                onNewSession();
              }}
            />
          </section>
        )}
      </main>

      {/* Subtle Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-40 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 pb-[env(safe-area-inset-bottom)]"
        >
          <div
            className={cn(
              'nb-card-sm flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-xs font-extrabold text-ink sm:text-sm',
              toast.tone === 'ok' ? 'bg-status-ok-solid' : 'bg-highlight'
            )}
          >
            {toast.tone === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            )}
            <span className="flex-1 wrap-anywhere">{toast.text}</span>
            <button
              type="button"
              onClick={onDismissToast}
              aria-label="Tutup notifikasi"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-ink bg-surface cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Conversation Transcript Drawer */}
      {isChatDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-chat-title"
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsChatDrawerOpen(false);
          }}
        >
          <div className="flex h-full w-full max-w-md flex-col border-l-2 border-ink bg-canvas">
            <div className="flex items-center justify-between border-b-2 border-ink bg-highlight px-5 py-4">
              <div>
                <h2
                  id="customer-chat-title"
                  className="font-display text-base font-extrabold text-ink"
                >
                  Riwayat Percakapan
                </h2>
                <p className="text-xs font-semibold text-ink">
                  {draft.orderNumber} · {messages.length} pesan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsChatDrawerOpen(false)}
                aria-label="Tutup riwayat percakapan"
                className="nb-btn-flat inline-flex h-10 w-10 items-center justify-center rounded-lg bg-surface text-ink hover:bg-surface-subtle cursor-pointer"
              >
                <X className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <ConversationFeed
                messages={messages}
                isProcessing={isProcessing}
                onSelectClarificationOption={(msgId, promptId, opt) => {
                  void onSelectClarificationOption(msgId, promptId, opt);
                  setIsChatDrawerOpen(false);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Customer Ticket History Slide-Over Drawer */}
      {isHistoryOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-history-title"
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsHistoryOpen(false);
          }}
        >
          <div className="flex h-full w-full max-w-md flex-col border-l-2 border-ink bg-canvas">
            <div className="flex items-center justify-between border-b-2 border-ink bg-highlight px-5 py-4">
              <div>
                <h2
                  id="customer-history-title"
                  className="font-display text-base font-extrabold text-ink"
                >
                  Riwayat Tiket Saya
                </h2>
                <p className="text-xs font-semibold text-ink">
                  Tersimpan lokal di perangkat ini.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsHistoryOpen(false)}
                aria-label="Tutup riwayat pesanan"
                className="nb-btn-flat inline-flex h-10 w-10 items-center justify-center rounded-lg bg-surface text-ink hover:bg-surface-subtle cursor-pointer"
              >
                <X className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <OrderHistoryList history={history} compact />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
