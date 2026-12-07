/**
 * "Month guide" highlights shown above a month post (/blog/mauritius-in-december, …): season badges,
 * weather figures, why-visit cards, things to know, a local tip and a month-by-month nav. Content,
 * not UI chrome, so each locale is written out here rather than routed through t().
 *
 * The figures must match the post's own "at a glance" section — two different sea temperatures on
 * one page would undercut both. SEASONAL: check the dates and figures again before December 2027.
 */
import type { Locale } from '@/lib/i18n/config';

export type MonthGuideCopy = {
  badges: string[];
  statsHeading: string;
  stats: { label: string; value: string; note: string }[];
  whyHeading: string;
  why: { title: string; text: string }[];
  knowHeading: string;
  know: string[];
  tipLabel: string;
  tip: string;
  ctas: { label: string; href: string }[];
};

export const MONTH_GUIDES: Record<string, Record<Locale, MonthGuideCopy>> = {
  'mauritius-in-december': {
    en: {
      badges: [
        'Summer',
        'Busiest: 19 Dec – 3 Jan',
        'Prices: highest over Christmas',
        'Cyclones: uncommon in December',
      ],
      statsHeading: 'Mauritius in December: the weather in numbers',
      stats: [
        { label: 'Air temperature', value: '29–31 °C', note: 'Coastal highs; nights around 23 °C' },
        { label: 'Sea temperature', value: '27–28 °C', note: 'The warmest sea of the year' },
        {
          label: 'Rain',
          value: 'Showers',
          note: 'Short and heavy; wettest on the plateau, driest in the west and north',
        },
        { label: 'Daylight', value: '13 h 20', note: 'Sunrise about 05:30, sunset about 18:50' },
      ],
      whyHeading: 'Why visit Mauritius in December',
      why: [
        {
          title: 'The warmest sea of the year',
          text: 'At 27 to 28 °C you can snorkel for an hour without a wetsuit, and calm mornings are made for boat trips.',
        },
        {
          title: 'Christmas and New Year in the sun',
          text: 'Beach picnics on Christmas Day, gala dinners at the hotels and fireworks all round the island at midnight on New Year’s Eve.',
        },
        {
          title: 'The longest days',
          text: 'More than 13 hours of daylight: a boat trip in the morning and a sunset on the beach on the same day.',
        },
        {
          title: 'A calmer first fortnight',
          text: 'Until about 19 December the beaches are quieter, prices are lower and a few days’ notice is enough for most trips.',
        },
      ],
      knowHeading: 'Good to know before you book',
      know: [
        'From about 19 December to 3 January is the busiest fortnight of the year. Book boat trips two to three weeks ahead.',
        'Christmas Day (Friday 25 December) and New Year (1 and 2 January 2027) are public holidays. Many shops and restaurants close or open short hours.',
        'Hotels usually charge a compulsory gala-dinner supplement on 24 and 31 December.',
        'Cyclone season starts in November. Keep one flexible day: if we cancel for the weather, you choose a free new date or a full refund.',
      ],
      tipLabel: 'Local tip from our Belle Mare team',
      tip: 'Book your boat trips for the first half of your stay and go in the morning. December showers mostly pass in the afternoon, and if the weather moves a trip you still have days left to rebook it.',
      ctas: [
        { label: 'See December’s best tours', href: '#book' },
        { label: 'Christmas & New Year tours', href: '/christmas-new-year-tours-mauritius' },
      ],
    },
    fr: {
      badges: [
        'Été',
        'Pic d’affluence : 19 déc. – 3 janv.',
        'Prix : les plus hauts à Noël',
        'Cyclones : rares en décembre',
      ],
      statsHeading: 'L’île Maurice en décembre : la météo en chiffres',
      stats: [
        {
          label: 'Température de l’air',
          value: '29–31 °C',
          note: 'Maximales sur la côte ; nuits autour de 23 °C',
        },
        {
          label: 'Température de la mer',
          value: '27–28 °C',
          note: 'La mer la plus chaude de l’année',
        },
        {
          label: 'Pluie',
          value: 'Averses',
          note: 'Courtes et fortes ; plus arrosé sur le plateau, plus sec à l’ouest et au nord',
        },
        {
          label: 'Ensoleillement',
          value: '13 h 20',
          note: 'Lever vers 5 h 30, coucher vers 18 h 50',
        },
      ],
      whyHeading: 'Pourquoi partir à l’île Maurice en décembre',
      why: [
        {
          title: 'La mer la plus chaude de l’année',
          text: 'À 27–28 °C, on fait une heure de snorkeling sans combinaison, et les matinées calmes sont idéales pour les sorties en mer.',
        },
        {
          title: 'Noël et le Nouvel An au soleil',
          text: 'Pique-niques sur la plage le jour de Noël, dîners de gala dans les hôtels et feux d’artifice sur toute l’île à minuit le 31.',
        },
        {
          title: 'Les journées les plus longues',
          text: 'Plus de 13 heures de jour : une sortie en mer le matin et un coucher de soleil sur la plage le même jour.',
        },
        {
          title: 'Une première quinzaine plus calme',
          text: 'Jusqu’au 19 décembre environ, les plages sont plus tranquilles, les prix plus bas, et réserver quelques jours avant suffit pour la plupart des excursions.',
        },
      ],
      knowHeading: 'À savoir avant de réserver',
      know: [
        'Du 19 décembre environ au 3 janvier, c’est la quinzaine la plus chargée de l’année. Réservez les sorties en mer deux à trois semaines à l’avance.',
        'Noël (vendredi 25 décembre) et le Nouvel An (1er et 2 janvier 2027) sont fériés. Beaucoup de commerces et de restaurants ferment ou réduisent leurs horaires.',
        'Les hôtels facturent en général un supplément obligatoire pour les dîners de gala des 24 et 31 décembre.',
        'La saison cyclonique commence en novembre. Gardez une journée de souplesse : si nous annulons à cause de la météo, vous choisissez une nouvelle date gratuite ou un remboursement complet.',
      ],
      tipLabel: 'Le conseil de notre équipe à Belle Mare',
      tip: 'Réservez vos sorties en mer pour la première moitié du séjour, et partez le matin. En décembre, les averses passent surtout l’après-midi, et si la météo décale une sortie, il vous reste des jours pour la reprogrammer.',
      ctas: [
        { label: 'Les meilleures excursions de décembre', href: '#book' },
        {
          label: 'Excursions de Noël et du Nouvel An',
          href: '/christmas-new-year-tours-mauritius',
        },
      ],
    },
  },
};

/** The month-by-month guides, in calendar order, linked from the foot of every month guide. */
export const MONTH_NAV: { slug: string; label: Record<Locale, string> }[] = [
  { slug: 'mauritius-in-november', label: { en: 'November', fr: 'Novembre' } },
  { slug: 'mauritius-in-december', label: { en: 'December', fr: 'Décembre' } },
  { slug: 'mauritius-in-january', label: { en: 'January', fr: 'Janvier' } },
  { slug: 'mauritius-in-february', label: { en: 'February', fr: 'Février' } },
  {
    slug: 'best-time-to-visit-mauritius',
    label: { en: 'Best time to visit', fr: 'Meilleure période' },
  },
];
