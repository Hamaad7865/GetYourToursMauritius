import type { Metadata } from 'next';
import { overrideMetadata } from '@/lib/seo/override';
import { InfoPage, EnquireRow } from '@/components/site/InfoPage';
import { Breadcrumb } from '@/components/catalogue/Breadcrumb';
import { JsonLd } from '@/components/seo/JsonLd';
import { RecordInterest } from '@/components/gyg/RecordInterest';
import {
  ContentSection,
  InlineLink,
  FaqAccordion,
  FeaturedTours,
  RelatedLinks,
  BookDirectCta,
} from '@/components/seo/LandingSections';
import { breadcrumbListJsonLd, faqPageJsonLd, itemListJsonLd } from '@/lib/seo/jsonld';
import { activitiesBySlug, featuredActivities } from '@/lib/seo/landing';
import { formatTomorrow, isUnconfirmedHoliday } from '@/lib/seo/last-minute';
import { SITE, OG_IMAGE } from '@/lib/seo/site';
import { getT, getLocale } from '@/lib/i18n/server';
import { publicServiceContext } from '@/lib/http/context';
import { homePicks } from '@/lib/services/home-picks';
import { getLog } from '@/lib/log';
import type { Locale } from '@/lib/i18n/config';
import type { HomePicks } from '@/lib/validation/home-picks';

const slog = getLog('seo');

export const runtime = 'edge';

/*
 * The "I'm here now" booking page. The median guest books three days before the trip and more than
 * half book within three days (production, Sep–Dec 2026): they are already on the island, on a
 * phone, searching for something to do. The grid is the SAME live answer as the homepage's "Still
 * free tomorrow" row (api_home_picks), so a tour appears here only while a seat is genuinely free.
 *
 * Honesty rules, both from the Christmas page and /refunds:
 *   - on 25/31 Dec and 1–2 Jan no operator has confirmed trips, so the page never says a trip runs
 *     then — it swaps the "free tomorrow" claim for a "message us" notice;
 *   - free cancellation closes at 12:00 noon Mauritius time the day before, so a trip booked for
 *     tomorrow after noon today is firm. The FAQ says so rather than implying a free cancel.
 */
const PATH = '/last-minute-tours-mauritius';
const TITLE = 'Last-Minute Tours Mauritius: Book Tomorrow | Belle Mare Tours';
const DESCRIPTION =
  'Last-minute tours in Mauritius with seats free tomorrow: catamaran cruises, dolphin swims and island tours. Book online, hotel pickup included.';

