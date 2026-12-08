import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const DATA_PATH = resolve(ROOT_DIR, 'data', 'games.json');
const EPIC_API_URL =
  'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=es-ES&country=US&allowCountries=US';

/**
 * Historial inicial verificado (2023–2026) para que la app nazca con registro real
 * desde el primer día. Cuando está disponible en el catálogo actual de Epic Games,
 * enriquecemos automáticamente portada HD, precio oficial y descripción en español.
 */
const VERIFIED_SEED = [
  {
    title: 'Bread & Fred',
    seller: 'Apogee Entertainment',
    description:
      'Agarra a tu mejor amigo para escalar una montaña nevada unidos por una cuerda en este exigente y divertido juego cooperativo de plataformas con pingüinos.',
    url: 'https://store.epicgames.com/es-ES/p/bread-and-fred-1db362',
    originalPrice: 14.99,
    originalPriceFormatted: '14,99 US$',
    periods: [{ startDate: '2026-11-26T16:00:00.000Z', endDate: '2026-12-03T16:00:00.000Z' }],
  },
  {
    title: 'Mark of the Deep',
    seller: 'Light Up Games',
    description:
      'Una aventura pirata épica que combina exploración tipo Metroidvania con combates estilo Souls-like en una isla maldita.',
    url: 'https://store.epicgames.com/es-ES/p/mark-of-the-deep-f7dc08',
    originalPrice: 24.99,
    originalPriceFormatted: '24,99 US$',
    periods: [{ startDate: '2026-11-19T16:00:00.000Z', endDate: '2026-11-26T16:00:00.000Z' }],
  },
  {
    title: 'Knightica',
    seller: 'Goblinz Publishing',
    description:
      'Autobattler roguelike táctico por turnos donde reclutas, posicionas y mejoras tu ejército para defender el reino.',
    url: 'https://store.epicgames.com/es-ES/p/knightica-3be45c',
    originalPrice: 14.99,
    originalPriceFormatted: '14,99 US$',
    periods: [{ startDate: '2026-11-12T16:00:00.000Z', endDate: '2026-11-19T16:00:00.000Z' }],
  },
  {
    title: 'TerraScape',
    matchApiTitle: 'TerraScape',
    periods: [{ startDate: '2026-10-08T15:00:00.000Z', endDate: '2026-10-15T15:00:00.000Z' }],
  },
  {
    title: 'Luftrausers',
    matchApiTitle: 'Luftrausers',
    periods: [{ startDate: '2026-09-10T15:00:00.000Z', endDate: '2026-09-17T15:00:00.000Z' }],
  },
  {
    title: 'Ghostrunner 2',
    matchApiTitle: 'Ghostrunner 2',
    periods: [
      { startDate: '2025-09-11T15:00:00.000Z', endDate: '2025-09-18T15:00:00.000Z' },
      { startDate: '2024-12-26T16:00:00.000Z', endDate: '2024-12-27T16:00:00.000Z' },
    ],
  },
  {
    title: 'Monument Valley',
    matchApiTitle: 'Monument Valley',
    periods: [{ startDate: '2025-09-04T15:00:00.000Z', endDate: '2025-09-11T15:00:00.000Z' }],
  },
  {
    title: "Them's Fightin' Herds",
    matchApiTitle: "Them's Fightin' Herds",
    periods: [
      { startDate: '2025-03-06T16:00:00.000Z', endDate: '2025-03-13T16:00:00.000Z' },
      { startDate: '2022-12-19T16:00:00.000Z', endDate: '2022-12-20T16:00:00.000Z' },
    ],
  },
  {
    title: 'Castlevania Anniversary Collection',
    matchApiTitle: 'Castlevania Anniversary Collection',
    periods: [{ startDate: '2024-11-14T16:00:00.000Z', endDate: '2024-11-21T16:00:00.000Z' }],
  },
  {
    title: 'LISA: Definitive Edition',
    matchApiTitle: 'LISA: Definitive Edition',
    periods: [{ startDate: '2024-04-25T15:00:00.000Z', endDate: '2024-05-02T15:00:00.000Z' }],
  },
  {
    title: 'Eternal Threads',
    matchApiTitle: 'Eternal Threads',
    periods: [{ startDate: '2023-10-19T15:00:00.000Z', endDate: '2023-10-26T15:00:00.000Z' }],
  },
  {
    title: 'Model Builder: Complete Edition',
    matchApiTitle: 'Model Builder: Complete Edition',
    periods: [{ startDate: '2023-09-28T15:00:00.000Z', endDate: '2023-10-05T15:00:00.000Z' }],
  },
];

