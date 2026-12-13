import { motion, Transition, useReducedMotion } from 'framer-motion';
import { ReactNode, forwardRef, useRef, useMemo } from 'react';
import { useLocation } from '@/lib/router-compat';
import { usePageScroll } from '@/hooks/usePageScroll';
import { primaryTabIndex } from '@/lib/navigation';
import { NavDirectionContext, useNavDirection } from '@/contexts/NavDirectionContext';

interface PageTransitionProps {
  children: ReactNode;
  className?: string;
}

const pageSpring: Transition = {
  type: "spring" as const,
  stiffness: 460,
  damping: 42,
  mass: 0.45,
};

const pageTiming: Transition = {
  duration: 0.35,
  ease: [0.25, 0.46, 0.45, 0.94],
};

export const NavDirectionProvider = ({ children }: { children: ReactNode }) => {
  const location = useLocation();
  const prevIndexRef = useRef(primaryTabIndex(location.pathname));

  const direction = useMemo(() => {
    const currentIndex = primaryTabIndex(location.pathname);
    if (currentIndex === -1) return 0;
    const prev = prevIndexRef.current;
    prevIndexRef.current = currentIndex;
    if (prev === -1) return 0;
    return currentIndex > prev ? 1 : currentIndex < prev ? -1 : 0;
  }, [location.pathname]);

  return (
    <NavDirectionContext.Provider value={direction}>
      {children}
    </NavDirectionContext.Provider>
  );
};

const PageTransition = ({ children, className = '' }: PageTransitionProps) => {
  const reducedMotion = useReducedMotion();
  const ios = typeof document !== 'undefined' && document.documentElement.classList.contains('ios-style');
  const glass = typeof document !== 'undefined' && document.documentElement.classList.contains('ios-glass');
  return (
    <motion.div
      className={className}
      initial={reducedMotion ? false : ios ? { opacity: 0.6, x: 36, scale: glass ? 0.985 : 1 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
      exit={reducedMotion ? undefined : ios ? { opacity: 0, x: -24, scale: glass ? 0.99 : 1 } : { opacity: 0, y: -4 }}
      transition={reducedMotion ? { duration: 0 } : ios ? { type: 'spring', stiffness: glass ? 380 : 420, damping: glass ? 30 : 38, mass: 0.6 } : { duration: 0.16, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  );
};

export const SheetTransition = ({ children, className = '' }: PageTransitionProps) => {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: "8%", scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: "5%", scale: 0.98 }}
      transition={pageSpring}
    >
      {children}
    </motion.div>
  );
};

export const FadeTransition = forwardRef<HTMLDivElement, PageTransitionProps>(({ children, className = '' }, ref) => {
  return (
    <motion.div
      ref={ref}
      className={className}
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.02 }}
      transition={pageTiming}
    >
      {children}
    </motion.div>
  );
});
FadeTransition.displayName = 'FadeTransition';

export const TabTransition = ({ children, className = '' }: PageTransitionProps) => {
  useNavDirection();
  const root = useRef<HTMLDivElement>(null);
  usePageScroll(root);
  const reducedMotion = useReducedMotion();
  return (
    <motion.div
      className={className}
      ref={root}
      style={{ willChange: 'transform, opacity' }}
      initial={reducedMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? undefined : { opacity: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.12, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
};

export default PageTransition;
