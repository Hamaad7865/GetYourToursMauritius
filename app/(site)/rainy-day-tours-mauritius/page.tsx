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
 * The BOOKING page for a wet day ("rainy day tours mauritius", "what to do in mauritius when it
 * rains", "excursion île Maurice pluie"). January to March is the wettest stretch of the year, and
 * the guests searching this are already on the island and ready to book for tomorrow. The ideas
 * article lives at /blog/things-to-do-in-mauritius-when-it-rains (#6–11 for those searches, Dec 2026);
 * this page links there and lists the tours to book, the same guide/booking split as the Christmas page.
 * Evergreen: no dates to update.
 */
const PATH = '/rainy-day-tours-mauritius';
const TITLE = 'Rainy Day Tours in Mauritius: What to Book | Belle Mare Tours';
const DESCRIPTION =
  'Rain in Mauritius? Book a private tour by car to Port Louis, the tea route or the waterfalls, or go under the sea. Hotel pickup island-wide, booked direct.';

const DEFAULT_METADATA: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    'rainy day tours Mauritius',
    'what to do in Mauritius when it rains',
    'Mauritius rainy day activities',
    'indoor activities Mauritius',
    'things to do in Mauritius in the rain',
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

/** Private tours by car: a roof over your head between the stops. Best fit first. */
const LAND_SLUGS = [
  'port-louis-city-tour',
  'tea-tasting-tour',
  'private-south-east-tour',
  'south-tour-mauritius',
];

/** Under the sea: rain on the surface hardly matters, wind and swell do. */
const UNDERSEA_SLUGS = [
  'blue-safari-submarine-subscooter',
  'underwater-sea-walk-excursion',
  'swimming-with-dolphins',
];

const FAQS_EN = [
  {
    q: 'What can you do in Mauritius when it rains?',
    a: 'Take a private tour by car: the Port Louis city tour with the covered market, the Caudan Waterfront and the Odysseo Oceanarium, the tea route to the Bois Chéri factory and Saint Aubin, or the south-east with Mahébourg and its museums. If the sea is calm, the submarine and the undersea walk carry on under a grey sky, because a few metres down the rain makes little difference.',
  },
  {
    q: 'Are boat trips cancelled when it rains in Mauritius?',
    a: 'Not because of rain alone. Showers are usually short and mornings are often bright, so most boat trips go ahead. What stops a trip is strong wind, swell or a cyclone warning, and the crew decides on the morning. If we cancel because of the weather or the sea, you choose between a free new date and a full refund.',
  },
  {
    q: 'Does it rain all day in Mauritius?',
    a: 'Rarely. In the wet season, from January to March, rain mostly comes as heavy showers or an afternoon thunderstorm that builds over the hills and then clears. A whole day of rain usually means a tropical storm is passing nearby, and those are forecast days ahead.',
  },
  {
    q: 'Which part of Mauritius gets the least rain?',
    a: 'The west coast, from Flic en Flac to Le Morne, is the driest, and the north is drier than the east. The central plateau around Curepipe is by far the wettest. On a showery day in the east, the west is often in sunshine, which is one reason our drivers know where to take you.',
  },
  {
    q: 'Can I book a rainy-day tour for tomorrow?',
    a: 'Usually, yes. Our private tours by car can often be booked a day ahead, and our last-minute page shows which trips still have a seat tomorrow. Message us on WhatsApp with your hotel and we will suggest a route for the forecast.',
  },
  {
    q: 'Can I change my boat trip to a land tour if the forecast is bad?',
    a: 'Most trips can be cancelled free of charge until the day before, so you can cancel a boat day and book a tour by car instead. The exact cut-off is on each tour page. If you are unsure, message us before the cut-off and we will help you choose.',
  },
];

// French copy of FAQS_EN, same order/length — feeds both the visible accordion and faqPageJsonLd().
const FAQS_FR = [
  {
    q: 'Que faire à l’île Maurice quand il pleut ?',
    a: 'Partez en visite privée en voiture : le tour de Port-Louis avec le marché couvert, le Caudan Waterfront et l’Odysseo Oceanarium, la route du thé vers l’usine de Bois Chéri et Saint Aubin, ou le sud-est avec Mahébourg et ses musées. Si la mer est calme, le sous-marin et la marche sous-marine continuent sous un ciel gris : à quelques mètres de fond, la pluie ne change presque rien.',
  },
  {
    q: 'Les sorties en bateau sont-elles annulées quand il pleut ?',
    a: 'Pas à cause de la pluie seule. Les averses sont en général courtes et les matinées souvent ensoleillées, donc la plupart des sorties ont lieu. Ce qui arrête une sortie, c’est le vent fort, la houle ou un avis de cyclone, et l’équipage décide le matin même. Si nous annulons à cause de la météo ou de la mer, vous choisissez entre une nouvelle date sans frais et un remboursement complet.',
  },
  {
    q: 'Pleut-il toute la journée à l’île Maurice ?',
    a: 'Rarement. Pendant la saison humide, de janvier à mars, la pluie tombe surtout en fortes averses ou en orage l’après-midi, qui se forme sur les hauteurs puis se dissipe. Une journée entière de pluie signifie en général qu’une tempête tropicale passe au large, et elle est annoncée plusieurs jours à l’avance.',
  },
  {
    q: 'Quelle partie de l’île Maurice est la moins pluvieuse ?',
    a: 'La côte ouest, de Flic en Flac au Morne, est la plus sèche, et le nord est plus sec que l’est. Le plateau central autour de Curepipe est de loin le plus pluvieux. Un jour d’averses à l’est, l’ouest est souvent au soleil : c’est aussi pour cela que nos chauffeurs savent où vous emmener.',
  },
  {
    q: 'Peut-on réserver une excursion de jour de pluie pour demain ?',
    a: 'En général, oui. Nos visites privées en voiture se réservent souvent la veille, et notre page de dernière minute montre les sorties qui ont encore une place demain. Écrivez-nous sur WhatsApp avec votre hôtel et nous vous proposerons un itinéraire adapté aux prévisions.',
  },
  {
    q: 'Puis-je remplacer ma sortie en bateau par une visite en voiture si la météo est mauvaise ?',
    a: 'La plupart des sorties s’annulent gratuitement jusqu’à la veille : vous pouvez donc annuler une journée en mer et réserver une visite en voiture à la place. Le délai exact figure sur chaque page d’excursion. En cas de doute, écrivez-nous avant ce délai et nous vous aiderons à choisir.',
  },
];

export default async function RainyDayToursPage() {
  const t = await getT();
  const locale = await getLocale();
  const fr = locale === 'fr';
  const FAQS = fr ? FAQS_FR : FAQS_EN;

  // One catalogue read for both grids; a slug the catalogue no longer has simply drops out.
  const picked = await activitiesBySlug(
    [...LAND_SLUGS, ...UNDERSEA_SLUGS],
    LAND_SLUGS.length + UNDERSEA_SLUGS.length,
  );
  const undersea = picked.filter((a) => UNDERSEA_SLUGS.includes(a.slug));
  let land = picked.filter((a) => !UNDERSEA_SLUGS.includes(a.slug));
  // If every hand-picked tour was renamed or unpublished, still show bookable tours, not an empty page.
  if (picked.length === 0) land = await featuredActivities({ limit: 6 });
  const listed = [...land, ...undersea];

  const homeLabel = t('Home');
  const activitiesLabel = t('Activities');
  const pageLabel = t('Rainy-day tours');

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
        title={t('Rainy day tours in Mauritius')}
        intro={t(
          'Showers in the forecast? Spend the day in Port Louis, on the tea route or under the sea, with a driver who picks you up at your hotel.',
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

        <ContentSection id="intro" title={t('A grey day is still a good day')}>
          {fr ? (
            <>
              <p>
                De janvier à mars, c’est la saison humide à l’île Maurice : de fortes averses,
                souvent l’après-midi et surtout sur le plateau central. Elles passent vite, et une
                journée de pluie sur la côte est peut être ensoleillée à l’ouest. Le plus simple est
                de prévoir une visite en voiture avec chauffeur : vous restez au sec entre les
                arrêts, et le chauffeur adapte l’itinéraire au ciel.
              </p>
              <p>
                Cette page rassemble les excursions qui marchent par temps de pluie, avec leurs
                dates et leurs prix en direct. Pour plus d’idées à faire par vous-même, musées,
                marchés et cafés, lisez notre guide{' '}
                <InlineLink href="/blog/things-to-do-in-mauritius-when-it-rains">
                  que faire à l’île Maurice quand il pleut
                </InlineLink>
                .
              </p>
            </>
          ) : (
            <>
              <p>
                January to March is the wet season in Mauritius: heavy showers, often in the
                afternoon and mostly over the central plateau. They pass quickly, and a rainy day on
                the east coast can be sunny in the west. The easy answer is a tour by car with a
                driver: you stay dry between the stops, and the driver shapes the route to the sky.
              </p>
              <p>
                This page gathers the tours that work in the rain, with live dates and prices. For
                more ideas to do on your own, from museums to markets and cafés, read our guide to{' '}
                <InlineLink href="/blog/things-to-do-in-mauritius-when-it-rains">
                  things to do in Mauritius when it rains
                </InlineLink>
                .
              </p>
            </>
          )}
        </ContentSection>

        <FeaturedTours
          title={t('Tours by car for a rainy day')}
          intro={t('Live dates and prices — tap a trip to pick your day and book online.')}
          activities={land}
        />
        <RecordInterest topic={`hub:${PATH}`} slugs={listed.map((a) => a.slug)} />

        <ContentSection id="ideas" title={t('Where to go when it rains')}>
          {fr ? (
            <>
              <p>
                <strong className="font-bold text-ink">Port-Louis :</strong> le{' '}
                <InlineLink href="/activities/port-louis-city-tour">tour de Port-Louis</InlineLink>{' '}
                passe par le marché couvert, le quartier chinois, le Caudan Waterfront et l’Odysseo
                Oceanarium, qui se visite à l’intérieur.
              </p>
              <p>
                <strong className="font-bold text-ink">La route du thé :</strong> la{' '}
                <InlineLink href="/activities/tea-tasting-tour">dégustation de thé</InlineLink>{' '}
                visite l’usine de Bois Chéri, où l’on suit la fabrication du thé avant une
                dégustation, puis la maison coloniale et la distillerie de rhum de Saint Aubin.
              </p>
              <p>
                <strong className="font-bold text-ink">Le sud-est et son histoire :</strong> la{' '}
                <InlineLink href="/activities/private-south-east-tour">
                  visite privée du sud-est
                </InlineLink>{' '}
                raconte l’histoire de l’île autour de Mahébourg, l’ancienne capitale, avec des
                arrêts qui s’adaptent à la météo.
              </p>
              <p>
                <strong className="font-bold text-ink">Les cascades à leur plus fort :</strong> la
                pluie d’été remplit les chutes de Chamarel et des Gorges de la Rivière Noire. Le{' '}
                <InlineLink href="/activities/south-tour-mauritius">tour du sud</InlineLink> les
                montre depuis les points de vue ; le plateau est la zone la plus pluvieuse, alors
                choisissez un jour d’averses légères.
              </p>
            </>
          ) : (
            <>
              <p>
                <strong className="font-bold text-ink">Port Louis:</strong> the{' '}
                <InlineLink href="/activities/port-louis-city-tour">
                  Port Louis city tour
                </InlineLink>{' '}
                takes in the covered market, Chinatown, the Caudan Waterfront and the Odysseo
                Oceanarium, which you visit indoors.
              </p>
              <p>
                <strong className="font-bold text-ink">The tea route:</strong> the{' '}
                <InlineLink href="/activities/tea-tasting-tour">tea tasting tour</InlineLink> visits
                the Bois Chéri factory, where you follow how the tea is made before a tasting, then
                the colonial house and rum distillery at Saint Aubin.
              </p>
              <p>
                <strong className="font-bold text-ink">The south-east and its history:</strong> the{' '}
                <InlineLink href="/activities/private-south-east-tour">
                  private south-east tour
                </InlineLink>{' '}
                tells the island’s story around Mahébourg, the old capital, with stops that bend to
                the weather.
              </p>
              <p>
                <strong className="font-bold text-ink">Waterfalls at their fullest:</strong> summer
                rain fills the falls at Chamarel and in the Black River Gorges. The{' '}
                <InlineLink href="/activities/south-tour-mauritius">south tour</InlineLink> shows
                them from the viewpoints; the plateau is the wettest part of the island, so pick a
                day of light showers.
              </p>
            </>
          )}
        </ContentSection>

        <FeaturedTours
          title={t('Under the sea, rain or shine')}
          intro={t(
            'A few metres down the rain hardly matters: what counts is the wind and the swell, and the crew decides on the morning.',
          )}
          activities={undersea}
        />

        <ContentSection id="weather" title={t('If the weather cancels your trip')}>
          {fr ? (
            <p>
              La pluie seule annule rarement une sortie. Si nous annulons à cause de la météo ou de
              la mer, vous choisissez entre une nouvelle date sans frais et un remboursement
              complet. La plupart des sorties s’annulent aussi gratuitement jusqu’à la veille : le
              délai exact figure sur chaque page d’excursion et sur notre{' '}
              <InlineLink href="/refunds">page d’annulation</InlineLink>. Pendant un avis de
              cyclone, les bateaux restent au port ; notre{' '}
              <InlineLink href="/blog/mauritius-cyclone-season">
                guide de la saison cyclonique
              </InlineLink>{' '}
              explique chaque classe d’avis.
            </p>
          ) : (
            <p>
              Rain alone rarely cancels a trip. If we cancel because of the weather or the sea, you
              choose between a free new date and a full refund. Most trips can also be cancelled
              free of charge until the day before: the exact cut-off is on each tour page and on our{' '}
              <InlineLink href="/refunds">cancellations page</InlineLink>. While a cyclone warning
              is in force, boats stay in harbour; our{' '}
              <InlineLink href="/blog/mauritius-cyclone-season">cyclone season guide</InlineLink>{' '}
              explains each warning class.
            </p>
          )}
        </ContentSection>

        <ContentSection id="more" title={t('More for a wet-season trip')}>
          <RelatedLinks
            links={[
              {
                label: t('Things to do when it rains'),
                href: '/blog/things-to-do-in-mauritius-when-it-rains',
              },
              { label: t('January tours'), href: '/january-tours-mauritius' },
              { label: t('Mauritius in January'), href: '/blog/mauritius-in-january' },
              { label: t('Cyclone season guide'), href: '/blog/mauritius-cyclone-season' },
              { label: t('Last-minute tours'), href: '/last-minute-tours-mauritius' },
              { label: t('Mauritius tours'), href: '/mauritius-tours' },
            ]}
          />
        </ContentSection>

        <ContentSection id="faq" title={t('Rainy-day tours FAQ')}>
          <FaqAccordion items={FAQS} />
        </ContentSection>

        <ContentSection id="book" title={t('Book a rainy-day tour direct')}>
          {fr ? (
            <p>
              Réservez en ligne en quelques minutes — en direct avec {SITE.operator}, prix fixe,
              sans marge de revendeur, avec prise en charge à votre hôtel partout sur l’île. Pas sûr
              de la météo ? Écrivez-nous sur WhatsApp.
            </p>
          ) : (
            <p>
              Book online in minutes — direct with {SITE.operator}, at a fixed price with no
              reseller markup, and pickup from your hotel anywhere on the island. Not sure about the
              forecast? Message us on WhatsApp.
            </p>
          )}
          <BookDirectCta
            primary={{ href: '/activities', label: t('Browse tours & activities') }}
            secondary={{ href: '/last-minute-tours-mauritius', label: t('Last-minute tours') }}
          />
        </ContentSection>

        <EnquireRow
          message={
            fr
              ? 'Bonjour Belle Mare Tours ! Il pleut ici, que nous conseillez-vous ? Voici notre hôtel, la date et le nombre de personnes :'
              : "Hi Belle Mare Tours! It's raining here, what do you suggest? Here's our hotel, the date and party size:"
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
