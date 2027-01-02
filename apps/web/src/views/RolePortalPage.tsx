'use client';

import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ExternalLink,
  Headphones,
  Mic,
} from 'lucide-react';
import { AppRoute } from '../types/setara';

interface RolePortalPageProps {
  onNavigate: (route: AppRoute) => void;
  orderNumber: string;
  version: number;
  itemCount: number;
}

const CUSTOMER_FEATURES = [
  'Input suara (push-to-talk) dan ketikan teks',
  'Koreksi transkrip & kartu klarifikasi varian',
  'Tinjau total valid dan setujui pesanan',
];

const CASHIER_FEATURES = [
  'Transkrip langsung & tanda "Perlu dikonfirmasi"',
  'Respons cepat dan balasan kustom ke pelanggan',
  'Revisi versi draft, kelola stok & terbitkan tiket',
];

const WORKFLOW_STEPS = [
  {
    index: '01',
    title: 'Jalankan Dua Layar',
    desc: 'Buka /pelanggan dan /kasir di tab atau perangkat terpisah untuk simulasi konter nyata.',
  },
  {
    index: '02',
    title: 'Klarifikasi Terstruktur',
    desc: 'Detail yang belum jelas ditandai terbuka dan setiap revisi menaikkan versi draft.',
  },
  {
    index: '03',
    title: 'Persetujuan Dua Pihak',
    desc: 'Tiket antrean hanya terbit saat pelanggan dan kasir menyetujui versi yang identik.',
  },
];

