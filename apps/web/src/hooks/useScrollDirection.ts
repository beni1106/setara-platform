'use client';

import { useEffect, useRef, useState } from 'react';

interface UseScrollDirectionOptions {
  /** Minimum scroll distance (px) before toggling direction to avoid jitter */
  threshold?: number;
  /** Scroll offset from top (px) where the bar always remains visible */
  topOffset?: number;
  /** Reset visibility to shown whenever this key changes (e.g. active tab) */
  resetKey?: string;
}

/**
 * Tracks vertical scroll direction with requestAnimationFrame throttling and
 * overscroll clamping for smooth, jitter-free auto-hiding mobile navigation.
 */
export function useScrollDirection({
  threshold = 8,
  topOffset = 48,
  resetKey,
}: UseScrollDirectionOptions = {}): boolean {
  const [visibility, setVisibility] = useState({ resetKey, hidden: false });
  const isHidden = visibility.resetKey === resetKey && visibility.hidden;
  const lastScrollYRef = useRef(0);
  const tickingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    lastScrollYRef.current = Math.max(window.scrollY, 0);

    const update = () => {
      const currentY = Math.max(window.scrollY, 0);
      const maxScroll = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        0
      );

      // Always keep navigation visible near the very top
      if (currentY <= topOffset) {
        setVisibility({ resetKey, hidden: false });
        lastScrollYRef.current = currentY;
        tickingRef.current = false;
        return;
      }

      // Ignore rubber-band bounce at the very bottom
      if (maxScroll > 0 && currentY >= maxScroll - 24) {
        lastScrollYRef.current = currentY;
        tickingRef.current = false;
        return;
      }

      const delta = currentY - lastScrollYRef.current;

      if (Math.abs(delta) >= threshold) {
        if (delta > 0) {
          setVisibility({ resetKey, hidden: true });
        } else {
          setVisibility({ resetKey, hidden: false });
        }
        lastScrollYRef.current = currentY;
      }

      tickingRef.current = false;
    };

    const handleScroll = () => {
      if (!tickingRef.current) {
        tickingRef.current = true;
        window.requestAnimationFrame(update);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, [resetKey, threshold, topOffset]);

  return isHidden;
}
