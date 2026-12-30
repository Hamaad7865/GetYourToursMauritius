import type { PlannerPlace } from '@/lib/validation/planner';
import { SITE } from '@/lib/seo/site';
import { snippetWithTail } from '@/lib/seo/snippet';
import { ATTRACTION_IMAGES } from './_attraction-images.gen';
import { proxiedImageSrc } from './wikimedia';
import { ATTRACTIONS_FR, REGION_INTRO_FR } from './_additional-attractions.fr.gen';
import { localiseContent } from './localise';
import { translate } from '@/lib/i18n/translate';
import type { Locale } from '@/lib/i18n/config';
import { ATTRACTION_MERGED_INTO } from './attraction-merges';

/** Real Wikimedia photo for an attraction, or null (then the card/detail uses the gradient hero). */
export function attractionImage(slug: string): { url: string; source: string } | null {
  return ATTRACTION_IMAGES[slug] ?? null;
}

/** The src to actually render for an attraction photo — Wikimedia through our cached proxy, anything
 *  else unchanged. The rule itself lives in ./wikimedia so the browser can use it without this module. */
export const attractionImageSrc = proxiedImageSrc;

/**
 * Presentation + SEO content layer for attraction pages. The base data (name, region,
 * coords, blurb) comes from `planner_places`; this module adds region/category framing,
 * programmatic copy, an FAQ builder and optional hand-written editorial for marquee spots.
 * Real-world data (place names/blurbs) is not translated — only UI chrome elsewhere is.
 */

export const REGION_ORDER = ['North', 'East', 'South', 'West', 'Central'] as const;

export const REGION_INTRO: Record<string, string> = {
  North:
    "The north is Mauritius' liveliest coast — Grand Baie's emerald lagoon, the longest white-sand beaches on the island, and the red-roofed chapel at Cap Malheureux looking out to the northern islets.",
  East: "The east coast is calm and unspoilt: Belle Mare's six-kilometre beach, the lagoons of Île aux Cerfs and authentic fishing villages. This is Belle Mare Tours' home turf, so pickups here are quick and cheap.",
  South:
    "The wild south holds the island's most dramatic scenery — the Seven Coloured Earths at Chamarel, the tallest waterfall, the UNESCO-listed Le Morne mountain and clifftop viewpoints over the Indian Ocean.",
  West: "The sunny west is built for adventure: Flic-en-Flac's reef, Casela's safari park, the Black River Gorges and boat trips to Île aux Bénitiers and Crystal Rock.",
  Central:
    "The cooler central plateau is green and scenic — the Trou aux Cerfs volcanic crater, colonial Eureka House, botanical gardens and the island's best mountain hikes.",
};

/** French overlay for `REGION_INTRO`, keyed by the same region name. An allowlist of one: the only
 *  field is the prose paragraph itself, so there is nothing to accidentally widen. */
export type RegionIntroTranslation = Partial<Record<string, string>>;

/** A region's intro paragraph in the visitor's language, falling back to English per region. */
export function localisedRegionIntro(region: string, locale: Locale): string {
  return localiseContent(
    { intro: REGION_INTRO[region] ?? '' },
    REGION_INTRO_FR[region] ? { intro: REGION_INTRO_FR[region] } : undefined,
    locale,
  ).intro;
}

export interface CategoryMeta {
  label: string;
  emoji: string;
  /** Tailwind gradient classes for the fallback hero when a place has no photo. */
  gradient: string;
}

const CATEGORY_META: Record<string, CategoryMeta> = {
  Beach: { label: 'Beach', emoji: '🏖️', gradient: 'from-[#13a0a6] to-[#0B5C63]' },
  Waterfall: { label: 'Waterfall', emoji: '💧', gradient: 'from-[#0E8C92] to-[#0B5C63]' },
  Viewpoint: { label: 'Viewpoint', emoji: '🏔️', gradient: 'from-[#1f7a8c] to-[#0B5C63]' },
  Nature: { label: 'Nature & wildlife', emoji: '🌿', gradient: 'from-[#2a9d5c] to-[#0B5C63]' },
  Culture: { label: 'Culture & heritage', emoji: '🛕', gradient: 'from-[#b9744f] to-[#7a3f2a]' },
  Garden: { label: 'Garden', emoji: '🌺', gradient: 'from-[#2a9d5c] to-[#0E6C52]' },
  Island: { label: 'Island', emoji: '🏝️', gradient: 'from-[#13a0a6] to-[#0B5C63]' },
  Market: { label: 'Market', emoji: '🧺', gradient: 'from-[#c98a3a] to-[#7a3f2a]' },
  Landmark: { label: 'Landmark', emoji: '📍', gradient: 'from-[#1f7a8c] to-[#0B5C63]' },
  Food: { label: 'Food', emoji: '🍽️', gradient: 'from-[#c98a3a] to-[#7a3f2a]' },
};

