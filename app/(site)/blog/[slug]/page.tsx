import type { Metadata } from 'next';
import Link from '@/components/site/LocaleLink';
import { notFound } from 'next/navigation';
import { InfoPage, EnquireRow } from '@/components/site/InfoPage';
import { JsonLd } from '@/components/seo/JsonLd';
import { renderBlocks } from '@/components/content/RichText';
import { formatPostDate, POST_META_FR } from '@/lib/content/blog';
import { loadPost, loadRelatedPosts } from '@/lib/content/blog-live';
import {
  MAX_POST_TOURS,
  POST_HUBS,
  postInterestTopic,
  toursForPost,
} from '@/lib/content/tour-links';
import { activitiesBySlug } from '@/lib/seo/landing';
import { ActivityGrid } from '@/components/catalogue/ActivityGrid';
import { RecordInterest } from '@/components/gyg/RecordInterest';
import { MonthGuideHighlights, MonthGuideNav } from '@/components/content/MonthGuide';
import { MONTH_GUIDES, MONTH_NAV } from '@/lib/content/month-guides';
import { articleJsonLd, breadcrumbListJsonLd, faqPageJsonLd } from '@/lib/seo/jsonld';
import { SITE, OG_IMAGE } from '@/lib/seo/site';
import { fitSnippet } from '@/lib/seo/snippet';
import { getT, getLocale } from '@/lib/i18n/server';
import { localeAlternates, localePath } from '@/lib/i18n/routing';

