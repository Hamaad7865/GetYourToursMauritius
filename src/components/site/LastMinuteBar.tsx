'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '@/components/site/LocaleLink';
import { useT } from '@/components/site/PreferencesProvider';
import { IconX } from '@/components/ui/icons';
import { pushDataLayerEvent } from '@/lib/consent/gtag';
import { useBottomBarOffset } from '@/lib/ui/useBottomBarOffset';

const DISMISS_KEY = 'gyt-last-minute-bar-dismissed';
/** Past the hero and first row: the bar must never sit on top of the search field. */
const SHOW_AFTER_PX = 600;

/**
 * Mobile-only sticky bar pointing at /last-minute-tours-mauritius, for the pages where guests browse
 * before choosing a trip (home, the tour list, the Christmas page). Not on tour pages: they have their
 * own bar (MobileBookBar) and at most one bottom bar may be mounted at a time — see useBottomBarOffset.
 *
 * Starts hidden so SSR and the first client render agree; appears after the visitor has scrolled, and
 * stays gone for the rest of the session once dismissed.
 */
export function LastMinuteBar() {
  const [dismissed, setDismissed] = useState(true);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    try {
      setDismissed(sessionStorage.getItem(DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }
  }, []);

  useEffect(() => {
    if (dismissed) return;
    const onScroll = () => setScrolled(window.scrollY > SHOW_AFTER_PX);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [dismissed]);

  if (dismissed || !scrolled) return null;

  return (
    <Bar
      onDismiss={() => {
        try {
          sessionStorage.setItem(DISMISS_KEY, '1');
        } catch {
          // Storage blocked: dismissed for this page view only.
        }
        setDismissed(true);
      }}
    />
  );
}

/** Mounted only while visible, so the bar's height is published to ContactFloat exactly while it shows. */
function Bar({ onDismiss }: { onDismiss: () => void }) {
  const t = useT();
  const barRef = useRef<HTMLDivElement>(null);
  useBottomBarOffset(barRef);

  return (
    <div
      ref={barRef}
      className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-ink/10 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-10px_30px_-16px_rgba(10,46,54,0.45)] lg:hidden"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-extrabold tracking-tight text-ink">
          {t('Seats free tomorrow')}
        </p>
        <p className="truncate text-[12px] text-ink-muted">{t('Instant confirmation')}</p>
      </div>
      <Link
        href="/last-minute-tours-mauritius"
        onClick={() => pushDataLayerEvent({ event: 'last_minute_cta', placement: 'mobile_bar' })}
        className="gyt-press shrink-0 rounded-full bg-teal px-5 py-2.5 text-sm font-bold text-white shadow-[0_10px_22px_-12px_rgba(14,140,146,0.8)] hover:bg-teal-dark"
      >
        {t('See trips')}
      </Link>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('Close')}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-ink/5 hover:text-ink"
      >
        <IconX width={16} height={16} />
      </button>
    </div>
  );
}
