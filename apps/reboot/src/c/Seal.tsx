// The acceptance seal: Direction C's motif. A ring of text around the Tengvori mark, pressed onto paper.
import { useId } from 'react';
import { motion } from 'motion/react';
import type { Verdict } from '../shared/data';

const COLOR: Record<Verdict, string> = { verified: 'var(--color-pass)', failed: 'var(--color-fail)', unchecked: 'var(--color-wait)' };

export function Seal({ verdict, ring, word, size = 180, press = true, className, rotate = -8 }: { verdict: Verdict; ring: string; word: string; size?: number; press?: boolean; className?: string; rotate?: number }) {
  const id = useId().replace(/:/g, '');
  const c = COLOR[verdict];
  const dashed = verdict === 'unchecked';
  const text = (ring + ' · ').repeat(3);
  return (
    <motion.svg viewBox="0 0 200 200" width={size} height={size} className={className} role="img" aria-label={`${word} — ${ring}`}
      initial={press ? { scale: 1.18, opacity: 0, rotate: rotate - 12 } : false} animate={{ scale: 1, opacity: 0.94, rotate }}
      transition={{ type: 'spring', stiffness: 260, damping: 18, mass: 0.9 }} style={{ color: c }}>
      <defs>
        <filter id={`ink${id}`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" />
        </filter>
        <path id={`r${id}`} d="M100,100 m-72,0 a72,72 0 1,1 144,0 a72,72 0 1,1 -144,0" />
      </defs>
      <g filter={`url(#ink${id})`} fill="none" stroke="currentColor">
        <circle cx="100" cy="100" r="94" strokeWidth="3" strokeDasharray={dashed ? '7 6' : undefined} />
        <circle cx="100" cy="100" r="86" strokeWidth="1.2" />
        <circle cx="100" cy="100" r="56" strokeWidth="1.2" />
        <text fill="currentColor" stroke="none" style={{ font: '600 12.5px var(--font-sans)', letterSpacing: '2.4px' }}><textPath href={`#r${id}`} textLength="440">{text.slice(0, 64)}</textPath></text>
        <g transform="translate(76 66) scale(1)" strokeWidth="4.4" strokeLinejoin="round" strokeLinecap="round"><path d="M20 6 7 6 7 32 20 32 20 24" /><path d="M28 42 41 42 41 16 28 16 28 24" /><path d="M20 24h8" /></g>
        <rect x="38" y="120" width="124" height="26" rx="2" fill="var(--color-sheet)" strokeWidth="1.6" />
        <text x="100" y="138" textAnchor="middle" fill="currentColor" stroke="none" style={{ font: '700 12px var(--font-sans)', letterSpacing: '1.8px' }}>{word}</text>
      </g>
    </motion.svg>
  );
}
