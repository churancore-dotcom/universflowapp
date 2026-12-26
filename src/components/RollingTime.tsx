import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

/** Clock text whose digits roll like a tape counter when they change. */
export function RollingTime({ value, className = '' }: { value: string; className?: string }) {
  const reduceMotion = useReducedMotion();
  if (reduceMotion) return <span className={className}>{value}</span>;
  const chars = value.split('');
  return (
    <span className={`inline-flex overflow-hidden leading-none ${className}`} aria-label={value} role="text" style={{ paddingBlock: 1 }}>
      {chars.map((char, index) => {
        // Keyed from the right so the seconds column keeps its place as minutes grow.
        const slot = chars.length - index;
        return /\d/.test(char) ? (
          <span key={slot} className="relative inline-block" aria-hidden>
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span key={char} className="inline-block"
                initial={{ y: '70%', opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: '-70%', opacity: 0 }}
                transition={{ type: 'spring', stiffness: 620, damping: 34, mass: 0.5 }}>
                {char}
              </motion.span>
            </AnimatePresence>
          </span>
        ) : <span key={slot} aria-hidden>{char}</span>;
      })}
    </span>
  );
}