const DEFAULT_METADATA: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    'last minute tours Mauritius',
    'Mauritius tours tomorrow',
    'things to do in Mauritius tomorrow',
    'book a tour Mauritius today',
    'last minute excursions Mauritius',
  ],
  alternates: { canonical: PATH },
  openGraph: {
    type: 'website',
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE.url}${PATH}`,
    images: [OG_IMAGE],
  },
};

const FREE_LIMIT = 12;
const FALLBACK_LIMIT = 6;

const FAQS_EN = [
  {
    q: 'Can I book a tour in Mauritius for tomorrow?',
    a: 'Yes. Most of our trips can be booked online the day before, and this page lists the ones with seats free right now. Pick a trip, choose tomorrow’s date and pay online for instant confirmation. A few trips need more notice, and the tour page says so.',
  },
  {
    q: 'Can I book a trip for today?',
    a: 'Same-day trips depend on the boat crews, the drivers and the weather. Message us on WhatsApp with your party size and hotel and we will tell you what is still possible today.',
  },
  {
    q: 'Can I cancel a last-minute booking?',
    a: 'Free cancellation closes at 12:00 noon Mauritius time on the day before your trip. Book tomorrow’s trip before noon today and you can still cancel free of charge; after noon the booking is firm. If we cancel because of the weather or the sea, you choose between a free new date and a full refund.',
  },
  {
    q: 'What time will I be picked up?',
    a: 'Pickup is door to door from your hotel, villa or Airbnb anywhere on the island, and we confirm your pickup time when you book.',
  },
  {
    q: 'Which trips suit a last-minute plan?',
    a: 'Boat days, such as the Île aux Cerfs catamaran or a dolphin swim, need a calm sea, so check the forecast the evening before. A private island tour with a driver-guide is the easier choice on a showery day, and an airport transfer is worth booking before your flight home.',
  },
  {
    q: 'Can I book a trip on Christmas Day or New Year’s Day?',
    a: 'Some trips run on the public holidays and some do not, depending on the boat crews and drivers. Message us before you book a trip on 25 or 31 December, or on 1 or 2 January, and we will confirm the day for you.',
  },
];

// French copy of FAQS_EN, same order/length — feeds both the visible accordion and faqPageJsonLd().
const FAQS_FR = [
  {
    q: 'Peut-on réserver une excursion à l’île Maurice pour demain ?',
    a: 'Oui. La plupart de nos sorties se réservent en ligne la veille, et cette page liste celles qui ont encore des places en ce moment. Choisissez une sortie, la date de demain et payez en ligne : la confirmation est immédiate. Quelques sorties demandent plus de préavis, et la page de l’excursion le précise.',
  },
  {
    q: 'Peut-on réserver une sortie pour aujourd’hui ?',
    a: 'Les sorties le jour même dépendent des équipages, des chauffeurs et de la météo. Écrivez-nous sur WhatsApp avec le nombre de personnes et votre hôtel, et nous vous dirons ce qui est encore possible aujourd’hui.',
  },
  {
    q: 'Peut-on annuler une réservation de dernière minute ?',
    a: 'L’annulation gratuite se termine à 12 h (heure de Maurice) la veille de la sortie. Si vous réservez la sortie de demain avant midi aujourd’hui, vous pouvez encore annuler sans frais ; après midi, la réservation est ferme. Si nous annulons à cause de la météo ou de la mer, vous choisissez entre une nouvelle date sans frais et un remboursement complet.',
  },
  {
    q: 'À quelle heure vient-on nous chercher ?',
    a: 'La prise en charge se fait porte à porte depuis votre hôtel, villa ou Airbnb partout sur l’île, et nous vous confirmons l’heure à la réservation.',
  },
  {
    q: 'Quelles sorties conviennent à un programme de dernière minute ?',
    a: 'Les sorties en mer, comme le catamaran à l’Île aux Cerfs ou la nage avec les dauphins, demandent une mer calme : consultez la météo la veille au soir. Un tour privé de l’île avec chauffeur-guide est plus simple un jour d’averses, et un transfert aéroport se réserve volontiers avant votre vol retour.',
  },
  {
    q: 'Peut-on réserver une sortie le jour de Noël ou le 1er janvier ?',
    a: 'Certaines sorties ont lieu les jours fériés et d’autres non, selon les équipages et les chauffeurs. Écrivez-nous avant de réserver une sortie le 25 ou le 31 décembre, ou le 1er ou le 2 janvier, et nous vous confirmerons la date.',
  },
];

async function loadPicks(locale: Locale): Promise<HomePicks | null> {
  try {
    return await homePicks(publicServiceContext(locale));
  } catch (error) {
    slog.error('last_minute_picks_failed', { err: error });
    return null;
  }
}

export default async function LastMinuteToursPage() {
  const t = await getT();
  const locale = await getLocale();
  const fr = locale === 'fr';
  const FAQS = fr ? FAQS_FR : FAQS_EN;

  const picks = await loadPicks(locale);
  const holiday = picks != null && isUnconfirmedHoliday(picks.date);
  // Best sellers first: the picks list is in catalogue order, which puts hikes ahead of the boat days
  // guests actually book. A tour missing from mostBooked keeps its place after the ranked ones.
  const rank = new Map((picks?.mostBooked ?? []).map((slug, i) => [slug, i]));
  const freeSlugs = [...(picks?.freeTomorrow ?? [])].sort(
    (a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity),
  );
  const free = picks && !holiday ? await activitiesBySlug(freeSlugs, FREE_LIMIT) : [];
  // Nothing free (or a holiday): still show bookable tours so the page is never an empty promise.
  const fallback = free.length === 0 ? await featuredActivities({ limit: FALLBACK_LIMIT }) : [];
  const listed = free.length > 0 ? free : fallback;
  const day = picks ? formatTomorrow(picks.date, locale) : '';

  const homeLabel = t('Home');
  const activitiesLabel = t('Activities');
  const pageLabel = t('Last-minute tours');

  return (
    <>
      <JsonLd
        data={breadcrumbListJsonLd([
          { name: homeLabel, path: '/' },
          { name: activitiesLabel, path: '/activities' },
          { name: pageLabel, path: PATH },
        ])}
      />
      <JsonLd data={faqPageJsonLd(FAQS)} />
      {listed.length > 0 && (
        <JsonLd
          data={itemListJsonLd(
            listed.map((a) => ({ name: a.title, path: `/activities/${a.slug}` })),
          )}
        />
      )}

      <InfoPage
        eyebrow={pageLabel}
        title={t('Last-minute tours in Mauritius')}
        intro={t(
          'Already on the island? Book a trip for tomorrow online, direct with a local operator, with hotel pickup and instant confirmation.',
        )}
        meta={t(
          'Operated by {operator} · door-to-door pickup island-wide · rated 4.8/5 from 1,000+ reviews.',
          { operator: SITE.operator },
        )}
      >
        <Breadcrumb
          trail={[
            { label: homeLabel, href: '/' },
            { label: activitiesLabel, href: '/activities' },
          ]}
          current={pageLabel}
        />

        {holiday && (
          <div className="mt-6 rounded-2xl border border-gold/30 bg-gold-tint p-5 text-[15px] leading-relaxed text-ink/85">
            <strong className="font-bold text-ink">{t('Tomorrow is a public holiday')}</strong>{' '}
            {fr
              ? 'Certaines sorties ont lieu ce jour-là et d’autres non. Écrivez-nous sur WhatsApp avant de réserver et nous vous confirmerons ce qui est possible.'
              : 'Some trips run that day and some do not. Message us on WhatsApp before you book and we will confirm what is possible.'}
          </div>
        )}

        <FeaturedTours
          title={free.length > 0 ? t('Free tomorrow, {date}', { date: day }) : t('Popular trips')}
          intro={
            free.length > 0
              ? t('Live availability — tap a trip to choose your time and book online.')
              : t('Tap a trip to see the next free days and book online.')
          }
          activities={listed}
        />
        <RecordInterest topic={`hub:${PATH}`} slugs={listed.map((a) => a.slug)} />

        <ContentSection id="how" title={t('How booking for tomorrow works')}>
          {fr ? (
            <>
              <p>
                Choisissez une sortie ci-dessus, sélectionnez la date et l’heure de départ, puis
                payez en ligne : la confirmation est immédiate et nous vous confirmons l’heure de
                prise en charge à votre hôtel. Le prix est fixe, sans marge de revendeur.
              </p>
              <p>
                L’annulation est gratuite jusqu’à 12 h (heure de Maurice) la veille de la sortie.
                Une sortie réservée pour demain après midi est donc ferme, sauf si nous annulons à
                cause de la météo : vous choisissez alors une nouvelle date sans frais ou un
                remboursement complet. Les détails sont sur la{' '}
                <InlineLink href="/refunds">page d’annulation</InlineLink>.
              </p>
              <p>
                Il vous faut quelque chose pour aujourd’hui ? Écrivez-nous sur WhatsApp : nous vous
                dirons ce qui est encore possible.
              </p>
            </>
          ) : (
            <>
              <p>
                Pick a trip above, choose the date and departure time, and pay online: confirmation
                is instant and we confirm your pickup time at your hotel. The price is fixed, with
                no reseller markup.
              </p>
              <p>
                Cancellation is free until 12:00 noon Mauritius time on the day before the trip, so
                a trip booked for tomorrow after noon today is firm — unless we cancel because of
                the weather, in which case you choose a free new date or a full refund. The details
                are on our <InlineLink href="/refunds">cancellations page</InlineLink>.
              </p>
              <p>
                Need something for today? Message us on WhatsApp and we will tell you what is still
                possible.
              </p>
            </>
          )}
        </ContentSection>

        <ContentSection id="ideas" title={t('A trip for every kind of day')}>
          {fr ? (
            <>
              <p>
                <strong className="font-bold text-ink">Une journée en mer :</strong> la{' '}
                <InlineLink href="/activities/catamaran-cruise-ile-aux-cerfs">
                  croisière en catamaran à l’Île aux Cerfs
                </InlineLink>{' '}
                ou la <InlineLink href="/dolphin-swim-mauritius">nage avec les dauphins</InlineLink>{' '}
                sont les sorties les plus demandées : réservez-les pour un jour de mer calme.
              </p>
              <p>
                <strong className="font-bold text-ink">Un jour d’averses :</strong> le{' '}
                <InlineLink href="/activities/port-louis-city-tour">tour de Port-Louis</InlineLink>{' '}
                ou un tour privé de l’île avec chauffeur-guide se passent bien de la plage.
              </p>
              <p>
                <strong className="font-bold text-ink">Avant de rentrer :</strong> un{' '}
                <InlineLink href="/airport-transfers">transfert aéroport</InlineLink> à prix fixe,
                avec un chauffeur qui vous prend à l’hôtel à l’heure de votre vol.
              </p>
            </>
          ) : (
            <>
              <p>
                <strong className="font-bold text-ink">A day on the water:</strong> the{' '}
                <InlineLink href="/activities/catamaran-cruise-ile-aux-cerfs">
                  Île aux Cerfs catamaran
                </InlineLink>{' '}
                or a <InlineLink href="/dolphin-swim-mauritius">dolphin swim</InlineLink> are the
                trips guests ask for most: book them for a calm-sea day.
              </p>
              <p>
                <strong className="font-bold text-ink">A showery day:</strong> the{' '}
                <InlineLink href="/activities/port-louis-city-tour">
                  Port Louis city tour
                </InlineLink>{' '}
                or a private island tour with a driver-guide works fine without the beach.
              </p>
              <p>
                <strong className="font-bold text-ink">Before you fly home:</strong> a fixed-price{' '}
                <InlineLink href="/airport-transfers">airport transfer</InlineLink>, with a driver
                who collects you from your hotel in time for your flight.
              </p>
            </>
          )}
        </ContentSection>

        <ContentSection id="plan" title={t('Plan the rest of your stay')}>
          <RelatedLinks
            links={[
              {
                label: t('Christmas & New Year tours'),
                href: '/christmas-new-year-tours-mauritius',
              },
              { label: t('Mauritius in December'), href: '/blog/mauritius-in-december' },
              { label: t('Catamaran cruises'), href: '/mauritius-catamaran-cruise' },
              { label: t('Dolphin swims'), href: '/dolphin-swim-mauritius' },
              { label: t('Things to do in Belle Mare'), href: '/things-to-do-in-belle-mare' },
              { label: t('Airport transfers'), href: '/airport-transfers' },
            ]}
          />
        </ContentSection>

        <ContentSection id="faq" title={t('Last-minute tours FAQ')}>
          <FaqAccordion items={FAQS} />
        </ContentSection>

        <ContentSection id="book" title={t('Book your trip direct')}>
          {fr ? (
            <p>
              Réservez en ligne en quelques minutes — en direct avec {SITE.operator}, prix fixe,
              sans marge de revendeur, avec prise en charge à votre hôtel partout sur l’île. Une
              question avant de réserver ? Écrivez-nous sur WhatsApp.
            </p>
          ) : (
            <p>
              Book online in minutes — direct with {SITE.operator}, at a fixed price with no
              reseller markup, and pickup from your hotel anywhere on the island. A question before
              you book? Message us on WhatsApp.
            </p>
          )}
          <BookDirectCta
            primary={{ href: '/activities', label: t('Browse tours & activities') }}
            secondary={{ href: '/airport-transfers', label: t('Book an airport transfer') }}
          />
        </ContentSection>

        <EnquireRow
          message={
            fr
              ? 'Bonjour Belle Mare Tours ! Nous aimerions réserver une sortie pour demain. Voici notre date, le nombre de personnes et notre hôtel :'
              : "Hi Belle Mare Tours! We'd like to book a trip for tomorrow. Here are our date, party size and hotel:"
          }
        />
      </InfoPage>
    </>
  );
}

/** Built-in metadata merged with the /admin/seo override for this path (see src/lib/seo/override.ts). */
export async function generateMetadata(): Promise<Metadata> {
  return overrideMetadata(PATH, DEFAULT_METADATA);
}