export function categoryMeta(category: string): CategoryMeta {
  return (
    CATEGORY_META[category] ?? {
      label: category,
      emoji: '📍',
      gradient: 'from-[#13a0a6] to-[#0B5C63]',
    }
  );
}

/** Where an attraction lives. A page merged into its guide (attraction-merges.ts) links the guide. */
export function attractionPath(slug: string): string {
  return ATTRACTION_MERGED_INTO[slug] ?? `/attractions/${slug}`;
}

/**
 * English "where on the island" for a region: "the north" … but "the centre", never "the central" —
 * the raw label read "sits in the central of Mauritius" on the inland attraction pages.
 */
export function regionPlaceEn(region: string): string {
  return region === 'Central' ? 'the centre' : `the ${region.toLowerCase()}`;
}

/** Human-friendly "time to spend here" from a minutes value. */
export function formatVisitDuration(min: number, locale: Locale = 'en'): string {
  if (locale === 'fr') {
    if (min < 60) return `environ ${min} minute${min > 1 ? 's' : ''}`;
    const hoursFr = min / 60;
    if (Number.isInteger(hoursFr)) return `environ ${hoursFr} heure${hoursFr > 1 ? 's' : ''}`;
    return `${Math.floor(hoursFr)}–${Math.ceil(hoursFr)} heures`;
  }
  if (min < 60) return `about ${min} minutes`;
  const hours = min / 60;
  if (Number.isInteger(hours)) return `about ${hours} hour${hours > 1 ? 's' : ''}`;
  return `${Math.floor(hours)}–${Math.ceil(hours)} hours`;
}

/**
 * Titles that give a searcher a reason to click, for the attractions that already rank on page 1 for
 * their own name but got under 1% of clicks behind the generic "Visitor Guide" (Search Console,
 * Oct–Dec 2026: Palmar Beach #3.8 at 0.6%, Anse la Raie #5.8 at 0.3%, Crystal Rock #7.8 at 0.2%…).
 * Each hook repeats only what the page's own blurb says. The place still leads, so when Google cuts
 * at ~60 characters it cuts the brand, never the place.
 */
const ATTRACTION_TITLE_HOOK: Record<string, Record<Locale, string>> = {
  'palmar-beach': {
    en: 'Belle Mare: Calm Lagoon & Tips',
    fr: 'Belle Mare : lagon calme et conseils',
  },
  'anse-la-raie': {
    en: 'Mauritius: Kitesurf & Swim Guide',
    fr: 'île Maurice : kitesurf et baignade',
  },
  'crystal-rock': { en: 'Mauritius: How to See It by Boat', fr: 'île Maurice : y aller en bateau' },
  'roches-noires': {
    en: 'Mauritius: Beach & Lava Caves',
    fr: 'île Maurice : plage et grottes de lave',
  },
  'albion-beach': {
    en: 'Mauritius: Lighthouse & Sunsets',
    fr: 'île Maurice : phare et couchers de soleil',
  },
  'poste-lafayette': {
    en: 'Mauritius: Wild Beach & Kitesurf Spot',
    fr: 'île Maurice : plage sauvage et kitesurf',
  },
  'mont-choisy-beach': {
    en: 'Mauritius: Swimming & Picnic Guide',
    fr: 'île Maurice : baignade et pique-nique',
  },
  // Dec 2026: page 1 for "pereybere beach" (#9) and "maconde view point" (#11) with no clicks.
  'pereybere-beach': {
    en: 'Mauritius: Swim, Snorkel & Eat',
    fr: 'île Maurice : baignade, snorkeling, snacks',
  },
  'maconde-viewpoint': {
    en: 'Mauritius: Clifftop Ocean View',
    fr: 'île Maurice : falaise sur la côte sud',
  },
};

