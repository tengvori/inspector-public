import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useInView, useReducedMotion } from 'motion/react';

/** Steps through a sequence while it is on screen and the tab is visible; pauses otherwise. Reduced motion starts
 *  at the final step and never autoplays. */
export function useSequence(durations: number[], opts: { loopPause?: number } = {}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.35 });
  const reduced = useReducedMotion();
  const [step, setStep] = useState(reduced ? durations.length - 1 : 0);
  const [playing, setPlaying] = useState(!reduced);
  const [visible, setVisible] = useState(true);
  useEffect(() => { const on = () => setVisible(!document.hidden); document.addEventListener('visibilitychange', on); return () => document.removeEventListener('visibilitychange', on); }, []);
  useEffect(() => { if (reduced) { setPlaying(false); setStep(durations.length - 1); } }, [reduced, durations.length]);
  useEffect(() => {
    if (!playing || !inView || !visible) return;
    const last = step >= durations.length - 1;
    if (last && opts.loopPause === undefined) { setPlaying(false); return; }
    const id = setTimeout(() => setStep((s) => (s >= durations.length - 1 ? 0 : s + 1)), last ? opts.loopPause! : durations[step]);
    return () => clearTimeout(id);
  }, [playing, inView, visible, step, durations, opts.loopPause]);
  return {
    ref, step, playing, reduced: !!reduced, total: durations.length,
    play: () => { if (step >= durations.length - 1) setStep(0); setPlaying(true); },
    pause: () => setPlaying(false),
    replay: () => { setStep(0); setPlaying(true); },
    go: (n: number) => { setStep(n); setPlaying(false); },
  };
}

/** Escape closes; focus moves into the panel on open and back to the opener on close. */
export function useDialog(open: boolean, close: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab' && panel.current) {
        const f = [...panel.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input,select,[tabindex]:not([tabindex="-1"])')];
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', key);
    const html = document.documentElement; const prev = html.style.overflow; html.style.overflow = 'hidden';
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('[data-autofocus],button,a[href]')?.focus());
    return () => { document.removeEventListener('keydown', key); html.style.overflow = prev; opener?.focus?.(); };
  }, [open, close]);
  return panel;
}

// false while rendering at build time (no screen yet); hydration starts from that and then follows the real screen
export const useMedia = (q: string) => useSyncExternalStore(
  (on) => { const mq = matchMedia(q); mq.addEventListener('change', on); return () => mq.removeEventListener('change', on); },
  () => matchMedia(q).matches, () => false);
