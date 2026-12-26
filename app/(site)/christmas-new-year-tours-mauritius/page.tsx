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
 * The BOOKING page for the festive fortnight ("christmas tours mauritius", "excursion noël île
 * Maurice"). The informational searches ("christmas in mauritius", "réveillon île Maurice") belong to
 * /blog/christmas-and-new-year-in-mauritius; this page links there and it links back, so the two do
 * not compete. Same rule as that post: never say a trip runs on 25 or 31 December or 1–2 January —
 * no operator has confirmed those days, so the copy sends guests to us to confirm them.
 * SEASONAL: the dates below are for 2026–27. Update them (and the titles) before December 2027.
 */
const PATH = '/christmas-new-year-tours-mauritius';
const TITLE = 'Christmas & New Year Tours Mauritius 2026 | Belle Mare Tours';
const DESCRIPTION =
  'Christmas and New Year tours in Mauritius, booked direct: catamaran days, dolphins, sunset sails and private boats for the festive fortnight.';

const DEFAULT_METADATA: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    'christmas tours Mauritius',
    'Mauritius christmas activities',
    'new year tours Mauritius',
    'things to do in Mauritius at christmas',
    'festive season Mauritius excursions',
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

/** Shared day trips that suit the festive fortnight, best fit first. */
const FESTIVE_SLUGS = [
  'catamaran-cruise-ile-aux-cerfs',
  'the-blue-cruise-ile-aux-cerfs-5-islands-visit',
  'catamaran-sunset-cruise',
  'swimming-with-dolphins',
  'casela-world-of-adventures',
  'port-louis-city-tour',
];

/** Private boats and the once-in-a-trip flights: family groups and Christmas presents. */
const FESTIVE_TREAT_SLUGS = [
  'private-full-day-catamaran-ile-aux-cerfs',
  'private-luxury-speedboat-5-island',
  'seaplane',
  'helicotour',
];

const FAQS_EN = [
  {
    q: 'What are the best tours to book over Christmas in Mauritius?',
    a: 'December is high summer, so the water is the star: a catamaran day to Île aux Cerfs, the 5-island speedboat day on the east coast, an early dolphin swim off Tamarin or a sunset sail from Grand Baie. Families love Casela on the west coast, and a private boat suits a family group who want the day to themselves.',
  },
  {
    q: 'How far ahead should I book tours for Christmas and New Year?',
    a: 'For trips between 20 December and 3 January, book two to three weeks ahead, especially boat trips at weekends. Private boats go first. Earlier in December a few days ahead is usually enough. Most trips can be cancelled free of charge until the day before, so holding a date costs you little.',
  },
  {
    q: 'Can I book a tour on Christmas Day or New Year’s Day?',
    a: 'Some trips run on the public holidays and some do not, depending on the boat crews and drivers. Message us before you book a trip on 25 or 31 December, or on 1 or 2 January, and we will confirm the day for you. On the other days of the festive fortnight, trips run as usual and you can book them online.',
  },
  {
    q: 'Is there a boat trip on New Year’s Eve?',
    a: 'Trips on 31 December are confirmed case by case, depending on the crews and the sea. Message us with your party size and hotel and we will tell you what is possible that day. For the midnight fireworks, the public beaches at Belle Mare, Grand Baie, Mont Choisy and Flic en Flac are the liveliest places to be.',
  },
  {
    q: 'What happens if the weather cancels my trip?',
    a: 'December is summer and cyclone season, though a cyclone in December is uncommon. If we cancel a trip because of the weather or the sea, you choose between a free new date and a full refund. Keep one flexible day in your plans so a lost boat day is easy to move.',
  },
  {
    q: 'Do you pick up from hotels over the festive season?',
    a: 'Yes. Pickup is door to door from hotels, villas and Airbnbs anywhere on the island, as on every other day. Roads around Port Louis, Grand Baie and the popular beaches are at their busiest on 24, 25 and 31 December, so we confirm your pickup time when you book.',
  },
];

// French copy of FAQS_EN, same order/length — feeds both the visible accordion and faqPageJsonLd().
const FAQS_FR = [
  {
    q: 'Quelles excursions réserver pour Noël à l’île Maurice ?',
    a: 'Décembre, c’est le plein été : la mer est la vedette. Une journée en catamaran à l’Île aux Cerfs, la journée des 5 îles en bateau rapide sur la côte est, une nage matinale avec les dauphins à Tamarin ou une croisière au coucher du soleil depuis Grand Baie. Les familles adorent Casela sur la côte ouest, et un bateau privé convient à une famille qui veut la journée pour elle seule.',
  },
  {
    q: 'Combien de temps à l’avance réserver pour Noël et le Nouvel An ?',
    a: 'Pour les sorties entre le 20 décembre et le 3 janvier, réservez deux à trois semaines à l’avance, surtout les sorties en bateau le week-end. Les bateaux privés partent en premier. Plus tôt en décembre, quelques jours avant suffisent en général. La plupart des sorties s’annulent gratuitement jusqu’à la veille : bloquer une date ne vous coûte presque rien.',
  },
  {
    q: 'Peut-on réserver une excursion le jour de Noël ou le 1er janvier ?',
    a: 'Certaines sorties ont lieu les jours fériés et d’autres non, selon les équipages et les chauffeurs. Écrivez-nous avant de réserver une sortie le 25 ou le 31 décembre, ou le 1er ou le 2 janvier, et nous vous confirmerons la date. Les autres jours de la quinzaine des fêtes, les sorties ont lieu normalement et se réservent en ligne.',
  },
  {
    q: 'Y a-t-il une sortie en bateau le soir du réveillon ?',
    a: 'Les sorties du 31 décembre se confirment au cas par cas, selon les équipages et l’état de la mer. Écrivez-nous avec le nombre de personnes et votre hôtel, et nous vous dirons ce qui est possible ce jour-là. Pour les feux d’artifice de minuit, les plages publiques de Belle Mare, Grand Baie, Mont Choisy et Flic en Flac sont les plus animées.',
  },
  {
    q: 'Que se passe-t-il si la météo annule ma sortie ?',
    a: 'Décembre, c’est l’été et la saison des cyclones, même si un cyclone en décembre est rare. Si nous annulons une sortie à cause de la météo ou de la mer, vous choisissez entre une nouvelle date sans frais et un remboursement complet. Gardez un jour de marge dans votre programme pour déplacer facilement une sortie en mer.',
  },
  {
    q: 'Venez-vous nous chercher à l’hôtel pendant les fêtes ?',
    a: 'Oui. La prise en charge se fait porte à porte depuis les hôtels, villas et Airbnb partout sur l’île, comme tous les autres jours. Les routes autour de Port-Louis, Grand Baie et des plages populaires sont les plus chargées les 24, 25 et 31 décembre : nous vous confirmons l’heure de prise en charge à la réservation.',
  },
];

const DATES_EN: [string, string][] = [
  [
    'Christmas Eve, Thursday 24 December:',
    'hotels hold gala dinners in the evening, which leaves the day free for a boat trip or a sightseeing tour.',
  ],
  [
    'Christmas Day, Friday 25 December:',
    'a public holiday. Some trips run and some do not, so message us before you book.',
  ],
  [
    'Saturday 26 December:',
    'a normal working day in Mauritius, and a quieter day on the water than the busy beaches of the 25th.',
  ],
  [
    'New Year’s Eve, Thursday 31 December:',
    'fireworks go up over every bay at midnight. Message us before you book a trip that day.',
  ],
  [
    'New Year, Friday 1 and Saturday 2 January 2027:',
    'both are public holidays. Message us to confirm a trip on either day.',
  ],
];

const DATES_FR: [string, string][] = [
  [
    'Réveillon de Noël, jeudi 24 décembre :',
    'les hôtels organisent leurs dîners de gala le soir, ce qui laisse la journée libre pour une sortie en mer ou une visite de l’île.',
  ],
  [
    'Noël, vendredi 25 décembre :',
    'jour férié. Certaines sorties ont lieu et d’autres non : écrivez-nous avant de réserver.',
  ],
  [
    'Samedi 26 décembre :',
    'un jour ouvré normal à Maurice, et une journée plus calme sur l’eau que les plages bondées du 25.',
  ],
  [
    'Réveillon du Nouvel An, jeudi 31 décembre :',
    'des feux d’artifice au-dessus de chaque baie à minuit. Écrivez-nous avant de réserver une sortie ce jour-là.',
  ],
  [
    'Nouvel An, vendredi 1er et samedi 2 janvier 2027 :',
    'deux jours fériés. Écrivez-nous pour confirmer une sortie l’un ou l’autre jour.',
  ],
];

export default async function ChristmasNewYearToursPage() {
  const t = await getT();
  const locale = await getLocale();
  const fr = locale === 'fr';
  const FAQS = fr ? FAQS_FR : FAQS_EN;
  const DATES = fr ? DATES_FR : DATES_EN;

  // One catalogue read for both grids; a slug the catalogue no longer has simply drops out.
  const picked = await activitiesBySlug(
    [...FESTIVE_SLUGS, ...FESTIVE_TREAT_SLUGS],
    FESTIVE_SLUGS.length + FESTIVE_TREAT_SLUGS.length,
  );
  const treats = picked.filter((a) => FESTIVE_TREAT_SLUGS.includes(a.slug));
  let favourites = picked.filter((a) => !FESTIVE_TREAT_SLUGS.includes(a.slug));
  // If every hand-picked tour was renamed or unpublished, still show bookable tours, not an empty page.
  if (picked.length === 0) favourites = await featuredActivities({ limit: 6 });
  const listed = [...favourites, ...treats];

  const homeLabel = t('Home');
  const activitiesLabel = t('Activities');
  const pageLabel = t('Christmas & New Year');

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
        title={t('Christmas & New Year tours in Mauritius')}
        intro={t(
          'Spend the festive season on a warm lagoon: catamaran days, dolphin mornings, sunset sails and private boats, booked direct with a local operator.',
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

        <ContentSection id="intro" title={t('A summer Christmas on the lagoon')}>
          {fr ? (
            <>
              <p>
                À l’île Maurice, Noël tombe en plein été : 29 à 31 °C sur la côte, une mer à 27 ou
                28 °C et des lagons aussi chauds qu’ils peuvent l’être. La quinzaine des fêtes, du
                19 décembre environ au premier week-end de janvier, est la période la plus animée de
                l’année, avec les vacanciers venus d’Europe et les familles mauriciennes en
                vacances.
              </p>
              <p>
                Cette page rassemble les sorties qui conviennent le mieux à ces jours-là, avec leurs
                dates et leurs prix en direct. Pour ce qui se passe chaque jour de fête, où voir les
                feux d’artifice et ce qui ferme, lisez notre guide{' '}
                <InlineLink href="/blog/christmas-and-new-year-in-mauritius">
                  Noël et Nouvel An à l’île Maurice
                </InlineLink>
                .
              </p>
            </>
          ) : (
            <>
              <p>
                Christmas in Mauritius falls in high summer: coastal highs of 29 to 31 °C, a sea of
                27 to 28 °C and lagoons as warm as they get all year. The festive fortnight, from
                about 19 December to the first weekend of January, is the busiest stretch of the
                year, with holidaymakers escaping the European winter and Mauritian families on
                their end-of-year break.
              </p>
              <p>
                This page gathers the trips that suit those days best, with live dates and prices.
                For what happens on each festive day, where to see the fireworks and what closes,
                read our guide to{' '}
                <InlineLink href="/blog/christmas-and-new-year-in-mauritius">
                  Christmas and New Year in Mauritius
                </InlineLink>
                .
              </p>
            </>
          )}
        </ContentSection>

        <ContentSection id="dates" title={t('The festive dates at a glance')}>
          <ul className="flex list-disc flex-col gap-2 pl-5">
            {DATES.map(([day, note]) => (
              <li key={day}>
                <strong className="font-bold text-ink">{day}</strong> {note}
              </li>
            ))}
          </ul>
        </ContentSection>

        <FeaturedTours
          title={t('Festive-season favourites')}
          intro={t('Live dates and prices — tap a trip to pick your day and book online.')}
          activities={favourites}
        />
        <RecordInterest topic={`hub:${PATH}`} slugs={listed.map((a) => a.slug)} />

        <ContentSection id="ideas" title={t('A trip for every kind of festive holiday')}>
          {fr ? (
            <>
              <p>
                <strong className="font-bold text-ink">En famille :</strong> la{' '}
                <InlineLink href="/activities/catamaran-cruise-ile-aux-cerfs">
                  croisière en catamaran à l’Île aux Cerfs
                </InlineLink>{' '}
                combine la cascade, le snorkeling et un barbecue à bord, et{' '}
                <InlineLink href="/activities/casela-world-of-adventures">Casela</InlineLink>, sur
                la côte ouest, occupe les enfants toute la journée avec ses safaris et ses animaux.
              </p>
              <p>
                <strong className="font-bold text-ink">En couple :</strong> la{' '}
                <InlineLink href="/activities/catamaran-sunset-cruise">
                  croisière au coucher du soleil
                </InlineLink>{' '}
                depuis Grand Baie fait une belle soirée avant les dîners de fête, et un vol en{' '}
                <InlineLink href="/activities/seaplane">hydravion</InlineLink> au-dessus de la
                cascade sous-marine du Morne est un cadeau de Noël que l’on n’oublie pas.
              </p>
              <p>
                <strong className="font-bold text-ink">En groupe :</strong> avec un{' '}
                <InlineLink href="/activities/private-full-day-catamaran-ile-aux-cerfs">
                  catamaran privé
                </InlineLink>{' '}
                ou un bateau rapide privé, toute la famille garde le bateau pour elle et choisit son
                rythme — c’est aussi pour cela que les bateaux privés sont les premiers complets
                pendant les fêtes.
              </p>
              <p>
                <strong className="font-bold text-ink">Un jour d’averses :</strong> le{' '}
                <InlineLink href="/activities/port-louis-city-tour">tour de Port-Louis</InlineLink>{' '}
                passe par le Caudan Waterfront illuminé et le quartier chinois, idéal pour les
                derniers cadeaux.
              </p>
            </>
          ) : (
            <>
              <p>
                <strong className="font-bold text-ink">With the family:</strong> the{' '}
                <InlineLink href="/activities/catamaran-cruise-ile-aux-cerfs">
                  Île aux Cerfs catamaran
                </InlineLink>{' '}
                combines the waterfall, snorkelling and a barbecue lunch on board, and{' '}
                <InlineLink href="/activities/casela-world-of-adventures">Casela</InlineLink> on the
                west coast keeps children busy all day with safaris and animals.
              </p>
              <p>
                <strong className="font-bold text-ink">As a couple:</strong> the{' '}
                <InlineLink href="/activities/catamaran-sunset-cruise">sunset catamaran</InlineLink>{' '}
                from Grand Baie makes a lovely evening before the festive dinners, and the{' '}
                <InlineLink href="/activities/seaplane">seaplane</InlineLink> over the underwater
                waterfall off Le Morne is a Christmas present nobody forgets.
              </p>
              <p>
                <strong className="font-bold text-ink">As a group:</strong> on a{' '}
                <InlineLink href="/activities/private-full-day-catamaran-ile-aux-cerfs">
                  private catamaran
                </InlineLink>{' '}
                or private speedboat the whole family keeps the boat to itself and sets its own pace
                — which is also why private boats are the first to sell out over the holidays.
              </p>
              <p>
                <strong className="font-bold text-ink">On a showery day:</strong> the{' '}
                <InlineLink href="/activities/port-louis-city-tour">
                  Port Louis city tour
                </InlineLink>{' '}
                takes in the lit-up Caudan Waterfront and Chinatown, just right for last-minute
                presents.
              </p>
            </>
          )}
        </ContentSection>

        <FeaturedTours
          title={t('Private trips & festive treats')}
          intro={t(
            'Your own boat for the family, or a flight to remember — the whole day is yours.',
          )}
          activities={treats}
        />

        <ContentSection id="book-early" title={t('Book early for 20 December – 3 January')}>
          {fr ? (
            <>
              <p>
                Pour les sorties entre le 20 décembre et le 3 janvier, réservez deux à trois
                semaines à l’avance, surtout les sorties en bateau le week-end. Les bateaux privés
                partent en premier. La plupart de nos sorties s’annulent gratuitement jusqu’à la
                veille : le délai exact figure sur chaque page d’excursion et sur notre{' '}
                <InlineLink href="/refunds">page d’annulation</InlineLink>.
              </p>
              <p>
                Placez vos journées en mer de part et d’autre des jours fériés : un catamaran le 23
                ou le 26 décembre est plus calme que la plage le 25, et vous gardez Noël et le
                Nouvel An pour votre famille ou les fêtes de votre hôtel. Gardez aussi un jour de
                marge : si nous annulons à cause de la météo ou de la mer, vous choisissez entre une
                nouvelle date sans frais et un remboursement complet.
              </p>
              <p>
                Vous arrivez pour les fêtes ? La semaine avant Noël, de nombreux vols atterrissent
                en même temps et la file des taxis peut être longue : réservez un{' '}
                <InlineLink href="/airport-transfers">transfert aéroport</InlineLink> à prix fixe,
                avec un chauffeur qui vous attend à l’arrivée.
              </p>
            </>
          ) : (
            <>
              <p>
                For trips between 20 December and 3 January, book two to three weeks ahead,
                especially boat trips at weekends. Private boats go first. Most of our trips can be
                cancelled free of charge until the day before — the exact cut-off is on each tour
                page and on our <InlineLink href="/refunds">cancellations page</InlineLink>.
              </p>
              <p>
                Put your boat days either side of the holidays: a catamaran on 23 or 26 December is
                quieter than the beach on the 25th, and you keep Christmas and New Year for your
                family or your hotel’s celebrations. Keep one day free too: if we cancel because of
                the weather or the sea, you choose between a free new date and a full refund.
              </p>
              <p>
                Arriving for the holidays? In the week before Christmas many flights land at once
                and the taxi queue can be long, so book a fixed-price{' '}
                <InlineLink href="/airport-transfers">airport transfer</InlineLink> with a driver
                who meets you in arrivals.
              </p>
            </>
          )}
        </ContentSection>

        <ContentSection id="plan" title={t('Plan the rest of your festive trip')}>
          <RelatedLinks
            links={[
              {
                label: t('Christmas and New Year guide'),
                href: '/blog/christmas-and-new-year-in-mauritius',
              },
              { label: t('Mauritius in December'), href: '/blog/mauritius-in-december' },
              { label: t('Mauritius in January'), href: '/blog/mauritius-in-january' },
              { label: t('January tours'), href: '/january-tours-mauritius' },
              { label: t('Last-minute tours'), href: '/last-minute-tours-mauritius' },
              { label: t('Catamaran cruises'), href: '/mauritius-catamaran-cruise' },
              { label: t('Dolphin swims'), href: '/dolphin-swim-mauritius' },
              { label: t('Airport transfers'), href: '/airport-transfers' },
            ]}
          />
        </ContentSection>

        <ContentSection id="faq" title={t('Christmas & New Year tours FAQ')}>
          <FaqAccordion items={FAQS} />
        </ContentSection>

        <ContentSection id="book" title={t('Book your festive days direct')}>
          {fr ? (
            <p>
              Réservez en ligne en quelques minutes — en direct avec {SITE.operator}, prix fixe,
              sans marge de revendeur, avec prise en charge à votre hôtel partout sur l’île. Une
              question sur un jour férié ? Écrivez-nous sur WhatsApp.
            </p>
          ) : (
            <p>
              Book online in minutes — direct with {SITE.operator}, at a fixed price with no
              reseller markup, and pickup from your hotel anywhere on the island. A question about a
              public holiday? Message us on WhatsApp.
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
              ? 'Bonjour Belle Mare Tours ! Nous serons à Maurice pour les fêtes. Voici nos dates, le nombre de personnes et notre hôtel :'
              : "Hi Belle Mare Tours! We're in Mauritius over Christmas / New Year. Here are our dates, party size and hotel:"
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