export function attractionMetaTitle(p: PlannerPlace, locale: Locale = 'en'): string {
  const hook = ATTRACTION_TITLE_HOOK[p.id]?.[locale];
  if (hook) return `${p.name}, ${hook}`;
  // Place name first, and short. Searchers type the place itself ("anse la raie", "crystal rock
  // mauritius"), and the root template appends " | Belle Mare Tours" — so when Google cuts at ~60
  // characters it should cut the brand, never the place. The region that used to sit in the middle
  // ("…, North Mauritius — Visitor Guide") pushed every one of these past 60. French pages get a
  // French title: they were serving this English one to French searchers.
  return locale === 'fr'
    ? `${p.name}, île Maurice : guide de visite`
    : `${p.name}, Mauritius: Visitor Guide`;
}

const ATTRACTION_META_TAIL: Record<Locale, string> = {
  en: 'Private tours with hotel pickup.',
  fr: 'Visites privées avec prise en charge à l’hôtel.',
};

/**
 * The attraction's own blurb, fitted to the snippet window, with a short booking line when there is
 * room. French uses the French blurb (or, for a marquee spot, its French editorial) when one exists;
 * most attractions have neither yet, and an English blurb under a French title reads worse than a
 * plain French sentence, so those get a generic one.
 */
export function attractionMetaDescription(p: PlannerPlace, locale: Locale = 'en'): string {
  const fr = ATTRACTIONS_FR[p.id];
  const lead =
    locale === 'fr'
      ? (fr?.blurb ?? fr?.body?.[0] ?? `${p.name} fait partie des sites à voir à l’île Maurice.`)
      : p.blurb || `${p.name} is one of the highlights of ${p.region.toLowerCase()} Mauritius.`;
  return snippetWithTail(lead, ATTRACTION_META_TAIL[locale]);
}

/** Optional hand-written editorial for marquee attractions — layered on top of the blurb. */
export interface AttractionExtra {
  body?: string[];
  bestTime?: string;
  tips?: string[];
  /** Questions searchers really ask about this place, shown first in the FAQ (and its JSON-LD). */
  faq?: { q: string; a: string }[];
}

