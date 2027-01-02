'use client';

import type { LucideIcon } from 'lucide-react';
import { cn } from '../utils/format';

export interface MobileNavItem<T extends string = string> {
  id: T;
  label: string;
  icon: LucideIcon;
  badgeCount?: number;
}

interface MobileBottomNavProps<T extends string> {
  ariaLabel: string;
  items: ReadonlyArray<MobileNavItem<T>>;
  activeId: T;
  onSelect: (id: T) => void;
  isHidden?: boolean;
  /** Active tab surface color */
  accentTone?: 'highlight' | 'mint';
}

/**
 * Floating Neo-Brutalist bottom navigation dock for small screens (<768px).
 * Smoothly slides down when scrolling down and returns when scrolling up.
 */
export function MobileBottomNav<T extends string>({
  ariaLabel,
  items,
  activeId,
  onSelect,
  isHidden = false,
  accentTone = 'highlight',
}: MobileBottomNavProps<T>) {
  return (
    <div
      className={cn(
        'fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pointer-events-none md:hidden',
        'transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform',
        isHidden ? 'translate-y-[calc(100%+20px)] opacity-0' : 'translate-y-0 opacity-100'
      )}
    >
      <nav
        aria-label={ariaLabel}
        aria-hidden={isHidden || undefined}
        className={cn(
          'mx-auto w-full max-w-md rounded-2xl border-2 border-ink bg-canvas/95 p-1.5 shadow-[4px_4px_0_#111111] backdrop-blur-md',
          isHidden ? 'pointer-events-none' : 'pointer-events-auto'
        )}
      >
        <div className="grid grid-cols-3 gap-1">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = activeId === item.id;
            const showCount = (item.badgeCount ?? 0) > 0;
            return (
              <button
                key={item.id}
                type="button"
                tabIndex={isHidden ? -1 : 0}
                onClick={() => onSelect(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'relative flex h-[52px] w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-2 py-1 text-[11px] font-extrabold leading-none tracking-tight cursor-pointer',
                  'transition-[background-color,color,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:translate-y-[1px]',
                  isActive
                    ? cn(
                        'border-ink text-ink shadow-[2px_2px_0_#111111]',
                        accentTone === 'mint' ? 'bg-status-ok-solid' : 'bg-highlight'
                      )
                    : 'border-transparent bg-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                )}
              >
                <span className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center">
                  <Icon
                    className="h-[19px] w-[19px] shrink-0"
                    strokeWidth={isActive ? 2.5 : 2.1}
                    aria-hidden="true"
                  />
                  {showCount && (
                    <span
                      className={cn(
                        'absolute -right-3 -top-1.5 inline-flex min-w-[17px] items-center justify-center rounded-md border-[1.5px] border-ink px-1 font-mono text-[10px] font-bold leading-tight text-ink tabular-nums',
                        accentTone === 'mint' ? 'bg-highlight' : 'bg-accent'
                      )}
                    >
                      {item.badgeCount}
                    </span>
                  )}
                </span>
                <span className="truncate leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
