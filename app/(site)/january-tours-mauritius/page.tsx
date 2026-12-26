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
import { SITE, OG_IMAGE } from '@/lib/seo/site';
import { getT, getLocale } from '@/lib/i18n/server';
import { LastMinuteBar } from '@/components/site/LastMinuteBar';

export const runtime = 'edge';

/*
 * The BOOKING page for January ("mauritius tours january", "things to do in mauritius in january",
 * "excursion île Maurice janvier"). The weather searches ("mauritius weather january 2027", "île
 * Maurice en janvier") belong to /blog/mauritius-in-january, which already ranks #6–8 for them; this
 * page links there and the guide links back, the same split as the Christmas page and its guide.
 * Same rules as that page: never say a trip runs on 1–2 January or on a public holiday — message us.
 * The snorkel gear on the shared Île aux Cerfs catamaran is NOT included (owner, 26 Dec 2026).
 * SEASONAL: the dates below are for January 2027. Update them (and the titles) before January 2028.
 */
const PATH = '/january-tours-mauritius';
const TITLE = 'Mauritius Tours in January 2027 | Belle Mare Tours';
const DESCRIPTION =
  'What to book in Mauritius in January 2027: morning catamarans, dolphins, the seaplane and showery-day tours by car. Free new date if weather cancels.';

const DEFAULT_METADATA: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    'Mauritius tours January',
    'things to do in Mauritius in January',
    'Mauritius excursions January 2027',
    'January activities Mauritius',
    'summer tours Mauritius',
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

/** Morning trips on the water: January's calm, warm-sea hours. Best fit first. */
const SEA_SLUGS = [
  'catamaran-cruise-ile-aux-cerfs',
  'the-blue-cruise-ile-aux-cerfs-5-islands-visit',
  'catamaran-cruise-3-northern-island-adventure',
  'swimming-with-dolphins',
  'seaplane',
  'blue-safari-submarine-subscooter',
];

/** Plan B by private car for the showery days. */
const SHOWERY_SLUGS = ['south-tour-mauritius', 'tea-tasting-tour', 'port-louis-city-tour'];

const FAQS_EN = [
  {
    q: 'What are the best tours to book in Mauritius in January?',
    a: 'January is high summer, with the warmest sea of the year, so book your time on the water: a catamaran day to Île aux Cerfs, the 5-island speedboat day, the 3 northern islands by catamaran, an early dolphin swim off Tamarin or the seaplane over the underwater waterfall. Keep a tour by car, such as the south tour or the tea route, for a showery day.',
  },
  {
    q: 'What happens if it rains or a cyclone cancels my tour?',
    a: 'Rain alone rarely stops a trip: showers are short and mornings are often bright. Wind and swell are what count, and the crew decides on the morning. If we cancel a trip because of the weather or the sea, you choose between a free new date and a full refund. When a cyclone warning is in force, boats stay in harbour.',
  },
  {
    q: 'How far ahead should I book tours in January?',
    a: 'For the first days of January, which are still part of the festive rush, book two to three weeks ahead. From about 4 January the island is quiet and a few days ahead is usually enough. Most trips can be cancelled free of charge until the day before.',
  },
  {
    q: 'Can I book a tour on 1 or 2 January?',
    a: 'Both are public holidays, and some trips run while others do not, depending on the crews and drivers. Message us before you book a trip on either day, and we will confirm it for you. The same goes for Thaipoosam Cavadee, a public holiday expected in late January.',
  },
  {
    q: 'Which coast has the best weather in January?',
    a: 'The west coast, from Flic en Flac to Le Morne, is the driest, and the north is drier than the east. The central plateau around Curepipe is by far the wettest. That is why the dolphin trips leave from the sheltered west coast, and why a showery morning in the east is often sunny on the other side of the island.',
  },
  {
    q: 'Is snorkelling gear included on the Île aux Cerfs catamaran?',
    a: 'Not on the shared catamaran: bring your own mask and snorkel. In January the lagoon is 27 to 28 °C, so a rash vest and reef-safe sunscreen matter more than a wetsuit.',
  },
];