export const ATTRACTION_EXTRA: Record<string, AttractionExtra> = {
  'chamarel-seven-coloured-earth': {
    body: [
      'The Seven Coloured Earths are Mauritius’ most photographed natural wonder: undulating dunes of red, brown, violet, green, blue, purple and yellow sand that never erode together, a quirk of the volcanic clay. The geopark sits in the lush Chamarel valley and the ticket also covers the nearby Chamarel Waterfall viewpoint and a giant-tortoise enclosure.',
      'It pairs naturally with a full day in the south-west — most of our South and Chamarel tours combine it with the waterfall, the rum distillery and Le Morne, so you see the best of the region in one private outing.',
    ],
    bestTime:
      'Go early (9–10am) for the best colour and the smallest crowds; the dunes glow most after light rain.',
    tips: [
      'Allow ~2 hours to include the waterfall viewpoint and tortoise park.',
      'Combine with Chamarel Waterfall and the rum distillery, which are next door.',
      'There is an entrance fee paid on arrival — we include or itemise it transparently in your quote.',
    ],
  },
  'le-morne-brabant': {
    body: [
      'Le Morne Brabant is a 556-metre basaltic monolith on the south-west tip of the island and a UNESCO World Heritage site, honoured as a refuge for escaped slaves. The lagoon and beach at its foot are among the most beautiful in Mauritius and a world-class kitesurfing spot.',
      'You can admire it from the beach and viewpoints on a sightseeing tour, or take on the guided summit hike for panoramic views over the south-west reef — we can arrange either with hotel pickup.',
    ],
    bestTime:
      'Morning, before the afternoon wind picks up — ideal for both the hike and calm-water photos.',
    tips: [
      'The summit hike is guided and takes ~3–4 hours return.',
      'Bring water, sun protection and proper shoes for the climb.',
    ],
  },
  'ile-aux-cerfs': {
    body: [
      'Île aux Cerfs is the postcard island of the east coast: powder-white sand, a turquoise lagoon, an 18-hole championship golf course and every water sport going. It sits just off Trou d’Eau Douce, a short boat hop from Belle Mare — our doorstep.',
      'Most visitors reach it on a catamaran cruise or speedboat tour that includes the Grand River South East waterfall, snorkelling stops and a beach barbecue lunch.',
    ],
    bestTime:
      'Weekdays are quieter than weekends; arrive mid-morning to claim a good patch of beach.',
    tips: [
      'Reached by boat from Trou d’Eau Douce — we handle the transfer and the cruise.',
      'Bring reef-safe sunscreen, a towel and water shoes.',
    ],
  },
  'grand-baie-beach': {
    body: [
      'Grand Baie is the north’s buzziest resort town — a sheltered bay with calm swimming, beach bars, boutiques and the island’s best nightlife, plus departure points for catamaran trips to the northern islets.',
      'It makes an easy half-day or a base for a North tour taking in Cap Malheureux, Pamplemousses Garden and the Port Louis market.',
    ],
    bestTime: 'Late afternoon for the sunset and the lively evening scene.',
    tips: ['Great launch point for catamaran cruises to Coin de Mire and Île Gabriel.'],
  },
  'casela-nature-parks': {
    body: [
      'Casela Nature & Leisure Park spreads over 350 hectares on the west coast and packs in African safari drives, big cats, giant tortoises, zip-lines, quad trails and a petting farm — the island’s top pick for families and thrill-seekers.',
      'Plan a full day; with private transport you can arrive at opening and beat the tour-bus rush.',
    ],
    bestTime:
      'Arrive at opening (9am) for the animals at their most active and the shortest queues.',
    tips: [
      'Allow most of a day.',
      'Pre-book any safari or zip-line add-ons — we can include them in your plan.',
    ],
  },
  'pamplemousses-botanical-garden': {
    body: [
      'The Sir Seewoosagur Ramgoolam Botanical Garden at Pamplemousses is one of the oldest tropical gardens in the world, famous for its pond of giant Amazon water lilies, dozens of palm species and the talipot palm that flowers once a century.',
      'It is a relaxed, shaded stop that combines well with the Port Louis market and the north coast on a sightseeing day.',
    ],
    bestTime: 'Morning, when it is cooler and the water lilies are fully open.',
    tips: [
      'A licensed guide at the gate brings the garden’s stories to life — worth it.',
      'Closes around 5:30pm.',
    ],
  },
  // Dec 2026: the places Search Console shows 800–2,500 times a quarter but ranks at #4–#11 behind
  // longer pages. A one-paragraph template is not enough to win "crystal rock mauritius" or
  // "mont choisy beach"; these answer what a visitor actually needs before going.
  'crystal-rock': {
    body: [
      'Crystal Rock is a lone, jagged block of white coral rock standing in the shallow lagoon off the south-west coast, between the Le Morne peninsula and Île aux Bénitiers. The water around it is shallow and bright turquoise over white sand, which is why it is one of the most photographed spots in Mauritius.',
      'There is no road or path to it: you can only get there by boat. Almost every visitor arrives on a speedboat or catamaran trip from the west coast (La Gaulette, Black River or Le Morne) that combines three things in one morning: swimming with the wild dolphins in Tamarin or Black River bay, a stop at Crystal Rock, and lunch or a beach break on Île aux Bénitiers.',
      'Boats usually anchor a short swim from the rock for a stop long enough to wade around it, take photos and snorkel in the shallows. Our dolphin and Bénitiers trips below include the stop, with hotel pickup on request.',
    ],
    bestTime:
      'Morning, on the same trip as the dolphins: the lagoon is calmest and clearest before the midday wind, and the light on the rock is softer for photos. The west coast is sheltered, so trips run most of the year.',
    tips: [
      'You can only reach it by boat. Book a dolphin or Île aux Bénitiers trip that lists the Crystal Rock stop.',
      'Do not climb the rock: the coral is sharp and fragile, and pieces break off.',
      'Bring water shoes or reef sandals: the bottom near the rock has coral rubble.',
      'Bring a waterproof phone pouch; the best photos are taken standing in the water.',
    ],
    faq: [
      {
        q: 'How do you get to Crystal Rock in Mauritius?',
        a: 'Only by boat. Speedboats and catamarans leave from the west coast (La Gaulette, Black River and Le Morne) and usually stop at Crystal Rock on a morning trip that also includes swimming with dolphins and Île aux Bénitiers. Belle Mare Tours can book the trip with hotel pickup anywhere on the island.',
      },
      {
        q: 'Can you swim at Crystal Rock?',
        a: 'Yes. Boats anchor close by and you can swim or wade around the rock in shallow, clear water. Wear water shoes and do not climb on the rock itself.',
      },
      {
        q: 'Is Crystal Rock worth visiting?',
        a: 'It is a short stop rather than a destination on its own, but it is one of the most striking photo spots in Mauritius and comes included on most dolphin and Île aux Bénitiers boat trips, so it costs nothing extra.',
      },
    ],
  },
  'anse-la-raie': {
    body: [
      'Anse la Raie is a quiet bay on the far north coast, a few minutes’ drive from Cap Malheureux and its red-roofed church. The lagoon is wide, shallow and protected by the reef, and the islands of Coin de Mire (Gunner’s Quoin) and Flat Island sit on the horizon.',
      'It is best known as one of the main kitesurfing spots of the north: when the trade winds blow, the lagoon fills with kites, and kite schools work from the beach. On calm days it is a peaceful place for a swim and a picnic in the shade of the filao trees, far from the crowds of Grand Baie.',
      'It fits easily into a day on the north coast with Cap Malheureux, Grand Gaube and Pereybère.',
    ],
    bestTime:
      'For kitesurfing, the windy months from about May to October; for swimming, calm mornings in the summer months (November to April).',
    tips: [
      'The water is shallow with patches of seagrass and coral: wear water shoes.',
      'Beginners should book a lesson with a local kite school rather than learn alone on the reef.',
      'Bring food and water: there are few shops right on the beach.',
      'Combine it with Cap Malheureux church, five minutes away.',
    ],
    faq: [
      {
        q: 'Is Anse la Raie good for swimming?',
        a: 'Yes, on calm days. The lagoon is shallow and protected by the reef, but the bottom has seagrass and coral, so water shoes help. On windy days the bay is busy with kitesurfers.',
      },
      {
        q: 'When is the best time to kitesurf at Anse la Raie?',
        a: 'The trade winds are strongest and most reliable from about May to October. Local kite schools on the beach offer lessons and equipment hire.',
      },
    ],
  },
  'palmar-beach': {
    body: [
      'Palmar is a long, quiet public beach on the east coast, a few minutes’ drive from Belle Mare and Trou d’Eau Douce. The sand is white, the lagoon behind the reef is shallow and turquoise, and the casuarina (filao) trees give natural shade right down to the water.',
      'Because it faces east, it is the place to watch the sunrise over the Indian Ocean. During the week it is often almost empty; at weekends Mauritian families come for picnics, so arrive early if you want a shady spot.',
      'Palmar is our home coast. It is close to Trou d’Eau Douce, where boats leave for Île aux Cerfs, so a morning swim at Palmar fits easily with a lagoon trip, and pickups from hotels here are quick.',
    ],
    bestTime:
      'Early morning for the sunrise and the calmest water. November to April is warmest and usually calmer; from June to September the east coast gets the trade winds and can be breezy.',
    tips: [
      'Seaweed sometimes washes up after windy days; walk a little along the beach for a clearer patch.',
      'Bring snorkelling gear for the shallows, but stay inside the reef: the current is strong at the passes.',
      'There are no big beach clubs: bring water and snacks.',
      'Weekdays are much quieter than weekends.',
    ],
    faq: [
      {
        q: 'Where is Palmar Beach in Mauritius?',
        a: 'On the east coast, between the village of Belle Mare and Trou d’Eau Douce. It is about an hour’s drive from the airport and close to the boat departures for Île aux Cerfs.',
      },
      {
        q: 'Is Palmar Beach good for swimming?',
        a: 'Yes. The lagoon is shallow and protected by the reef, so the water is usually calm. It is breezier from June to September, when the trade winds blow on the east coast.',
      },
    ],
  },
  'mont-choisy-beach': {
    body: [
      'Mont Choisy is one of the longest public beaches in the north-west: a wide curve of white sand between Trou aux Biches and Grand Baie, backed by a large forest of filao trees that gives shade all day.',
      'The lagoon is calm and shallow, which makes it one of the best family beaches on the island. Swimming areas are marked off from the boats, and the north-west position gives long sunsets over the sea. At weekends and on public holidays it fills with Mauritian families having picnics, music and barbecues; on weekdays it is much quieter.',
      'Grand Baie, with its restaurants and boat departures to the northern islands, is ten minutes away, so Mont Choisy works well for a lazy morning before a north coast tour.',
    ],
    bestTime:
      'Weekday mornings for space and calm water, or late afternoon for the sunset. The north-west is sheltered from the trade winds, so it is pleasant all year.',
    tips: [
      'Swim inside the marked areas: boats and jet skis use the lagoon outside them.',
      'Arrive early at weekends; the shade under the filao trees goes first.',
      'Food vans along the road sell snacks and drinks; for cafés and supermarkets, Mont Choisy Le Mall is a short drive away.',
    ],
    faq: [
      {
        q: 'Is Mont Choisy beach good for swimming?',
        a: 'Yes, it is one of the calmest lagoons in the north, shallow and sheltered, and good for children. Stay inside the marked swimming zones, because boats use the rest of the lagoon.',
      },
      {
        q: 'Is Mont Choisy beach crowded?',
        a: 'At weekends and on public holidays it is busy with local families. On weekday mornings it is quiet and there is plenty of space.',
      },
    ],
  },
  'albion-beach': {
    body: [
      'Albion is a small fishing village on the west coast, north of Flic en Flac. Its beach is a short stretch of sand between black basalt rocks, much quieter than the big resort beaches nearby.',
      'The main reason to come is the Albion lighthouse at Pointe aux Caves: a red-and-white tower on the cliffs above the sea, built in 1910 and still working. From the cliff path you look down on the waves breaking into the caves that give the point its name, and on a clear evening the sun sets straight into the ocean.',
      'It is an easy stop on a west coast day with Flic en Flac, Port Louis or Casela, or a quiet sunset drive from the hotels of the west.',
    ],
    bestTime:
      'Late afternoon, for the sunset behind the lighthouse. The west coast is the sunniest and driest side of the island all year.',
    tips: [
      'The cliffs are unfenced and the rocks are slippery: keep children close and wear proper shoes.',
      'Swim only on the sandy beach in calm conditions; the sea off the cliffs is rough.',
      'Bring a torch if you stay after sunset; the path back is dark.',
    ],
    faq: [
      {
        q: 'Can you visit the Albion lighthouse?',
        a: 'You can walk around the outside of the lighthouse and along the cliffs freely. The tower itself is only open on certain days, so check locally before you go.',
      },
      {
        q: 'Is Albion beach good for swimming?',
        a: 'The small sandy beach is fine on calm days, but the coast around it is rocky and the sea off the cliffs is rough. It is better for a walk and the sunset than for a beach day.',
      },
    ],
  },
  'pereybere-beach': {
    body: [
      'Pereybère is a small, sheltered cove between Grand Baie and Cap Malheureux, and one of the most popular public beaches in the north. The water is clear and calm, the bay is protected, and a buoyed area keeps boats away from swimmers.',
      'The rocks at either end of the beach are good for easy snorkelling, with small reef fish in shallow water. Across the road there are snack bars, food vans, cafés and restaurants, so it is easy to spend a whole day here.',
      'Because it is small and central, it gets busy at weekends and in the afternoons. Come in the morning, or combine it with a north coast tour that also takes in Cap Malheureux and Grand Baie.',
    ],
    bestTime:
      'Weekday mornings, before the crowds and while the water is calmest. The north is sheltered and pleasant all year.',
    tips: [
      'Snorkel around the rocks at each end of the beach; bring a mask and water shoes.',
      'Parking along the road fills up quickly at weekends.',
      'Grab lunch across the road: local snacks and seafood are cheap and good.',
    ],
    faq: [
      {
        q: 'Is Pereybère beach good for snorkelling?',
        a: 'Yes, for easy snorkelling. The best spots are around the rocks at each end of the cove, in calm and shallow water. For coral reefs and more fish, a boat trip to the northern islands is better.',
      },
      {
        q: 'Where is Pereybère beach?',
        a: 'On the north coast of Mauritius, between Grand Baie and Cap Malheureux, about five minutes’ drive from Grand Baie.',
      },
    ],
  },
  'maconde-viewpoint': {
    body: [
      'Macondé (often written Maconde) is a rocky headland on the south-west coast road near Baie du Cap. The road bends sharply around it, and a short flight of steps leads to a small lookout at the top of the rock.',
      'There is no coral reef along this part of the coast, so the Indian Ocean hits the black basalt cliffs directly. From the top you see waves crashing below on one side and the long coast road towards Bel Ombre and Le Morne on the other. It is one of the most dramatic views on the island and it is free.',
      'Most people stop for 15 to 30 minutes on a south coast drive between Le Morne, Chamarel, Bel Ombre, Gris Gris and La Roche qui Pleure.',
    ],
    bestTime:
      'Any clear day; late afternoon light is beautiful along the south-west coast. On very windy days the spray reaches the steps, so take care.',
    tips: [
      'Park in the small lay-by and cross the road carefully: it is a blind bend.',
      'The steps are steep and the wind is strong at the top; hold on to hats and phones.',
      'Combine it with Le Morne and Gris Gris on a private south tour.',
    ],
    faq: [
      {
        q: 'Where is Maconde viewpoint?',
        a: 'On the south-west coast of Mauritius, on the coastal road near Baie du Cap, between Le Morne and Bel Ombre.',
      },
      {
        q: 'Is there an entrance fee at Macondé viewpoint?',
        a: 'No. It is a free public viewpoint by the road, with a small parking space and steps to the top.',
      },
    ],
  },
};

