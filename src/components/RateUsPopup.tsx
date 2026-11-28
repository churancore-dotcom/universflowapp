import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Disc3 } from 'lucide-react';
import { triggerHaptic } from '@/hooks/useHaptics';
import { supabase } from '@/integrations/supabase/client';

const STORAGE_KEY = 'uf_rate_popup_last';
const REVIEWED_KEY = 'uf_reviewed';
const SESSION_COUNT_KEY = 'uf_session_count';
const ONE_WEEK = 7 * 24 * 60 * 60 * 1000;
const MIN_SESSIONS = 5;

interface Props {
  onOpenReview: () => void;
}

const RateUsPopup = ({ onOpenReview }: Props) => {
  const [show, setShow] = useState(false);

  useEffect(() => {
    // Increment session count once per app load
    const sessions = Number(localStorage.getItem(SESSION_COUNT_KEY) || 0) + 1;
    localStorage.setItem(SESSION_COUNT_KEY, String(sessions));

    if (localStorage.getItem(REVIEWED_KEY)) return;
    if (sessions < MIN_SESSIONS) return;

    const last = Number(localStorage.getItem(STORAGE_KEY) || 0);
    if (Date.now() - last < ONE_WEEK) return;

    // Wait until user has actually engaged with the app
    // The device flag is lost on reinstall, app data clear or a new phone, so
    // also ask the server whether this account already left a review.
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const uid = session?.user?.id;
        if (uid) {
          const { data, error } = await supabase.from('app_reviews').select('id').eq('user_id', uid).limit(1);
          if (error) return; // can't confirm: don't risk asking a reviewer again
          if (data && data.length > 0) {
            localStorage.setItem(REVIEWED_KEY, '1');
            return;
          }
        }
      } catch { /* offline: fall back to the device flag already checked */ }
      if (!cancelled && !localStorage.getItem(REVIEWED_KEY)) setShow(true);
    }, 30000);
    return () => { cancelled = true; clearTimeout(t); };
  }, []);

  const dismiss = (mark = true) => {
    if (mark) localStorage.setItem(STORAGE_KEY, String(Date.now()));
    setShow(false);
  };

  const doIt = () => {
    triggerHaptic('impactMedium');
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
    setShow(false);
    setTimeout(onOpenReview, 250);
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="fixed inset-0 z-[205] flex items-end"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(14px)' }}
          onClick={() => dismiss()}
        >
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md mx-auto mb-24 rounded-3xl p-5 bg-card border border-border/50"
            style={{ boxShadow: '0 20px 60px -10px rgba(255,45,85,0.25)' }}
          >
            <div className="text-center">
              <motion.div
                initial={{ scale: 0.5, rotate: -20 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 280, damping: 16, delay: 0.1 }}
                className="inline-flex w-14 h-14 rounded-2xl items-center justify-center mb-3"
                style={{ background: 'linear-gradient(135deg, #FF2D55, #FF6482)' }}
              >
                <Disc3 className="w-7 h-7 text-white" />
              </motion.div>
              <h3 className="text-lg font-extrabold">Loving Universflow?</h3>
              <p className="text-sm text-muted-foreground mt-1 px-2">
                Take 10 seconds to rate us — it really keeps the music going ❤️
              </p>

              <div className="flex flex-col gap-2 mt-5">
                <button
                  onClick={doIt}
                  className="w-full h-11 rounded-2xl font-semibold text-sm text-white"
                  style={{ background: 'linear-gradient(135deg, #FF2D55, #FF6482)' }}
                >
                  Let's do it
                </button>
                <button
                  onClick={() => dismiss(true)}
                  className="w-full h-10 rounded-2xl font-medium text-xs text-muted-foreground bg-muted/30"
                >
                  Remind me later
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default RateUsPopup;
