'use client';

import { cn } from '../utils/format';

export type MascotState = 'idle' | 'listening' | 'processing' | 'approved' | 'error';

interface SetaraMascotProps {
  state: MascotState;
  className?: string;
}

/**
 * Maskot interaktif SETARA menggunakan 3 aset SVG asli tim:
 * - menyapa (idle / siap / disetujui / error)
 * - mendengarkan (listening / merekam suara)
 * - mencatat (processing / memproses pesanan)
 *
 * Setiap pose dipisah per lapisan anatomi (kepala, mata, tangan, gelombang suara,
 * catatan) agar gerakan terasa natural & ekspresif hanya lewat `transform` & `opacity`.
 */
export function SetaraMascot({ state, className }: SetaraMascotProps) {
  const activePose =
    state === 'listening'
      ? 'listening'
      : state === 'processing'
      ? 'processing'
      : 'greeting';

  return (
    <div
      className={cn(
        'relative mx-auto flex h-[clamp(148px,28dvh,228px)] w-[clamp(148px,28dvh,228px)] select-none items-center justify-center sm:h-[clamp(156px,31dvh,276px)] sm:w-[clamp(156px,31dvh,276px)] lg:h-[clamp(176px,32dvh,320px)] lg:w-[clamp(176px,32dvh,320px)]',
        className
      )}
    >
      {/* Subtle staggered listening halo rings (compositor-only) */}
      {state === 'listening' && (
        <>
          <span
            aria-hidden="true"
            className="nb-anim-mascot-ring pointer-events-none absolute inset-2 rounded-full border-4 border-accent/65"
          />
          <span
            aria-hidden="true"
            className="nb-anim-mascot-ring-delay pointer-events-none absolute inset-4 rounded-full border-[3px] border-highlight/90"
          />
        </>
      )}

      <div key={activePose} className="nb-anim-pose-enter h-full w-full">
        {activePose === 'listening' && (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 400 400"
            className="nb-anim-mascot-listen h-full w-full drop-shadow-[0_6px_0_rgba(17,17,17,0.14)]"
            aria-hidden="true"
          >
            <g stroke="#111111" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
              {/* badan, celemek */}
              <path d="M104 372 C104 300 140 268 200 268 C260 268 296 300 296 372 Z" fill="#FFFFFF" />
              <path d="M148 312 H252 L262 372 H138 Z" fill="#FF5E1A" />
              <path d="M156 312 L148 280 M244 312 L252 280" fill="none" />
              <path d="M176 338 H224 V356 Q224 362 218 362 H182 Q176 362 176 356 Z" fill="#FFF1E6" />
              {/* dasi */}
              <path d="M250 270 L200 286 L150 270 L150 300 L200 286 L250 300 Z" fill="#111111" />
              <circle cx="200" cy="286" r="10" fill="#FF5E1A" strokeWidth="5" />

              {/* kepala miring penasaran saat mendengarkan */}
              <g className="nb-anim-head-listen">
                <circle cx="108" cy="178" r="18" fill="#F2C29B" />
                <circle cx="292" cy="178" r="18" fill="#F2C29B" />
                <ellipse cx="200" cy="172" rx="92" ry="90" fill="#F2C29B" />
                <path d="M110 160 C108 100 146 74 200 74 C256 74 292 102 290 160 C266 150 252 134 244 120 C214 146 164 158 110 160 Z" fill="#3B2418" />
                <path d="M132 92 C132 58 162 44 200 44 C238 44 268 58 268 92 Q200 76 132 92 Z" fill="#FF5E1A" />
                <ellipse cx="142" cy="206" rx="14" ry="8" fill="#F29B83" stroke="none" />
                <ellipse cx="258" cy="206" rx="14" ry="8" fill="#F29B83" stroke="none" />

                {/* EKSPRESI: mata fokus & berkedip pelan */}
                <g stroke="none" className="nb-anim-eyes-listen">
                  <ellipse cx="164" cy="180" rx="9" ry="12" fill="#111111" />
                  <circle cx="167" cy="175" r="3" fill="#FFFFFF" />
                  <ellipse cx="236" cy="180" rx="9" ry="12" fill="#111111" />
                  <circle cx="239" cy="175" r="3" fill="#FFFFFF" />
                </g>
                <path d="M182 218 Q200 234 218 218" fill="none" />
              </g>

              {/* gelombang suara bertahap (inner -> outer) */}
              <g fill="none" stroke="#FF5E1A">
                <path
                  d="M70 148 Q54 176 70 204"
                  className="nb-anim-wave-inner"
                />
                <path
                  d="M44 128 Q16 176 44 224"
                  className="nb-anim-wave-outer"
                />
                <path
                  d="M330 148 Q346 176 330 204"
                  className="nb-anim-wave-inner"
                />
                <path
                  d="M356 128 Q384 176 356 224"
                  className="nb-anim-wave-outer"
                />
              </g>
            </g>
          </svg>
        )}

        {activePose === 'processing' && (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 400 400"
            className="nb-anim-mascot-note h-full w-full drop-shadow-[0_6px_0_rgba(17,17,17,0.14)]"
            aria-hidden="true"
          >
            <g stroke="#111111" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
              {/* badan, celemek */}
              <path d="M104 372 C104 300 140 268 200 268 C260 268 296 300 296 372 Z" fill="#FFFFFF" />
              <path d="M148 312 H252 L262 372 H138 Z" fill="#FF5E1A" />
              <path d="M156 312 L148 280 M244 312 L252 280" fill="none" />
              <path d="M176 338 H224 V356 Q224 362 218 362 H182 Q176 362 176 356 Z" fill="#FFF1E6" />
              {/* dasi */}
              <path d="M250 270 L200 286 L150 270 L150 300 L200 286 L250 300 Z" fill="#111111" />
              <circle cx="200" cy="286" r="10" fill="#FF5E1A" strokeWidth="5" />

              {/* kepala mengangguk pelan membaca catatan */}
              <g className="nb-anim-head-note">
                <circle cx="108" cy="178" r="18" fill="#F2C29B" />
                <circle cx="292" cy="178" r="18" fill="#F2C29B" />
                <ellipse cx="200" cy="172" rx="92" ry="90" fill="#F2C29B" />
                <path d="M110 160 C108 100 146 74 200 74 C256 74 292 102 290 160 C266 150 252 134 244 120 C214 146 164 158 110 160 Z" fill="#3B2418" />
                <path d="M132 92 C132 58 162 44 200 44 C238 44 268 58 268 92 Q200 76 132 92 Z" fill="#FF5E1A" />
                <ellipse cx="142" cy="206" rx="14" ry="8" fill="#F29B83" stroke="none" />
                <ellipse cx="258" cy="206" rx="14" ry="8" fill="#F29B83" stroke="none" />

                {/* EKSPRESI: mata melirik ke buku catatan */}
                <g stroke="none" className="nb-anim-eyes-scan">
                  <ellipse cx="170" cy="187" rx="9" ry="11" fill="#111111" />
                  <circle cx="173" cy="184" r="3" fill="#FFFFFF" />
                  <ellipse cx="242" cy="187" rx="9" ry="11" fill="#111111" />
                  <circle cx="245" cy="184" r="3" fill="#FFFFFF" />
                </g>
                <path d="M184 222 Q200 230 216 222" fill="none" />
              </g>

              {/* buku catatan + baris teks berkedip bertahap */}
              <g className="nb-anim-notepad">
                <g transform="rotate(-8 286 320)">
                  <path d="M250 282 H322 V366 H250 Z" fill="#FFFFFF" />
                  <path d="M264 306 H308" fill="none" strokeWidth="5" className="nb-anim-note-line-1" />
                  <path d="M264 326 H308" fill="none" strokeWidth="5" className="nb-anim-note-line-2" />
                  <path d="M264 346 H292" fill="none" strokeWidth="5" className="nb-anim-note-line-3" />
                </g>
              </g>
              {/* tangan menulis mengikuti baris catatan */}
              <circle cx="252" cy="346" r="17" fill="#F2C29B" className="nb-anim-mascot-pen" />
            </g>
          </svg>
        )}

        {activePose === 'greeting' && (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 400 400"
            className={cn(
              'h-full w-full drop-shadow-[0_6px_0_rgba(17,17,17,0.14)]',
              state === 'approved' ? 'nb-anim-mascot-cheer' : 'nb-anim-mascot-idle'
            )}
            aria-hidden="true"
          >
            <g stroke="#111111" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
              {/* badan, celemek */}
              <path d="M104 372 C104 300 140 268 200 268 C260 268 296 300 296 372 Z" fill="#FFFFFF" />
              <path d="M148 312 H252 L262 372 H138 Z" fill="#FF5E1A" />
              <path d="M156 312 L148 280 M244 312 L252 280" fill="none" />
              <path d="M176 338 H224 V356 Q224 362 218 362 H182 Q176 362 176 356 Z" fill="#FFF1E6" />
              {/* dasi */}
              <path d="M250 270 L200 286 L150 270 L150 300 L200 286 L250 300 Z" fill="#111111" />
              <circle cx="200" cy="286" r="10" fill="#FF5E1A" strokeWidth="5" />

              {/* kepala dengan miring lembut & kedipan mata natural */}
              <g className={state === 'approved' ? 'nb-anim-head-cheer' : 'nb-anim-head-idle'}>
                <circle cx="108" cy="178" r="18" fill="#F2C29B" />
                <circle cx="292" cy="178" r="18" fill="#F2C29B" />
                <ellipse cx="200" cy="172" rx="92" ry="90" fill="#F2C29B" />
                <path d="M110 160 C108 100 146 74 200 74 C256 74 292 102 290 160 C266 150 252 134 244 120 C214 146 164 158 110 160 Z" fill="#3B2418" />
                <path d="M132 92 C132 58 162 44 200 44 C238 44 268 58 268 92 Q200 76 132 92 Z" fill="#FF5E1A" />
                <ellipse cx="142" cy="206" rx="14" ry="8" fill="#F29B83" stroke="none" />
                <ellipse cx="258" cy="206" rx="14" ry="8" fill="#F29B83" stroke="none" />

                {/* EKSPRESI: mulai */}
                <g stroke="none" className="nb-anim-eyes-blink">
                  <ellipse cx="164" cy="180" rx="9" ry="12" fill="#111111" />
                  <circle cx="167" cy="175" r="3" fill="#FFFFFF" />
                  <ellipse cx="236" cy="180" rx="9" ry="12" fill="#111111" />
                  <circle cx="239" cy="175" r="3" fill="#FFFFFF" />
                </g>
                <path d="M174 214 Q200 248 226 214 Z" fill="#FFFFFF" />
              </g>

              <g className={state === 'approved' ? 'nb-anim-mascot-wave-happy' : 'nb-anim-mascot-wave'}>
                <path d="M284 322 Q322 300 326 262" fill="none" strokeWidth="26" />
                <path d="M284 322 Q322 300 326 262" fill="none" stroke="#FFFFFF" strokeWidth="13" />
                <circle cx="328" cy="246" r="22" fill="#F2C29B" />
              </g>
            </g>
          </svg>
        )}
      </div>
    </div>
  );
}