export function RolePortalPage({
  onNavigate,
  orderNumber,
  version,
  itemCount,
}: RolePortalPageProps) {
  return (
    <div className="flex min-h-dvh flex-col text-ink">
      {/* Crisp Single-Row Header */}
      <header className="border-b-2 border-ink bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="inline-flex min-h-[40px] items-center rounded-lg border-2 border-ink bg-highlight px-3.5 py-1 font-display text-lg font-extrabold tracking-tight text-ink shadow-[2px_2px_0_#111111] whitespace-nowrap shrink-0">
            SETARA
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary">
            <span className="hidden sm:inline">Sesi aktif</span>
            <span className="hidden sm:inline" aria-hidden="true">·</span>
            <span className="font-mono font-bold text-ink tabular-nums">
              {orderNumber}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-bold text-ink tabular-nums">
              v{version}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{itemCount} item</span>
          </div>
        </div>
      </header>

      {/* Main Portal Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
        {/* Editorial Heading */}
        <section className="mb-8 max-w-3xl space-y-3 sm:mb-10">
          <p className="font-display text-xs font-extrabold uppercase tracking-[0.08em] text-accent">
            Asisten Komunikasi F&amp;B
          </p>
          <h1 className="font-display text-3xl font-extrabold leading-[1.12] tracking-tight text-ink sm:text-4xl lg:text-[2.75rem] [text-wrap:balance]">
            Pilih halaman peran untuk memulai layanan.
          </h1>
          <p className="max-w-2xl text-sm font-medium leading-relaxed text-ink-secondary sm:text-base">
            Dua antarmuka terpisah untuk pelanggan dan kasir Tuli yang terhubung secara langsung dalam satu sesi pesanan berversi.
          </p>
        </section>

        {/* Connected Equal-Height Role Containers */}
        <section
          aria-label="Pilihan halaman peran"
          className="relative grid grid-cols-1 items-stretch gap-5 lg:grid-cols-[1fr_auto_1fr] lg:gap-0"
        >
          {/* Container 01: Customer Page */}
          <article className="nb-card flex flex-col overflow-hidden rounded-2xl bg-surface">
            <div className="flex items-center justify-between gap-3 border-b-2 border-ink bg-accent-soft px-6 py-4">
              <div className="flex items-center gap-3.5">
                <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-accent text-ink shadow-[2px_2px_0_#111111]">
                  <Mic className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
                </span>
                <div>
                  <p className="font-mono text-[11px] font-bold text-ink-secondary">
                    01 · Antarmuka Konter
                  </p>
                  <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">
                    Halaman Pelanggan
                  </h2>
                </div>
              </div>

              <span className="shrink-0 rounded-md border-2 border-ink bg-surface px-2.5 py-1 font-mono text-xs font-bold text-ink">
                /pelanggan
              </span>
            </div>

            <div className="flex flex-1 flex-col p-6">
              <p className="text-sm font-medium leading-relaxed text-ink-secondary">
                Digunakan pelanggan untuk menyampaikan pesanan, meninjau hasil transkrip, dan memverifikasi ringkasan sebelum disetujui.
              </p>

              <ul className="mt-5 flex-1 divide-y divide-ink/15 border-t border-ink/15">
                {CUSTOMER_FEATURES.map((feat) => (
                  <li
                    key={feat}
                    className="flex items-center gap-2.5 py-3 text-sm font-semibold text-ink"
                  >
                    <Check
                      className="h-4 w-4 shrink-0 text-accent"
                      strokeWidth={3}
                      aria-hidden="true"
                    />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center gap-2.5 border-t-2 border-ink bg-canvas px-6 py-4">
              <button
                type="button"
                onClick={() => onNavigate('/pelanggan')}
                className="nb-btn inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-extrabold text-ink hover:bg-accent-hover cursor-pointer"
              >
                <span>Masuk Halaman Pelanggan</span>
                <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
              </button>
              <a
                href="/pelanggan"
                target="_blank"
                rel="noopener noreferrer"
                title="Buka di tab baru"
                aria-label="Buka halaman pelanggan di tab baru"
                className="nb-btn inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-surface px-3.5 text-xs font-extrabold text-ink hover:bg-highlight"
              >
                <ExternalLink className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                <span className="hidden sm:inline lg:hidden xl:inline">Tab Baru</span>
              </a>
            </div>
          </article>

          {/* Visual Sync Connector Between Containers (Desktop) */}
          <div
            aria-hidden="true"
            className="hidden flex-col items-center justify-center px-3 lg:flex"
          >
            <div className="h-12 w-[2px] bg-ink" />
            <div
              title="Tersinkronisasi langsung antar tab"
              className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-ink bg-highlight text-ink shadow-[3px_3px_0_#111111]"
            >
              <ArrowLeftRight className="h-5 w-5" strokeWidth={2.5} />
            </div>
            <div className="h-12 w-[2px] bg-ink" />
          </div>

          {/* Container 02: Deaf Cashier Console */}
          <article className="nb-card flex flex-col overflow-hidden rounded-2xl bg-surface">
            <div className="flex items-center justify-between gap-3 border-b-2 border-ink bg-status-ok-bg px-6 py-4">
              <div className="flex items-center gap-3.5">
                <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-status-ok-solid text-ink shadow-[2px_2px_0_#111111]">
                  <Headphones className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
                </span>
                <div>
                  <p className="font-mono text-[11px] font-bold text-ink-secondary">
                    02 · Ruang Kerja Staf
                  </p>
                  <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">
                    Konsol Kasir Tuli
                  </h2>
                </div>
              </div>

              <span className="shrink-0 rounded-md border-2 border-ink bg-surface px-2.5 py-1 font-mono text-xs font-bold text-ink">
                /kasir
              </span>
            </div>

            <div className="flex flex-1 flex-col p-6">
              <p className="text-sm font-medium leading-relaxed text-ink-secondary">
                Digunakan kasir Tuli untuk membaca transkrip masuk, mengirim respons cepat, memeriksa ketidakpastian, dan mengesahkan pesanan.
              </p>

              <ul className="mt-5 flex-1 divide-y divide-ink/15 border-t border-ink/15">
                {CASHIER_FEATURES.map((feat) => (
                  <li
                    key={feat}
                    className="flex items-center gap-2.5 py-3 text-sm font-semibold text-ink"
                  >
                    <Check
                      className="h-4 w-4 shrink-0 text-status-ok"
                      strokeWidth={3}
                      aria-hidden="true"
                    />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center gap-2.5 border-t-2 border-ink bg-canvas px-6 py-4">
              <button
                type="button"
                onClick={() => onNavigate('/kasir')}
                className="nb-btn inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-status-ok-solid px-5 py-2.5 text-sm font-extrabold text-ink hover:bg-emerald-300 cursor-pointer"
              >
                <span>Masuk Konsol Kasir</span>
                <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
              </button>
              <a
                href="/kasir"
                target="_blank"
                rel="noopener noreferrer"
                title="Buka di tab baru"
                aria-label="Buka konsol kasir di tab baru"
                className="nb-btn inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-surface px-3.5 text-xs font-extrabold text-ink hover:bg-highlight"
              >
                <ExternalLink className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                <span className="hidden sm:inline lg:hidden xl:inline">Tab Baru</span>
              </a>
            </div>
          </article>
        </section>

        {/* Quiet Structured 3-Step Counter Flow Strip */}
        <section
          aria-label="Cara kerja sinkronisasi dua layar"
          className="mt-10 grid grid-cols-1 gap-5 border-t-2 border-ink pt-7 md:grid-cols-3 md:gap-8"
        >
          {WORKFLOW_STEPS.map((step) => (
            <div key={step.index} className="space-y-1.5">
              <p className="font-mono text-xs font-bold text-ink-secondary">
                {step.index}. {step.title}
              </p>
              <p className="text-sm font-medium leading-relaxed text-ink-secondary">
                {step.desc}
              </p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
