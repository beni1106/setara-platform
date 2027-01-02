'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import { DEMO_QUICK_UTTERANCES } from '../data/seedCatalog';
import { cn } from '../utils/format';

interface VoiceTextComposerProps {
  disabled?: boolean;
  isSubmitting?: boolean;
  isOffline?: boolean;
  sttForcedError?: boolean;
  onClearForcedSttError?: () => void;
  onSubmitInput: (text: string, mode: 'voice' | 'text') => Promise<boolean>;
  onTriggerSttError?: (message: string) => void;
}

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

export function VoiceTextComposer({
  disabled = false,
  isSubmitting = false,
  isOffline = false,
  sttForcedError = false,
  onClearForcedSttError,
  onSubmitInput,
  onTriggerSttError,
}: VoiceTextComposerProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [pendingTranscript, setPendingTranscript] = useState('');
  const [transcriptSource, setTranscriptSource] = useState<'voice' | 'text'>('voice');
  const [textInput, setTextInput] = useState('');
  const [sttNotice, setSttNotice] = useState<string | null>(null);
  const [sampleCursor, setSampleCursor] = useState(0);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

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
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore cleanup error
        }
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

  const handleToggleRecording = () => {
    if (disabled || isSubmitting) return;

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

    if (sttForcedError) {
      const msg =
        'Pengenalan suara gagal. Silakan coba lagi atau ketik langsung di kolom sebelahnya.';
      setSttNotice(msg);
      onTriggerSttError?.(msg);
      onClearForcedSttError?.();
      window.setTimeout(() => textInputRef.current?.focus(), 60);
      return;
    }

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
            setSttNotice(
              'Izin mikrofon ditolak browser. Ketik pesanan langsung di kolom teks.'
            );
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
            setSttNotice('Ucapan belum tertangkap. Coba bicara ulang atau ketik manual.');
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
    setSttNotice('Mode simulasi suara aktif — tekan tombol stop untuk melihat transkrip.');
  };

  const handleConfirmTranscript = async () => {
    const trimmed = pendingTranscript.trim();
    if (!trimmed || isSubmitting) return;
    if (isOffline) {
      setSttNotice(
        'Tidak ada koneksi internet — pesan belum terkirim. Draf teks Anda tetap tersimpan.'
      );
      return;
    }
    const ok = await onSubmitInput(trimmed, transcriptSource);
    if (ok) {
      setPendingTranscript('');
      setSttNotice(null);
    }
  };

  const handleSendText = async () => {
    const value = textInput.trim();
    if (!value || isSubmitting) return;
    if (isOffline) {
      setSttNotice(
        'Tidak ada koneksi internet — pesan belum terkirim. Ketikan Anda tidak dihapus.'
      );
      return;
    }
    const ok = await onSubmitInput(value, 'text');
    if (ok) {
      setTextInput('');
      setSttNotice(null);
    }
  };

  return (
    <section
      aria-label="Input pesanan suara dan teks"
      className="nb-card rounded-xl bg-surface p-3.5 sm:p-4"
    >
      {/* Compact Header Line */}
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="font-display text-sm font-extrabold tracking-tight text-ink sm:text-base">
          Pesan Lewat Suara atau Teks
        </h2>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-secondary">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-ok" strokeWidth={2.4} aria-hidden="true" />
          <span className="hidden sm:inline">Audio tidak disimpan</span>
          <span className="sm:hidden">Privat</span>
        </span>
      </div>

      {/* Inline Offline Warning */}
      {isOffline && (
        <div
          role="alert"
          className="mb-2.5 flex items-center gap-2 rounded-lg border-2 border-ink bg-status-err-solid px-3 py-2 text-xs font-bold text-ink"
        >
          <WifiOff className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
          <span>Offline: Pesan belum bisa dikirim sampai internet terhubung kembali.</span>
        </div>
      )}

      {/* Explicit Loading Status */}
      {isSubmitting && (
        <div
          role="status"
          aria-live="polite"
          className="mb-2.5 flex items-center gap-2 rounded-lg border-2 border-ink bg-highlight px-3 py-2 text-xs font-extrabold text-ink"
        >
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>Sedang memproses pesanan…</span>
        </div>
      )}

      {/* Inline Notice */}
      {sttNotice && (
        <div
          role="status"
          aria-live="polite"
          className="mb-2.5 flex items-center gap-2 rounded-lg border-2 border-ink bg-status-warn-bg px-3 py-2 text-xs font-semibold text-ink"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{sttNotice}</span>
          <button
            type="button"
            onClick={() => setSttNotice(null)}
            aria-label="Tutup pemberitahuan"
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-ink bg-surface cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Editable Transcript Gate (Appears compactly when voice captured) */}
      {pendingTranscript !== '' ? (
        <div className="space-y-2.5 rounded-lg border-2 border-ink bg-highlight-soft p-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="transcript-editor"
              className="font-display text-xs font-extrabold text-ink"
            >
              Cek &amp; Edit Transkrip Sebelum Kirim
            </label>
            <span className="text-[11px] font-semibold text-ink-secondary">
              Belum dikirim
            </span>
          </div>
          <textarea
            ref={transcriptInputRef}
            id="transcript-editor"
            rows={2}
            value={pendingTranscript}
            onChange={(e) => setPendingTranscript(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleConfirmTranscript();
              }
            }}
            className="w-full rounded-lg border-2 border-ink bg-surface px-3 py-2 text-sm font-medium text-ink focus:border-accent"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingTranscript('')}
              disabled={isSubmitting}
              className="nb-btn-flat inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:bg-surface-subtle cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Batal</span>
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmTranscript()}
              disabled={isSubmitting || !pendingTranscript.trim()}
              className="nb-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-extrabold text-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden="true" />
              <span>{isSubmitting ? 'Kirim...' : 'Kirim Pesanan'}</span>
            </button>
          </div>
        </div>
      ) : (
        /* Unified Single-Row Compact Voice + Text Bar */
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendText();
          }}
          className="flex items-center gap-2"
        >
          <button
            type="button"
            onClick={handleToggleRecording}
            disabled={disabled || isSubmitting}
            aria-pressed={isRecording}
            aria-label={isRecording ? 'Hentikan rekaman suara' : 'Tekan untuk bicara'}
            className={cn(
              'nb-btn inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 font-display text-xs font-extrabold text-ink cursor-pointer disabled:opacity-50',
              isRecording
                ? 'bg-status-err-solid'
                : 'bg-highlight hover:bg-[#ffe033]'
            )}
          >
            {isRecording ? (
              <>
                <Square className="h-4 w-4 fill-ink" aria-hidden="true" />
                <span className="font-mono tabular-nums">
                  {String(recordingSeconds).padStart(2, '0')}d
                </span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                <span className="hidden sm:inline">Bicara</span>
              </>
            )}
          </button>

          <label htmlFor="unified-order-input" className="sr-only">
            Ketik pesanan atau pertanyaan
          </label>
          <input
            ref={textInputRef}
            id="unified-order-input"
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            disabled={disabled || isSubmitting || isRecording}
            placeholder={
              isRecording
                ? 'Sedang mendengarkan — tekan stop jika selesai...'
                : 'Ketik pesanan, mis. "Es kopi susu less sugar"'
            }
            className="h-12 min-w-0 flex-1 rounded-lg border-2 border-ink bg-canvas px-3.5 text-sm font-medium text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface"
          />

          <button
            type="submit"
            disabled={disabled || isSubmitting || isRecording || isOffline || !textInput.trim()}
            aria-label="Kirim pesanan"
            className="nb-btn inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-extrabold text-ink hover:bg-accent-hover disabled:bg-surface-subtle disabled:text-ink-muted cursor-pointer disabled:cursor-not-allowed"
          >
            <Send className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
            <span className="hidden sm:inline">
              {isSubmitting ? 'Proses…' : isOffline ? 'Offline' : 'Kirim'}
            </span>
          </button>
        </form>
      )}

      {/* Compact Single-Row Quick Sample Triggers */}
      {!pendingTranscript && (
        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="shrink-0 text-[11px] font-bold text-ink-muted">
            Contoh:
          </span>
          {SHORT_DEMO_LABELS.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={disabled || isSubmitting}
              onClick={() => {
                setPendingTranscript(item.phrase);
                setTranscriptSource('voice');
                setSttNotice('Teks contoh siap ditinjau sebelum dikirim.');
              }}
              className="shrink-0 rounded-md border border-ink bg-surface-subtle px-2.5 py-1 text-xs font-semibold text-ink transition-colors hover:bg-highlight cursor-pointer disabled:opacity-50"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
