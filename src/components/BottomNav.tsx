import { useEffect, useRef, useState, memo, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Headphones, Search, Library, User } from 'lucide-react';
import { Link, useLocation } from '@/lib/router-compat';
import { useRouter } from '@tanstack/react-router';
import { usePlayer } from '@/contexts/PlayerContext';
import { useChromeVisibility } from '@/hooks/useChromeVisibility';
import { primaryTabIndex, scrollPrimaryPageToTop } from '@/lib/navigation';
import { LiquidTabIndicator } from '@/components/LiquidTabIndicator';

const MotionLink = motion.create(Link);

const navItems = [
  { icon: Headphones, label: 'Listen', path: '/' },
  { icon: Search, label: 'Search', path: '/search' },
  { icon: Library, label: 'Library', path: '/library' },
  { icon: User, label: 'Profile', path: '/profile' },
];

// Pages currently own their bottom bar. Retain only the previous tab label
// (no user data) so a page change cannot reset the liquid transition.
let previousTabLabel: string | undefined;
let transitionFromLabel: string | undefined;

const BottomNav = memo(function BottomNav() {
  const location = useLocation();
  const router = useRouter();
  const { currentSong } = usePlayer();
  const isVisible = useChromeVisibility();
  const tabRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const warmRoutes = () => navItems.forEach((item) => { void router.preloadRoute({ to: item.path }); });
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (idleWindow.requestIdleCallback) {
      const id = idleWindow.requestIdleCallback(warmRoutes, { timeout: 4000 });
      return () => idleWindow.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(warmRoutes, 0);
    return () => window.clearTimeout(id);
  }, [router]);

  const activeIndex = primaryTabIndex(location.pathname);
  const [initialLabel] = useState(() => {
    const label = transitionFromLabel ?? previousTabLabel;
    transitionFromLabel = undefined;
    return label;
  });
  useEffect(() => {
    previousTabLabel = navItems[activeIndex]?.label;
  }, [activeIndex]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLAnchorElement>, idx: number) => {
    if (e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) e.currentTarget.click();
      return;
    }
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % navItems.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + navItems.length) % navItems.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = navItems.length - 1;
    if (next >= 0) {
      e.preventDefault();
      tabRefs.current[next]?.focus();
    }
  }, []);

  return (
    <motion.nav
        aria-label="Primary"
        className="fixed left-0 right-0 z-50 pointer-events-none flex justify-center"
        style={{
          bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 12px)',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + 12px)',
        }}
        initial={false}
        animate={{ y: isVisible ? 0 : 120, opacity: isVisible ? 1 : 0 }}
        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      >
        <div
          ref={listRef}
          role="tablist"
          aria-label="App sections"
          className="liquid-glass liquid-glass-dense iridescent-rim pointer-events-auto relative flex flex-nowrap items-center gap-0.5 px-1.5 py-1.5 rounded-full overflow-hidden w-auto max-w-full"
          style={{ ['--lg-blur' as string]: '40px' }}
        >
          {/* Soft cover glow */}
          {currentSong?.cover_url && (
            <img
              src={currentSong.cover_url}
              alt=""
              aria-hidden
              className="absolute inset-0 w-full h-full object-cover pointer-events-none opacity-20"
              style={{ filter: 'blur(30px) saturate(160%)' }}
            />
          )}

          <LiquidTabIndicator
            listRef={listRef}
            {...(initialLabel ? { initialSelectedLabel: initialLabel } : {})}
            className="rounded-full"
            style={{
              background: 'linear-gradient(180deg, hsl(346 100% 58% / 0.95), hsl(346 100% 46% / 0.95))',
              boxShadow: '0 8px 20px -6px hsl(346 100% 50% / 0.55), inset 0 1px 0 hsl(0 0% 100% / 0.25)',
            }}
          />

          {navItems.map((item, idx) => {
            const isActive = idx === activeIndex;
            const Icon = item.icon;

            return (
              <MotionLink
                key={item.path}
                ref={(el) => { tabRefs.current[idx] = el; }}
                to={item.path}
                preload="intent"
                role="tab"
                aria-label={item.label}
                aria-selected={isActive}
                aria-current={isActive ? 'page' : undefined}
                tabIndex={isActive || (activeIndex === -1 && idx === 0) ? 0 : -1}
                onClick={(event) => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  transitionFromLabel = navItems[activeIndex]?.label;
                  const atRoot = location.pathname === item.path || (item.path === '/' && ['/home', '/index'].includes(location.pathname));
                  if (atRoot) {
                    event.preventDefault();
                    scrollPrimaryPageToTop();
                  }
                }}
                onKeyDown={(e) => handleKeyDown(e, idx)}
                whileTap={{ scale: 0.9 }}
                className="relative flex items-center justify-center h-11 min-w-11 rounded-full shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black/60"
                animate={{
                  paddingLeft: isActive ? 12 : 11,
                  paddingRight: isActive ? 14 : 11,
                }}
                transition={{ type: 'spring', stiffness: 500, damping: 32 }}
              >
                <div className="relative flex items-center gap-1">
                  <Icon
                    aria-hidden="true"
                    focusable="false"
                    className={`w-5 h-5 transition-colors duration-200 ${
                      isActive ? 'text-white' : 'text-white/65'
                    }`}
                    strokeWidth={isActive ? 2.2 : 1.9}
                  />
                  {isActive && (
                    <motion.span
                      key="label"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.16 }}
                      className="overflow-hidden whitespace-nowrap text-[13px] font-semibold text-white tracking-tight"
                    >
                      {item.label}
                    </motion.span>
                  )}
                </div>
              </MotionLink>
            );
          })}
        </div>
    </motion.nav>
  );
});

export default BottomNav;