export const runtime = 'edge';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const locale = await getLocale();
  const p = await loadPost(slug, locale);
  if (!p) return { title: 'Article not found' };
  // metaTitle/metaDescription are hand-tuned SEO copy that only exists in English — PostTranslation
  // deliberately excludes them (see blog.ts: they're editorial polish, not the article itself, and
  // nobody has written French SEO variants for ~30 posts yet). For French, fall back to the post's
  // own translated title/excerpt (already resolved above, since loadPost got the locale) rather than
  // serving an English SEO variant on an otherwise-French page. Not a structured-data violation
  // either way — this is <title>/<meta description>, not visible page content.
  // The excerpt is card copy, not snippet copy — 40 of 44 French posts ran past 200 characters and
  // were cut mid-sentence by Google — so fit it to the snippet window. POST_META_FR carries French SEO
  // copy for the few posts where Search Console showed the translated title missing the query.
  const fr = locale === 'fr' ? POST_META_FR[p.slug] : undefined;
  const title = locale === 'fr' ? (fr?.metaTitle ?? p.title) : p.metaTitle || p.title;
  const description =
    locale === 'fr' ? (fr?.metaDescription ?? fitSnippet(p.excerpt)) : p.metaDescription;
  return {
    title,
    description,
    alternates: localeAlternates(p.path, locale),
    openGraph: {
      type: 'article',
      title,
      description,
      url: `${SITE.url}${localePath(locale, p.path)}`,
      locale: locale === 'fr' ? 'fr_FR' : 'en_GB',
      publishedTime: p.datePublished,
      ...(p.dateModified ? { modifiedTime: p.dateModified } : {}),
      // The post's own cover photo beats the site-wide default on social shares.
      images: p.heroImageUrl ? [{ url: p.heroImageUrl }] : [OG_IMAGE],
    },
  };
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const locale = await getLocale();
  // Together, not one after the other: each is a round trip to the database, and none of the three
  // needs another's answer (a post's slug is the URL slug).
  const [p, related, tours] = await Promise.all([
    loadPost(slug, locale),
    loadRelatedPosts(slug, 3, locale),
    activitiesBySlug(toursForPost(slug), MAX_POST_TOURS),
  ]);
  if (!p) notFound();
  const hub = POST_HUBS[p.slug];
  const interestTopic = postInterestTopic(slug);
  const monthGuide = MONTH_GUIDES[p.slug]?.[locale];
  const inMonthNav = MONTH_NAV.some((m) => m.slug === p.slug);
  const t = await getT();

  return (
    <>
      <JsonLd
        data={articleJsonLd({
          title: p.title,
          description: p.metaDescription,
          path: p.path,
          datePublished: p.datePublished,
          dateModified: p.dateModified,
          image: p.heroImageUrl,
        })}
      />
      <JsonLd
        data={breadcrumbListJsonLd([
          { name: t('Home'), path: '/' },
          { name: t('Blog'), path: '/blog' },
          { name: p.title, path: p.path },
        ])}
      />
      {p.faq.length > 0 && <JsonLd data={faqPageJsonLd(p.faq)} />}

      <InfoPage
        eyebrow={t('Mauritius travel blog · {mins} min read', { mins: p.readMins })}
        title={p.title}
        intro={p.excerpt}
        meta={
          p.dateModified
            ? t('Updated {date} by {operator}', {
                date: formatPostDate(p.dateModified, locale),
                operator: SITE.operator,
              })
            : t('Published {date} by {operator}', {
                date: formatPostDate(p.datePublished, locale),
                operator: SITE.operator,
              })
        }
        heroImage={p.heroImageUrl ?? undefined}
      >
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="mb-6 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted"
        >
          <Link href="/" className="hover:text-teal">
            {t('Home')}
          </Link>
          <span className="text-ink/25">/</span>
          <Link href="/blog" className="hover:text-teal">
            {t('Blog')}
          </Link>
          <span className="text-ink/25">/</span>
          <span className="font-semibold text-ink">{p.title}</span>
        </nav>

        <article className="max-w-3xl">
          {monthGuide && (
            <MonthGuideHighlights
              guide={
                // The "#book" button jumps to the tour grid below; drop it when there is no grid.
                tours.length > 0
                  ? monthGuide
                  : { ...monthGuide, ctas: monthGuide.ctas.filter((c) => !c.href.startsWith('#')) }
              }
            />
          )}
          {p.sections.map((section) => (
            <section key={section.heading} className="mt-8 first:mt-0">
              <h2 className="text-[22px] font-extrabold tracking-tight text-ink">
                {section.heading}
              </h2>
              {section.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={section.imageUrl}
                  alt={section.heading}
                  loading="lazy"
                  className="mt-4 w-full rounded-2xl border border-ink/10 object-cover"
                />
              )}
              <div className="mt-3">{renderBlocks(section.paragraphs)}</div>
            </section>
          ))}

          {p.faq.length > 0 && (
            <section className="mt-10 border-t border-ink/10 pt-8">
              <h2 className="text-[22px] font-extrabold tracking-tight text-ink">
                {t('Frequently asked questions')}
              </h2>
              <div className="mt-4 flex flex-col gap-2.5">
                {p.faq.map((f) => (
                  <details
                    key={f.q}
                    className="group rounded-xl border border-ink/10 bg-white px-4 py-3 open:bg-cream/40"
                  >
                    <summary className="cursor-pointer list-none text-[15px] font-bold text-ink marker:hidden">
                      {f.q}
                    </summary>
                    <p className="mt-2 text-[14.5px] leading-relaxed text-ink/75">{f.a}</p>
                  </details>
                ))}
              </div>
            </section>
          )}

          {inMonthNav && <MonthGuideNav current={p.slug} locale={locale} />}
        </article>

        {/* The tours this guide is about (see tour-links.ts), and the landing page that sells them.
            Guides are where most of the site's search visitors arrive; without this they had no way
            from the article to a tour except the header. Inline French: two labels. */}
        {tours.length > 0 && (
          <section id="book" className="mt-12 scroll-mt-28 border-t border-ink/10 pt-8">
            <h2 className="text-[20px] font-extrabold tracking-tight text-ink">
              {locale === 'fr' ? 'Réservez l’expérience' : 'Book the experience'}
            </h2>
            {hub && (
              <p className="mt-2 text-[15px] leading-snug text-ink/75">
                {locale === 'fr' ? 'Tout voir : ' : 'See them all: '}
                <Link href={hub.href} className="font-semibold text-teal-dark hover:underline">
                  {hub.label[locale]}
                </Link>
              </p>
            )}
            <div className="mt-5">
              <ActivityGrid activities={tours} />
            </div>
            {interestTopic && (
              <RecordInterest topic={interestTopic} slugs={tours.map((a) => a.slug)} />
            )}
          </section>
        )}

        {related.length > 0 && (
          <section className="mt-12 border-t border-ink/10 pt-8">
            <h2 className="text-[20px] font-extrabold tracking-tight text-ink">
              {t('Keep reading')}
            </h2>
            <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-3">
              {related.map((r) => (
                <Link
                  key={r.slug}
                  // Same-language link: a French article pointing at the English URL passes nothing
                  // to the French page the reader (and Google) actually wants next.
                  href={localePath(locale, r.path)}
                  className="group rounded-2xl border border-ink/10 bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-lg"
                >
                  <div className="text-[12px] font-semibold text-ink-muted">
                    {t('{mins} min read', { mins: r.readMins })}
                  </div>
                  <h3 className="mt-1.5 text-[15.5px] font-extrabold leading-snug text-ink group-hover:text-teal">
                    {r.title}
                  </h3>
                </Link>
              ))}
            </div>
          </section>
        )}

        <EnquireRow
          message={`Hi Belle Mare Tours! I read your guide "${p.title}" and I'd like to plan a trip.`}
        />
      </InfoPage>
    </>
  );
}