/**
 * The fields of an attraction that may be translated. An ALLOWLIST, deliberately: `blurb` is our own
 * descriptive copy (from `_additional-attractions.gen.ts`, or from the `planner_places` DB rows —
 * either way it degrades to English when no French entry exists), and `body`/`bestTime`/`tips` are
 * our own hand-written editorial for marquee spots. Everything else on `PlannerPlace` — `id`, `name`,
 * `category`, `region`, `lat`, `lng`, `closesAt` — is a real place name or a structural/numeric fact,
 * not prose, and is not present here.
 */
export type AttractionTranslation = Partial<Pick<PlannerPlace, 'blurb'>> &
  Partial<Pick<AttractionExtra, 'body' | 'bestTime' | 'tips' | 'faq'>>;

/** A place's blurb in the visitor's language, falling back to English when untranslated. Only
 *  `blurb` is ever overlaid — every other field (name, category, coords…) is real-world data. */
export function localisedPlace(place: PlannerPlace, locale: Locale): PlannerPlace {
  const entry = ATTRACTIONS_FR[place.id];
  return localiseContent(place, entry?.blurb ? { blurb: entry.blurb } : undefined, locale);
}

/** The hand-written editorial for a marquee attraction, in the visitor's language. Undefined when
 *  the slug has no editorial at all (most attractions), matching `ATTRACTION_EXTRA`'s own shape. */
