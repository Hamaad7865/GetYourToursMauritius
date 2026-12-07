'use client';

import Link from '@/components/site/LocaleLink';
import { useT } from '@/components/site/PreferencesProvider';
import { pushDataLayerEvent } from '@/lib/consent/gtag';

/**
 * Two pills under the homepage hero's trust line: the last-minute page for guests already on the
 * island (most of our guests book within three days of the trip), and — only through the festive
 * fortnight, decided on the server so the page and its hydration agree — the Christmas & New Year
 * page. Static copy, no data: the homepage is edge-cached and identical for everyone.
 */
export function LastMinuteBanner({ festive }: { festive: boolean }) {
  const t = useT();
  const track = (placement: string) => pushDataLayerEvent({ event: 'last_minute_cta', placement });

  return (
    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
      <Link
        href="/last-minute-tours-mauritius"
        onClick={() => track('home_banner')}
        className="gyt-press inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-[13.5px] font-bold text-white shadow-[0_10px_22px_-14px_rgba(14,140,146,0.9)] hover:bg-teal-dark"
      >
        <span aria-hidden className="h-2 w-2 rounded-full bg-gold-light" />
        {t('On the island? Book for tomorrow')}
        <span aria-hidden>→</span>
      </Link>
      {festive && (
        <Link
          href="/christmas-new-year-tours-mauritius"
          onClick={() => track('home_banner_festive')}
          className="inline-flex items-center rounded-full border border-ink/15 bg-white/80 px-4 py-2 text-[13.5px] font-bold text-ink hover:border-teal hover:text-teal"
        >
          {t('Christmas & New Year tours')}
        </Link>
      )}
    </div>
  );
}