// French copy of FAQS_EN, same order/length — feeds both the visible accordion and faqPageJsonLd().
const FAQS_FR = [
  {
    q: 'Quelles excursions réserver à l’île Maurice en janvier ?',
    a: 'Janvier, c’est le plein été et la mer la plus chaude de l’année : réservez vos journées sur l’eau. Une journée en catamaran à l’Île aux Cerfs, la journée des 5 îles en bateau rapide, les 3 îles du nord en catamaran, une nage matinale avec les dauphins à Tamarin ou l’hydravion au-dessus de la cascade sous-marine. Gardez une visite en voiture, comme le tour du sud ou la route du thé, pour un jour d’averses.',
  },
  {
    q: 'Que se passe-t-il si la pluie ou un cyclone annule mon excursion ?',
    a: 'La pluie seule arrête rarement une sortie : les averses sont courtes et les matinées souvent ensoleillées. Ce qui compte, c’est le vent et la houle, et l’équipage décide le matin même. Si nous annulons une sortie à cause de la météo ou de la mer, vous choisissez entre une nouvelle date sans frais et un remboursement complet. Pendant un avis de cyclone, les bateaux restent au port.',
  },
  {
    q: 'Combien de temps à l’avance réserver en janvier ?',
    a: 'Pour les premiers jours de janvier, encore pris dans la cohue des fêtes, réservez deux à trois semaines à l’avance. À partir du 4 janvier environ, l’île est calme et quelques jours avant suffisent en général. La plupart des sorties s’annulent gratuitement jusqu’à la veille.',
  },
  {
    q: 'Peut-on réserver une excursion le 1er ou le 2 janvier ?',
    a: 'Ce sont deux jours fériés : certaines sorties ont lieu et d’autres non, selon les équipages et les chauffeurs. Écrivez-nous avant de réserver une sortie l’un ou l’autre jour, et nous vous la confirmerons. Il en va de même pour le Thaipoosam Cavadee, jour férié attendu fin janvier.',
  },
  {
    q: 'Quelle côte a le meilleur temps en janvier ?',
    a: 'La côte ouest, de Flic en Flac au Morne, est la plus sèche, et le nord est plus sec que l’est. Le plateau central autour de Curepipe est de loin le plus pluvieux. C’est pour cela que les sorties dauphins partent de la côte ouest abritée, et qu’un matin d’averses à l’est est souvent ensoleillé de l’autre côté de l’île.',
  },
  {
    q: 'L’équipement de snorkeling est-il fourni sur le catamaran de l’Île aux Cerfs ?',
    a: 'Pas sur le catamaran partagé : apportez votre masque et votre tuba. En janvier, le lagon est à 27 ou 28 °C, donc un lycra anti-UV et une crème solaire sans danger pour le récif comptent plus qu’une combinaison.',
  },
];

const DATES_EN: [string, string][] = [
  [
    'New Year, Friday 1 and Saturday 2 January:',
    'both are public holidays. Message us to confirm a trip on either day.',
  ],
  [
    'From Monday 4 January:',
    'the festive rush is over. Beaches and boats are quiet, and a few days’ notice is usually enough.',
  ],
  [
    'Thaipoosam Cavadee, expected in late January:',
    'a Tamil festival and a public holiday, with processions to the temples early in the morning. The government confirms the date each year, so message us before you book that day.',
  ],
  [
    'Just after January:',
    'Abolition of Slavery on Monday 1 February, and the Chinese Spring Festival on Saturday 6 February, with dragon dances in Port Louis’s Chinatown.',
  ],
];

const DATES_FR: [string, string][] = [
  [
    'Nouvel An, vendredi 1er et samedi 2 janvier :',
    'deux jours fériés. Écrivez-nous pour confirmer une sortie l’un ou l’autre jour.',
  ],
  [
    'À partir du lundi 4 janvier :',
    'la cohue des fêtes est passée. Plages et bateaux sont calmes, et quelques jours de préavis suffisent en général.',
  ],
  [
    'Thaipoosam Cavadee, attendu fin janvier :',
    'une fête tamoule et un jour férié, avec des processions vers les temples tôt le matin. Le gouvernement fixe la date chaque année : écrivez-nous avant de réserver ce jour-là.',
  ],
  [
    'Juste après janvier :',
    'l’Abolition de l’esclavage le lundi 1er février, et la Fête du Printemps chinoise le samedi 6 février, avec les danses du dragon dans le quartier chinois de Port-Louis.',
  ],
];