export function localisedAttractionExtra(
  slug: string,
  locale: Locale,
): AttractionExtra | undefined {
  const extra = ATTRACTION_EXTRA[slug];
  if (!extra) return undefined;
  const entry = ATTRACTIONS_FR[slug];
  const fr =
    entry && (entry.body || entry.bestTime || entry.tips || entry.faq)
      ? { body: entry.body, bestTime: entry.bestTime, tips: entry.tips, faq: entry.faq }
      : undefined;
  return localiseContent(extra, fr, locale);
}

/**
 * The deeper pages an attraction should send readers to: the long-form blog guide on the same place
 * (`guide`, a post slug) and the destination guide it sits in (`area`, an area slug).
 *
 * Search Console showed the thin attraction page and the deep page competing for the same query and
 * both stuck on page two — "grand bassin mauritius" / "ganga talao", "ile aux cerfs", "blue bay
 * mauritius", "le morne mauritius". A clear link from the attraction to the deeper page tells Google
 * which one to rank. Hand-listed, not inferred: a link to the wrong area is worse than none, so an
 * attraction whose area is ambiguous is simply left out.
 *
 * `catamaran` marks the places one of our catamaran cruises stops at or sails from (per the catalogue,
 * Oct 2026), which then link /mauritius-catamaran-cruise — the page we want ranking for
 * "catamaran mauritius". Only places a cruise really visits: the link is a promise of a trip there.
 */
