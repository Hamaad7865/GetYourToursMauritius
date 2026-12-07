import Link from '@/components/site/LocaleLink';
import type { Locale } from '@/lib/i18n/config';
import { MONTH_NAV, type MonthGuideCopy } from '@/lib/content/month-guides';

/** Season badges, weather figures, why-visit cards, things to know and a local tip — the visual
 *  summary at the top of a month guide. Copy lives in month-guides.ts. */
export function MonthGuideHighlights({ guide }: { guide: MonthGuideCopy }) {
  return (
    <div className="mb-10">
      <ul className="flex flex-wrap gap-2">
        {guide.badges.map((b) => (
          <li
            key={b}
            className="rounded-full border border-teal/25 bg-teal-tint px-3.5 py-1.5 text-[13px] font-bold text-teal-dark"
          >
            {b}
          </li>
        ))}
      </ul>

      <section className="mt-8">
        <h2 className="text-[22px] font-extrabold tracking-tight text-ink">{guide.statsHeading}</h2>
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {guide.stats.map((s) => (
            <div key={s.label} className="rounded-2xl border border-ink/10 bg-white p-4">
              <dt className="text-[12px] font-bold uppercase tracking-wide text-ink-muted">
                {s.label}
              </dt>
              <dd className="mt-1.5 text-[22px] font-extrabold leading-tight text-teal-dark">
                {s.value}
              </dd>
              <dd className="mt-1 text-[13px] leading-snug text-ink/70">{s.note}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-9">
        <h2 className="text-[22px] font-extrabold tracking-tight text-ink">{guide.whyHeading}</h2>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {guide.why.map((w) => (
            <div key={w.title} className="rounded-2xl border border-ink/10 bg-cream/50 p-5">
              <h3 className="text-[16px] font-extrabold text-ink">{w.title}</h3>
              <p className="mt-1.5 text-[14.5px] leading-relaxed text-ink/75">{w.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-9 rounded-2xl border border-gold/30 bg-gold-tint p-5 sm:p-6">
        <h2 className="text-[19px] font-extrabold tracking-tight text-ink">{guide.knowHeading}</h2>
        <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-[14.5px] leading-relaxed text-ink/80 marker:text-gold-dark">
          {guide.know.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
      </section>

      <aside className="mt-5 rounded-2xl bg-teal p-5 text-white sm:p-6">
        <p className="text-[12px] font-bold uppercase tracking-wide text-white/80">
          {guide.tipLabel}
        </p>
        <p className="mt-2 text-[15.5px] font-semibold leading-relaxed">{guide.tip}</p>
        <div className="mt-4 flex flex-wrap gap-2.5">
          {guide.ctas.map((c, i) => {
            const cls =
              i === 0
                ? 'inline-flex items-center rounded-full bg-white px-5 py-2.5 text-sm font-bold text-teal-dark hover:bg-cream'
                : 'inline-flex items-center rounded-full border border-white/50 px-5 py-2.5 text-sm font-bold text-white hover:bg-white/10';
            return c.href.startsWith('#') ? (
              <a key={c.href} href={c.href} className={cls}>
                {c.label}
              </a>
            ) : (
              <Link key={c.href} href={c.href} className={cls}>
                {c.label}
              </Link>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

/** "Mauritius month by month" pills linking every month guide, the current one marked. */
export function MonthGuideNav({ current, locale }: { current: string; locale: Locale }) {
  return (
    <nav aria-label={locale === 'fr' ? 'Mois par mois' : 'Month by month'} className="mt-10">
      <h2 className="text-[20px] font-extrabold tracking-tight text-ink">
        {locale === 'fr' ? 'L’île Maurice mois par mois' : 'Mauritius month by month'}
      </h2>
      <div className="mt-4 flex flex-wrap gap-2.5">
        {MONTH_NAV.map((m) =>
          m.slug === current ? (
            <span
              key={m.slug}
              aria-current="page"
              className="rounded-full bg-teal px-4 py-2 text-[14px] font-bold text-white"
            >
              {m.label[locale]}
            </span>
          ) : (
            <Link
              key={m.slug}
              href={`/blog/${m.slug}`}
              className="rounded-full border border-ink/15 bg-white px-4 py-2 text-[14px] font-semibold text-ink hover:border-teal hover:text-teal"
            >
              {m.label[locale]}
            </Link>
          ),
        )}
      </div>
    </nav>
  );
}