export default async function JanuaryToursPage() {
  const t = await getT();
  const locale = await getLocale();
  const fr = locale === 'fr';
  const FAQS = fr ? FAQS_FR : FAQS_EN;
  const DATES = fr ? DATES_FR : DATES_EN;

  // One catalogue read for both grids; a slug the catalogue no longer has simply drops out.
  const picked = await activitiesBySlug(
    [...SEA_SLUGS, ...SHOWERY_SLUGS],
    SEA_SLUGS.length + SHOWERY_SLUGS.length,
  );
  const showery = picked.filter((a) => SHOWERY_SLUGS.includes(a.slug));
  let sea = picked.filter((a) => !SHOWERY_SLUGS.includes(a.slug));
  // If every hand-picked tour was renamed or unpublished, still show bookable tours, not an empty page.
  if (picked.length === 0) sea = await featuredActivities({ limit: 6 });
  const listed = [...sea, ...showery];

  const homeLabel = t('Home');
  const activitiesLabel = t('Activities');
  const pageLabel = t('January tours');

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
        title={t('Mauritius tours in January')}
        intro={t(
          'The warmest sea of the year and quiet beaches after New Year: morning boat trips, dolphins and the seaplane, with a tour by car for the showery days.',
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

        <ContentSection id="intro" title={t('A summer month for the water')}>
          {fr ? (
            <>
              <p>
                Janvier est le cœur de l’été à l’île Maurice : 30 à 31 °C sur la côte, une mer à 27
                ou 28 °C et des matinées souvent calmes et claires. Passé le premier week-end de
                l’année, les vacanciers des fêtes repartent et l’île retrouve son calme : c’est l’un
                des mois les plus tranquilles de l’été sur les lagons.
              </p>
              <p>
                C’est aussi le début de la saison des pluies, avec de fortes averses l’après-midi
                sur les hauteurs. Cette page rassemble les sorties qui conviennent le mieux à
                janvier, avec leurs dates et leurs prix en direct. Pour la météo jour par jour, les
                cyclones et les fêtes du mois, lisez notre guide{' '}
                <InlineLink href="/blog/mauritius-in-january">l’île Maurice en janvier</InlineLink>.
              </p>
            </>
          ) : (
            <>
              <p>
                January is the heart of summer in Mauritius: coastal highs of 30 to 31 °C, a sea of
                27 to 28 °C and mornings that are often calm and clear. After the first weekend of
                the year the festive crowds fly home, and the island turns quiet: it is one of the
                calmest months of the summer on the lagoons.
              </p>
              <p>
                It is also the start of the rainy season, with heavy afternoon showers over the
                hills. This page gathers the trips that suit January best, with live dates and
                prices. For the weather, cyclones and the month’s festivals, read our guide to{' '}
                <InlineLink href="/blog/mauritius-in-january">Mauritius in January</InlineLink>.
              </p>
            </>
          )}
        </ContentSection>

        <FeaturedTours
          title={t('Best January mornings on the water')}
          intro={t('Live dates and prices — tap a trip to pick your day and book online.')}
          activities={sea}
        />
        <RecordInterest topic={`hub:${PATH}`} slugs={listed.map((a) => a.slug)} />

        <ContentSection id="dates" title={t('January 2027 dates to know')}>
          <ul className="flex list-disc flex-col gap-2 pl-5">
            {DATES.map(([day, note]) => (
              <li key={day}>
                <strong className="font-bold text-ink">{day}</strong> {note}
              </li>
            ))}
          </ul>
        </ContentSection>

        <ContentSection id="plan" title={t('How to plan a January week')}>
          {fr ? (
            <>
              <p>
                <strong className="font-bold text-ink">
                  La mer le matin, tôt dans le séjour :
                </strong>{' '}
                nos sorties en bateau partent tôt parce que le matin est le moment le plus calme et
                le plus clair de la journée. Placez la{' '}
                <InlineLink href="/activities/catamaran-cruise-ile-aux-cerfs">
                  croisière en catamaran à l’Île aux Cerfs
                </InlineLink>{' '}
                ou la{' '}
                <InlineLink href="/activities/the-blue-cruise-ile-aux-cerfs-5-islands-visit">
                  journée des 5 îles
                </InlineLink>{' '}
                dans la première moitié de votre séjour : si la météo en déplace une, il vous reste
                des jours pour la refaire.
              </p>
              <p>
                <strong className="font-bold text-ink">Visez l’ouest pour le soleil :</strong> la
                côte ouest est la plus sèche en janvier. La{' '}
                <InlineLink href="/activities/swimming-with-dolphins">
                  nage avec les dauphins
                </InlineLink>{' '}
                part de la baie abritée de Tamarin, et par une matinée claire l’
                <InlineLink href="/activities/seaplane">hydravion</InlineLink> survole la cascade
                sous-marine du Morne.
              </p>
              <p>
                <strong className="font-bold text-ink">Un plan B pour les averses :</strong> le{' '}
                <InlineLink href="/activities/south-tour-mauritius">tour du sud</InlineLink> montre
                les cascades de Chamarel et des Gorges de la Rivière Noire à leur plus fort, la{' '}
                <InlineLink href="/activities/tea-tasting-tour">route du thé</InlineLink> passe par
                l’usine de Bois Chéri et Saint Aubin, et le{' '}
                <InlineLink href="/activities/port-louis-city-tour">tour de Port-Louis</InlineLink>{' '}
                garde le marché et le Caudan Waterfront à l’abri. Plus d’idées sur notre page{' '}
                <InlineLink href="/rainy-day-tours-mauritius">
                  excursions par temps de pluie
                </InlineLink>
                .
              </p>
              <p>
                <strong className="font-bold text-ink">Gardez un jour libre :</strong> si nous
                annulons à cause de la météo ou de la mer, vous choisissez entre une nouvelle date
                sans frais et un remboursement complet. Le délai d’annulation exact figure sur
                chaque page d’excursion et sur notre{' '}
                <InlineLink href="/refunds">page d’annulation</InlineLink>.
              </p>
            </>
          ) : (
            <>
              <p>
                <strong className="font-bold text-ink">
                  The sea in the morning, early in your stay:
                </strong>{' '}
                our boat trips leave early because the morning is the calmest, clearest part of the
                day. Put the{' '}
                <InlineLink href="/activities/catamaran-cruise-ile-aux-cerfs">
                  Île aux Cerfs catamaran
                </InlineLink>{' '}
                or the{' '}
                <InlineLink href="/activities/the-blue-cruise-ile-aux-cerfs-5-islands-visit">
                  5-island day
                </InlineLink>{' '}
                in the first half of your stay: if the weather moves one, you still have days left
                to rebook.
              </p>
              <p>
                <strong className="font-bold text-ink">Go west for the sun:</strong> the west coast
                is the driest in January. The{' '}
                <InlineLink href="/activities/swimming-with-dolphins">dolphin swim</InlineLink>{' '}
                leaves from sheltered Tamarin Bay, and on a clear morning the{' '}
                <InlineLink href="/activities/seaplane">seaplane</InlineLink> flies over the
                underwater waterfall off Le Morne.
              </p>
              <p>
                <strong className="font-bold text-ink">A plan B for the showers:</strong> the{' '}
                <InlineLink href="/activities/south-tour-mauritius">south tour</InlineLink> shows
                the Chamarel and Black River Gorges waterfalls at their fullest, the{' '}
                <InlineLink href="/activities/tea-tasting-tour">tea tasting tour</InlineLink> takes
                in the Bois Chéri factory and Saint Aubin, and the{' '}
                <InlineLink href="/activities/port-louis-city-tour">
                  Port Louis city tour
                </InlineLink>{' '}
                keeps the market and the Caudan Waterfront under cover. More ideas on our{' '}
                <InlineLink href="/rainy-day-tours-mauritius">rainy-day tours</InlineLink> page.
              </p>
              <p>
                <strong className="font-bold text-ink">Keep one day free:</strong> if we cancel
                because of the weather or the sea, you choose between a free new date and a full
                refund. The exact cancellation cut-off is on each tour page and on our{' '}
                <InlineLink href="/refunds">cancellations page</InlineLink>.
              </p>
            </>
          )}
        </ContentSection>

        <FeaturedTours
          title={t('Plan B for a showery day')}
          intro={t(
            'Private tours by car with a driver: waterfalls, tea and the capital, whatever the sky does.',
          )}
          activities={showery}
        />

        <ContentSection id="more" title={t('Plan the rest of your January trip')}>
          <RelatedLinks
            links={[
              { label: t('Mauritius in January'), href: '/blog/mauritius-in-january' },
              { label: t('Rainy-day tours'), href: '/rainy-day-tours-mauritius' },
              { label: t('Cyclone season guide'), href: '/blog/mauritius-cyclone-season' },
              { label: t('Mauritius in February'), href: '/blog/mauritius-in-february' },
              { label: t('Last-minute tours'), href: '/last-minute-tours-mauritius' },
              { label: t('Catamaran cruises'), href: '/mauritius-catamaran-cruise' },
              { label: t('Airport transfers'), href: '/airport-transfers' },
            ]}
          />
        </ContentSection>

        <ContentSection id="faq" title={t('January tours FAQ')}>
          <FaqAccordion items={FAQS} />
        </ContentSection>

        <ContentSection id="book" title={t('Book your January days direct')}>
          {fr ? (
            <p>
              Réservez en ligne en quelques minutes — en direct avec {SITE.operator}, prix fixe,
              sans marge de revendeur, avec prise en charge à votre hôtel partout sur l’île. Une
              question sur la météo ou un jour férié ? Écrivez-nous sur WhatsApp.
            </p>
          ) : (
            <p>
              Book online in minutes — direct with {SITE.operator}, at a fixed price with no
              reseller markup, and pickup from your hotel anywhere on the island. A question about
              the weather or a public holiday? Message us on WhatsApp.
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
              ? 'Bonjour Belle Mare Tours ! Nous serons à Maurice en janvier. Voici nos dates, le nombre de personnes et notre hôtel :'
              : "Hi Belle Mare Tours! We're in Mauritius in January. Here are our dates, party size and hotel:"
          }
        />
        <LastMinuteBar />
      </InfoPage>
    </>
  );
}

/** Built-in metadata merged with the /admin/seo override for this path (see src/lib/seo/override.ts). */
export async function generateMetadata(): Promise<Metadata> {
  return overrideMetadata(PATH, DEFAULT_METADATA);
}