export const ATTRACTION_LINKS: Record<string, { guide?: string; area?: string; catamaran?: true }> =
  {
    'grand-bassin-ganga-talao': { guide: 'grand-bassin-guide' },
    'ile-aux-cerfs': { guide: 'ile-aux-cerfs-guide', area: 'trou-deau-douce', catamaran: true },
    'grand-river-south-east-waterfall': { catamaran: true },
    'ilot-gabriel-island': { catamaran: true },
    'coin-de-mire-island': { catamaran: true },
    'ile-aux-benitiers': { catamaran: true },
    'riviere-noire-black-river': { catamaran: true },
    'tamarind-falls': { guide: 'tamarind-falls-guide' },
    'black-river-gorges-national-park': { guide: 'black-river-gorges-guide' },
    'black-river-gorges-viewpoint': { guide: 'black-river-gorges-guide' },
    'chamarel-seven-coloured-earth': { guide: 'chamarel-guide' },
    'chamarel-waterfall': { guide: 'chamarel-guide' },
    'rhumerie-de-chamarel': { guide: 'chamarel-guide' },
    'port-louis-central-market': { guide: 'mauritius-markets-guide', area: 'port-louis' },
    'central-flacq-market': { guide: 'mauritius-markets-guide' },
    'blue-bay-marine-park': { area: 'blue-bay' },
    mahebourg: { area: 'blue-bay' },
    'mahebourg-naval-museum': { area: 'blue-bay' },
    'pointe-desny-beach': { area: 'blue-bay' },
    'le-morne-brabant': { area: 'le-morne' },
    'le-morne-beach': { area: 'le-morne' },
    'crystal-rock': { area: 'le-morne', catamaran: true },
    'belle-mare-beach': { area: 'belle-mare' },
    'palmar-beach': { area: 'belle-mare' },
    'trou-deau-douce': { area: 'trou-deau-douce', catamaran: true },
    'grand-baie-beach': { area: 'grand-baie', catamaran: true },
    'pereybere-beach': { area: 'pereybere' },
    'trou-aux-biches-beach': { area: 'trou-aux-biches' },
    'mont-choisy-beach': { area: 'mont-choisy' },
    'cap-malheureux-church': { area: 'cap-malheureux' },
    'pointe-aux-piments': { area: 'pointe-aux-piments' },
    'flic-en-flac-beach': { area: 'flic-en-flac' },
    'tamarin-beach': { area: 'tamarin' },
    'tamarin-salt-pans-viewpoint': { area: 'tamarin' },
    'bel-ombre-nature-reserve': { area: 'bel-ombre' },
  };