function pickImage(keyImages = [], preferredTypes = []) {
  for (const type of preferredTypes) {
    const match = keyImages.find((img) => img?.type === type && img?.url);
    if (match) return match.url;
  }
  return keyImages.find((img) => img?.url)?.url || null;
}

function buildUrlFromEl(el) {
  const slug =
    el.offerMappings?.find((m) => m.pageSlug)?.pageSlug ||
    el.catalogNs?.mappings?.find((m) => m.pageSlug)?.pageSlug ||
    (el.productSlug && el.productSlug !== '[]' ? el.productSlug.replace(/\/home$/i, '') : null);
  if (!slug) return 'https://store.epicgames.com/es-ES/free-games';
  const section = el.offerType === 'BUNDLE' ? 'bundles' : 'p';
  return `https://store.epicgames.com/es-ES/${section}/${slug}`;
}

function norm(s = '') {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

async function main() {
  const res = await fetch(EPIC_API_URL);
  const json = await res.json();
  const elements = json?.data?.Catalog?.searchStore?.elements || [];

  let data = {
    schemaVersion: 1,
    lastSync: null,
    locale: 'es-ES',
    country: 'US',
    current: [],
    upcoming: [],
    history: [],
    stats: { totalUniqueGames: 0, totalGiveaways: 0, totalValueUSD: 0, repeatedGames: 0 },
  };

  if (existsSync(DATA_PATH)) {
    data = JSON.parse(await readFile(DATA_PATH, 'utf-8'));
  }

  for (const seed of VERIFIED_SEED) {
    const apiEl = seed.matchApiTitle
      ? elements.find((e) => norm(e.title) === norm(seed.matchApiTitle))
      : null;

    const already = data.history.find(
      (h) => (apiEl?.id && h.id === apiEl.id) || norm(h.title) === norm(seed.title)
    );
    if (already) continue;

    const sortedAsc = [...seed.periods].sort(
      (a, b) => Date.parse(a.startDate) - Date.parse(b.startDate)
    );
    const sortedDesc = [...sortedAsc].reverse();

    const rawPrice = apiEl?.price?.totalPrice?.originalPrice;
    const decimals = apiEl?.price?.totalPrice?.currencyInfo?.decimals ?? 2;
    const apiPrice = typeof rawPrice === 'number' ? Number((rawPrice / 10 ** decimals).toFixed(2)) : null;

    data.history.push({
      id: apiEl?.id || `seed-${norm(seed.title).replace(/\s+/g, '-')}`,
      title: apiEl?.title || seed.title,
      description: apiEl?.description || seed.description || '',
      seller: apiEl?.seller?.name || seed.seller || 'Epic Games',
      offerType: apiEl?.offerType || 'BASE_GAME',
      url: apiEl ? buildUrlFromEl(apiEl) : seed.url,
      imageWide: apiEl
        ? pickImage(apiEl.keyImages, ['OfferImageWide', 'DieselStoreFrontWide', 'Thumbnail'])
        : null,
      imageTall: apiEl ? pickImage(apiEl.keyImages, ['OfferImageTall', 'Thumbnail', 'OfferImageWide']) : null,
      originalPrice: apiPrice ?? seed.originalPrice ?? 0,
      originalPriceFormatted:
        apiEl?.price?.totalPrice?.fmtPrice?.originalPrice || seed.originalPriceFormatted || null,
      currency: apiEl?.price?.totalPrice?.currencyCode || 'USD',
      firstFreeStart: sortedAsc[0].startDate,
      lastFreeStart: sortedAsc[sortedAsc.length - 1].startDate,
      lastFreeEnd: sortedAsc[sortedAsc.length - 1].endDate,
      timesFree: sortedDesc.length,
      periods: sortedDesc,
    });
  }

  data.history.sort((a, b) => Date.parse(b.lastFreeStart) - Date.parse(a.lastFreeStart));
  await mkdir(dirname(DATA_PATH), { recursive: true });
  await writeFile(DATA_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
  console.log(`Seed completado: ${data.history.length} juegos en historial.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
