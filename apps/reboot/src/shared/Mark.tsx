// The Tengvori mark (two brackets joined by a bridge), from brand/favicon.svg, drawn in currentColor.
import { motion } from 'motion/react';

export function Mark({ size = 24, strokeWidth = 5.2, draw = false, className }: { size?: number; strokeWidth?: number; draw?: boolean; className?: string }) {
  const paths = ['M20 6 7 6 7 32 20 32 20 24', 'M28 42 41 42 41 16 28 16 28 24', 'M20 24h8'];
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round">
      {paths.map((d, i) => draw
        ? <motion.path key={d} d={d} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7, delay: 0.15 + i * 0.18, ease: [0.65, 0, 0.35, 1] }} />
        : <path key={d} d={d} />)}
    </svg>
  );
}