/** Same-region neighbours first, then fill from elsewhere — for the "Nearby attractions" rail. */
export function nearbyPlaces(all: PlannerPlace[], place: PlannerPlace, n = 4): PlannerPlace[] {
  const sameRegion = all.filter((p) => p.id !== place.id && p.region === place.region);
  const others = all.filter((p) => p.id !== place.id && p.region !== place.region);
  return [...sameRegion, ...others].slice(0, n);
}

/**
 * Unique, useful FAQ per place — also emitted as FAQPage structured data. The question/answer prose
 * is templated (not stored per-slug), so it is localised by routing through the same `t()` key/value
 * catalogue as UI chrome rather than a per-slug overlay — `name`/`region`/`durationMin`/`closesAt`
 * stay real data, interpolated into whichever language's template.
 */
export function buildAttractionFaq(
  p: PlannerPlace,
  locale: Locale = 'en',
): { q: string; a: string }[] {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, key, vars);
  // English keeps the original wording exactly: lowercase compass word in "the north side", but the
  // capitalised region name ("North") in "a private North sightseeing tour". French uses the same
  // properly cased region label ("Nord") in both places — it doesn't have an idiomatic lowercase form.
  const regionSide = locale === 'fr' ? t(p.region) : p.region.toLowerCase();
  const regionLabel = locale === 'fr' ? t(p.region) : p.region;
  const duration = formatVisitDuration(p.durationMin, locale);
  const faqs: { q: string; a: string }[] = [
    // The place's own questions first, when it has hand-written ones.
    ...(localisedAttractionExtra(p.id, locale)?.faq ?? []),
    {
      q: t('Where is {name}?', { name: p.name }),
      // "Central" has no "side": it read "on the central side of Mauritius".
      a:
        p.region === 'Central'
          ? t(
              '{name} is in the centre of Mauritius. {operator} can collect you from your hotel anywhere on the island and drive you there with a local guide.',
              { name: p.name, operator: SITE.operator },
            )
          : t(
              '{name} is on the {region} side of Mauritius. {operator} can collect you from your hotel anywhere on the island and drive you there with a local guide.',
              { name: p.name, region: regionSide, operator: SITE.operator },
            ),
    },
    {
      q: t('How long should I spend at {name}?', { name: p.name }),
      a:
        t('Most visitors spend {duration} at {name}.', { duration, name: p.name }) +
        (p.closesAt
          ? ` ${t('It usually closes around {time}, so plan to arrive earlier in the day.', { time: p.closesAt })}`
          : ''),
    },
  ];
  if (p.closesAt) {
    faqs.push({
      q: t('What are the opening hours of {name}?', { name: p.name }),
      a: t(
        '{name} typically closes around {time}. Hours can change on public holidays — message us on WhatsApp to confirm before you travel.',
        { name: p.name, time: p.closesAt },
      ),
    });
  }
  faqs.push(
    {
      q: t('Can I visit {name} on a tour?', { name: p.name }),
      a: t(
        'Yes. {name} can be included on a private {region} sightseeing tour, or you can build a custom day around it with our free AI road-trip planner and book online in minutes.',
        { name: p.name, region: regionLabel },
      ),
    },
    {
      q: t('How do I get to {name} from my hotel?', { name: p.name }),
      a: t(
        'The easiest way is a private transfer with a local driver-guide. {operator} offers door-to-door pickup with transparent, fixed pricing — no metered surprises and no commission stops.',
        { operator: SITE.operator },
      ),
    },
  );
  return faqs;
}
