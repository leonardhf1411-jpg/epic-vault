import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const DATA_PATH = resolve(ROOT_DIR, 'data', 'games.json');

const LOCALE = process.env.EPIC_LOCALE || 'es-ES';
const COUNTRY = process.env.EPIC_COUNTRY || 'US';
const EPIC_API_URL = `https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=${encodeURIComponent(LOCALE)}&country=${encodeURIComponent(COUNTRY)}&allowCountries=${encodeURIComponent(COUNTRY)}`;
const USER_AGENT = 'EpicVaultTracker/1.1 (https://github.com/leonardhf1411-jpg/epic-vault)';

const HEX_HASH_RE = /^[a-f0-9]{32}$/i;

const STEAM_RATING_ES = {
  'Overwhelmingly Positive': 'Extremadamente positivas',
  'Very Positive': 'Muy positivas',
  'Positive': 'Positivas',
  'Mostly Positive': 'Mayormente positivas',
  'Mixed': 'Variadas',
  'Mostly Negative': 'Mayormente negativas',
  'Negative': 'Negativas',
  'Very Negative': 'Muy negativas',
  'Overwhelmingly Negative': 'Extremadamente negativas',
};

function translateSteamRating(text) {
  if (!text) return null;
  return STEAM_RATING_ES[text] || text;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function pickImage(keyImages = [], preferredTypes = []) {
  for (const type of preferredTypes) {
    const match = keyImages.find((img) => img?.type === type && img?.url);
    if (match) return match.url;
  }
  const fallback = keyImages.find((img) => img?.url);
  return fallback ? fallback.url : null;
}

function buildStoreUrl(element, locale = 'es-ES') {
  const offerSlug = element.offerMappings?.find(
    (m) => (m.pageType === 'productHome' || m.pageType === 'offer') && m.pageSlug
  )?.pageSlug;
  const nsSlug = element.catalogNs?.mappings?.find(
    (m) => m.pageType === 'productHome' && m.pageSlug
  )?.pageSlug;
  const cleanProductSlug =
    element.productSlug && element.productSlug !== '[]'
      ? element.productSlug.replace(/\/home$/i, '').trim()
      : null;
  const cleanUrlSlug =
    element.urlSlug && !HEX_HASH_RE.test(element.urlSlug) && !element.urlSlug.includes('mysterygame')
      ? element.urlSlug.trim()
      : null;

  const slug = offerSlug || nsSlug || cleanProductSlug || cleanUrlSlug;
  if (!slug) {
    return `https://store.epicgames.com/${locale}/free-games`;
  }
  const section = element.offerType === 'BUNDLE' ? 'bundles' : 'p';
  return `https://store.epicgames.com/${locale}/${section}/${slug}`;
}

function isMysteryElement(element) {
  const title = (element.title || '').toLowerCase();
  const hasVaultImage = (element.keyImages || []).some((img) => img.type === 'VaultClosed');
  const isDevTest = (element.seller?.name || '').toLowerCase().includes('epic dev test');
  return title.includes('mystery game') || hasVaultImage || isDevTest;
}

function extractPriceInfo(element) {
  const totalPrice = element.price?.totalPrice || {};
  const decimals = totalPrice.currencyInfo?.decimals ?? 2;
  const divisor = 10 ** decimals;
  const rawOriginal = typeof totalPrice.originalPrice === 'number' ? totalPrice.originalPrice : 0;
  const originalPrice = Number((rawOriginal / divisor).toFixed(2));
  const currency = totalPrice.currencyCode || 'USD';
  const originalPriceFormatted =
    originalPrice > 0
      ? totalPrice.fmtPrice?.originalPrice || `$${originalPrice.toFixed(2)} ${currency}`
      : null;

  return {
    originalPrice,
    originalPriceFormatted,
    currency,
    discountPrice: typeof totalPrice.discountPrice === 'number' ? totalPrice.discountPrice : null,
  };
}

function flattenOffers(groups = []) {
  const list = [];
  for (const group of groups || []) {
    for (const offer of group?.promotionalOffers || []) {
      list.push(offer);
    }
  }
  return list;
}

function findFreeOffer(offers, nowMs, mode) {
  for (const offer of offers) {
    const pct = offer?.discountSetting?.discountPercentage;
    if (pct !== 0) continue;
    const startMs = offer.startDate ? Date.parse(offer.startDate) : NaN;
    const endMs = offer.endDate ? Date.parse(offer.endDate) : NaN;
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;

    if (mode === 'current' && startMs <= nowMs && endMs > nowMs) {
      return offer;
    }
    if (mode === 'upcoming' && startMs > nowMs) {
      return offer;
    }
  }
  return null;
}

function normalizeTitle(title = '') {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[:™®©–—-]+/g, ' ')
    .replace(/\b(complete|definitive|enhanced|standard|goty|deluxe)\s+edition\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function toGameRecord(element, offer, { isMystery = false } = {}) {
  const price = extractPriceInfo(element);
  return {
    id: element.id,
    title: element.title?.trim() || 'Juego sin título',
    description: element.description?.trim() || '',
    seller: isMystery ? 'Epic Games Store' : element.seller?.name || 'Epic Games',
    offerType: element.offerType || 'BASE_GAME',
    url: isMystery
      ? `https://store.epicgames.com/${LOCALE}/free-games`
      : buildStoreUrl(element, LOCALE),
    imageWide: pickImage(element.keyImages, [
      'OfferImageWide',
      'DieselStoreFrontWide',
      'VaultClosed',
      'Thumbnail',
      'OfferImageTall',
    ]),
    imageTall: pickImage(element.keyImages, [
      'OfferImageTall',
      'Thumbnail',
      'OfferImageWide',
      'VaultClosed',
    ]),
    originalPrice: price.originalPrice,
    originalPriceFormatted: price.originalPriceFormatted,
    currency: price.currency,
    startDate: offer.startDate,
    endDate: offer.endDate,
    isMystery,
  };
}

function samePeriod(a, b) {
  if (!a?.startDate || !b?.startDate) return false;
  const diffDays = Math.abs(Date.parse(a.startDate) - Date.parse(b.startDate)) / 86400000;
  return diffDays <= 2;
}

function mergeIntoHistory(history, activeGames) {
  const nextHistory = history.map((item) => ({
    ...item,
    periods: Array.isArray(item.periods) ? [...item.periods] : [],
  }));
  const newlyDiscovered = [];

  for (const game of activeGames) {
    if (game.isMystery) continue;

    const normTitle = normalizeTitle(game.title);
    const existing = nextHistory.find(
      (h) => (game.id && h.id === game.id) || normalizeTitle(h.title) === normTitle
    );

    const newPeriod = {
      startDate: game.startDate,
      endDate: game.endDate,
    };

    if (existing) {
      if (game.id && !existing.id) existing.id = game.id;
      if (game.description && game.description.length > (existing.description || '').length) {
        existing.description = game.description;
      }
      if (game.seller && existing.seller !== game.seller) existing.seller = game.seller;
      if (game.imageWide) existing.imageWide = game.imageWide;
      if (game.imageTall) existing.imageTall = game.imageTall;
      if (game.url) existing.url = game.url;
      if (game.originalPrice > 0) {
        existing.originalPrice = game.originalPrice;
        existing.originalPriceFormatted = game.originalPriceFormatted;
        existing.currency = game.currency;
      }

      const alreadyLogged = existing.periods.some((p) => samePeriod(p, newPeriod));
      if (!alreadyLogged) {
        existing.periods.push(newPeriod);
        existing.periods.sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate));
        newlyDiscovered.push({ ...game, isRepeat: existing.periods.length > 1 });
      } else {
        const idx = existing.periods.findIndex((p) => samePeriod(p, newPeriod));
        existing.periods[idx] = {
          startDate: newPeriod.startDate,
          endDate: newPeriod.endDate,
        };
      }

      const sortedAsc = [...existing.periods].sort(
        (a, b) => Date.parse(a.startDate) - Date.parse(b.startDate)
      );
      existing.firstFreeStart = sortedAsc[0]?.startDate || game.startDate;
      existing.lastFreeStart = sortedAsc[sortedAsc.length - 1]?.startDate || game.startDate;
      existing.lastFreeEnd = sortedAsc[sortedAsc.length - 1]?.endDate || game.endDate;
      existing.timesFree = existing.periods.length;
    } else {
      const entry = {
        id: game.id,
        title: game.title,
        description: game.description,
        seller: game.seller,
        offerType: game.offerType,
        url: game.url,
        imageWide: game.imageWide,
        imageTall: game.imageTall,
        originalPrice: game.originalPrice,
        originalPriceFormatted: game.originalPriceFormatted,
        currency: game.currency,
        firstFreeStart: game.startDate,
        lastFreeStart: game.startDate,
        lastFreeEnd: game.endDate,
        timesFree: 1,
        periods: [newPeriod],
      };
      nextHistory.push(entry);
      newlyDiscovered.push({ ...game, isRepeat: false });
    }
  }

  nextHistory.sort((a, b) => {
    const tA = Date.parse(a.lastFreeStart || a.firstFreeStart || 0);
    const tB = Date.parse(b.lastFreeStart || b.firstFreeStart || 0);
    return tB - tA;
  });

  return { history: nextHistory, newlyDiscovered };
}

function titleMatches(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 6 && nb.length >= 6 && (na.includes(nb) || nb.includes(na))) return true;
  return false;
}

async function fetchSteamInfoByTitle(title, cheapSharkLookup = new Map()) {
  const cleaned = title
    .replace(/\s*:\s*(Complete|Definitive|Standard|Enhanced)\s+Edition/i, '')
    .replace(/[™®©]/g, '')
    .trim();

  try {
    const searchUrl = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(cleaned)}&l=spanish&cc=${encodeURIComponent(COUNTRY)}`;
    const res = await fetch(searchUrl, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) return null;
    const data = await res.json();
    const items = data?.items || [];
    const match = items.find((item) => titleMatches(item.name, title)) || items.find((item) => titleMatches(item.name, cleaned));
    if (!match?.id) return null;

    const appId = String(match.id);
    const initialPrice = match.price?.initial ? Number((match.price.initial / 100).toFixed(2)) : null;
    const finalPrice = match.price?.final ? Number((match.price.final / 100).toFixed(2)) : null;
    const discountPercent =
      initialPrice && finalPrice !== null && initialPrice > finalPrice
        ? Math.round(((initialPrice - finalPrice) / initialPrice) * 100)
        : 0;

    const steamInfo = {
      appId,
      name: match.name,
      url: `https://store.steampowered.com/app/${appId}/`,
      headerImage: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
      price: finalPrice,
      originalPrice: initialPrice,
      discountPercent,
      metacritic: match.metascore ? Number(match.metascore) : null,
      platforms: match.platforms || { windows: true, mac: false, linux: false },
      controllerSupport: match.controller_support || null,
      genres: [],
      releaseDate: null,
      recommendations: null,
      ratingPercent: null,
      ratingText: null,
      ratingCount: null,
      shortDescription: null,
    };

    // Enriquecer con appdetails oficial de Steam en español (géneros, fecha, descripción ES, reseñas)
    try {
      await sleep(180);
      const detailRes = await fetch(
        `https://store.steampowered.com/api/appdetails?appids=${appId}&l=spanish&cc=${encodeURIComponent(COUNTRY)}`,
        { headers: { 'User-Agent': USER_AGENT } }
      );
      if (detailRes.ok) {
        const detailJson = await detailRes.json();
        const details = detailJson?.[appId]?.success ? detailJson[appId].data : null;
        if (details) {
          if (details.header_image) steamInfo.headerImage = details.header_image;
          if (Array.isArray(details.genres)) {
            steamInfo.genres = details.genres.map((g) => g.description).filter(Boolean).slice(0, 4);
          }
          if (details.release_date?.date) steamInfo.releaseDate = details.release_date.date;
          if (details.recommendations?.total) steamInfo.recommendations = details.recommendations.total;
          if (details.metacritic?.score) steamInfo.metacritic = details.metacritic.score;
          if (details.short_description) steamInfo.shortDescription = details.short_description;
        }
      }
    } catch {
      // appdetails es opcional
    }

    // Cruzar calificación de reseñas de Steam si CheapShark la tiene disponible
    const csMatch = cheapSharkLookup.get(appId) || cheapSharkLookup.get(normalizeTitle(title));
    if (csMatch) {
      if (Number(csMatch.steamRatingPercent) > 0) {
        steamInfo.ratingPercent = Number(csMatch.steamRatingPercent);
        steamInfo.ratingText = translateSteamRating(csMatch.steamRatingText);
        steamInfo.ratingCount = Number(csMatch.steamRatingCount || 0);
      }
      if (!steamInfo.metacritic && Number(csMatch.metacriticScore) > 0) {
        steamInfo.metacritic = Number(csMatch.metacriticScore);
      }
    }

    return steamInfo;
  } catch {
    return null;
  }
}

async function fetchDeals() {
  const deals = [];
  const csLookup = new Map();

  // 1. CheapShark: Mejores descuentos de Epic Games (storeID=25)
  try {
    const res = await fetch(
      'https://www.cheapshark.com/api/1.0/deals?storeID=25&onSale=1&lowerPrice=0.01&sortBy=DealRating&pageSize=35',
      { headers: { 'User-Agent': USER_AGENT } }
    );
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list)) {
        for (const d of list) {
          if (d.steamAppID) csLookup.set(String(d.steamAppID), d);
          csLookup.set(normalizeTitle(d.title), d);

          const salePrice = Number(d.salePrice || 0);
          const normalPrice = Number(d.normalPrice || 0);
          const savings = Math.round(Number(d.savings || 0));
          if (salePrice <= 0 || savings < 15) continue;

          const steamAppId = d.steamAppID ? String(d.steamAppID) : null;
          deals.push({
            id: `epic-${d.dealID}`,
            store: 'epic',
            storeName: 'Epic Games',
            title: d.title,
            salePrice: Number(salePrice.toFixed(2)),
            normalPrice: Number(normalPrice.toFixed(2)),
            discountPercent: savings,
            dealRating: Number(d.dealRating || 0),
            url: `https://www.cheapshark.com/redirect?dealID=${d.dealID}`,
            image: steamAppId
              ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/header.jpg`
              : d.thumb || null,
            thumb: d.thumb || null,
            steamAppId,
            steamUrl: steamAppId ? `https://store.steampowered.com/app/${steamAppId}/` : null,
            steamRatingPercent: Number(d.steamRatingPercent) > 0 ? Number(d.steamRatingPercent) : null,
            steamRatingText: translateSteamRating(d.steamRatingText),
            steamRatingCount: Number(d.steamRatingCount || 0) || null,
            metacritic: Number(d.metacriticScore) > 0 ? Number(d.metacriticScore) : null,
            expiresAt: null,
          });
        }
      }
    }
  } catch (err) {
    console.warn('[deals] Error consultando descuentos de Epic en CheapShark:', err.message);
  }

  // También capturar calificación de juegos gratis actuales en CheapShark (storeID=25 sin lowerPrice)
  try {
    const res = await fetch(
      'https://www.cheapshark.com/api/1.0/deals?storeID=25&onSale=1&upperPrice=0&pageSize=10',
      { headers: { 'User-Agent': USER_AGENT } }
    );
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list)) {
        for (const d of list) {
          if (d.steamAppID) csLookup.set(String(d.steamAppID), d);
          csLookup.set(normalizeTitle(d.title), d);
        }
      }
    }
  } catch {
    // opcional
  }

  // 2. Steam Oficial: Ofertas Especiales destacadas (con portada HD en español y cuenta regresiva)
  const seenSteamApps = new Set();
  try {
    const res = await fetch(
      `https://store.steampowered.com/api/featuredcategories/?cc=${encodeURIComponent(COUNTRY)}&l=spanish`,
      { headers: { 'User-Agent': USER_AGENT } }
    );
    if (res.ok) {
      const json = await res.json();
      for (const item of json?.specials?.items || []) {
        if (!item?.discounted || !item.id || item.discount_percent < 15) continue;
        const appId = String(item.id);
        if (seenSteamApps.has(appId)) continue;
        seenSteamApps.add(appId);

        const salePrice = Number(((item.final_price || 0) / 100).toFixed(2));
        const normalPrice = Number(((item.original_price || 0) / 100).toFixed(2));
        if (salePrice <= 0) continue;

        deals.push({
          id: `steam-feat-${appId}`,
          store: 'steam',
          storeName: 'Steam',
          title: item.name,
          salePrice,
          normalPrice,
          discountPercent: item.discount_percent,
          dealRating: 9.5,
          featured: true,
          url: `https://store.steampowered.com/app/${appId}/`,
          image: item.large_capsule_image || item.header_image || null,
          thumb: item.small_capsule_image || null,
          steamAppId: appId,
          steamUrl: `https://store.steampowered.com/app/${appId}/`,
          steamRatingPercent: null,
          steamRatingText: null,
          steamRatingCount: null,
          metacritic: null,
          expiresAt: item.discount_expiration ? new Date(item.discount_expiration * 1000).toISOString() : null,
        });
      }
    }
  } catch (err) {
    console.warn('[deals] Error consultando especiales oficiales de Steam:', err.message);
  }

  // 3. CheapShark: Mejores ofertas de Steam (storeID=1) con reseñas y Metacritic
  try {
    await sleep(300);
    const res = await fetch(
      'https://www.cheapshark.com/api/1.0/deals?storeID=1&onSale=1&lowerPrice=0.01&sortBy=DealRating&pageSize=35',
      { headers: { 'User-Agent': USER_AGENT } }
    );
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list)) {
        for (const d of list) {
          if (d.steamAppID) csLookup.set(String(d.steamAppID), d);
          csLookup.set(normalizeTitle(d.title), d);

          const salePrice = Number(d.salePrice || 0);
          const normalPrice = Number(d.normalPrice || 0);
          const savings = Math.round(Number(d.savings || 0));
          const appId = d.steamAppID ? String(d.steamAppID) : null;
          if (salePrice <= 0 || savings < 20) continue;

          // Si ya vino en especiales destacados de Steam, enriquecer ese registro con su nota de Steam y Metacritic
          if (appId && seenSteamApps.has(appId)) {
            const existingFeat = deals.find((x) => x.store === 'steam' && x.steamAppId === appId);
            if (existingFeat) {
              if (Number(d.steamRatingPercent) > 0) {
                existingFeat.steamRatingPercent = Number(d.steamRatingPercent);
                existingFeat.steamRatingText = translateSteamRating(d.steamRatingText);
                existingFeat.steamRatingCount = Number(d.steamRatingCount || 0) || null;
              }
              if (Number(d.metacriticScore) > 0) {
                existingFeat.metacritic = Number(d.metacriticScore);
              }
            }
            continue;
          }
          if (appId) seenSteamApps.add(appId);

          deals.push({
            id: `steam-${d.dealID}`,
            store: 'steam',
            storeName: 'Steam',
            title: d.title,
            salePrice: Number(salePrice.toFixed(2)),
            normalPrice: Number(normalPrice.toFixed(2)),
            discountPercent: savings,
            dealRating: Number(d.dealRating || 0),
            featured: false,
            url: appId
              ? `https://store.steampowered.com/app/${appId}/`
              : `https://www.cheapshark.com/redirect?dealID=${d.dealID}`,
            image: appId
              ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`
              : d.thumb || null,
            thumb: d.thumb || null,
            steamAppId: appId,
            steamUrl: appId ? `https://store.steampowered.com/app/${appId}/` : null,
            steamRatingPercent: Number(d.steamRatingPercent) > 0 ? Number(d.steamRatingPercent) : null,
            steamRatingText: translateSteamRating(d.steamRatingText),
            steamRatingCount: Number(d.steamRatingCount || 0) || null,
            metacritic: Number(d.metacriticScore) > 0 ? Number(d.metacriticScore) : null,
            expiresAt: null,
          });
        }
      }
    }
  } catch (err) {
    console.warn('[deals] Error consultando ofertas de Steam en CheapShark:', err.message);
  }

  // Deduplicar por tienda + título normalizado
  const deduped = [];
  const seenKey = new Set();
  for (const deal of deals) {
    const key = `${deal.store}:${normalizeTitle(deal.title)}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    deduped.push(deal);
  }

  deduped.sort((a, b) => {
    const scoreA = (a.featured ? 2 : 0) + (a.dealRating || 0) + (a.discountPercent || 0) / 40;
    const scoreB = (b.featured ? 2 : 0) + (b.dealRating || 0) + (b.discountPercent || 0) / 40;
    return scoreB - scoreA;
  });

  return { deals: deduped.slice(0, 60), csLookup };
}

function addEpicCatalogDeals(elements, deals, csLookup) {
  const seenEpic = new Set(
    deals.filter((d) => d.store === 'epic').map((d) => normalizeTitle(d.title))
  );

  for (const el of elements) {
    const tp = el.price?.totalPrice;
    if (!tp || tp.discountPrice <= 0 || tp.originalPrice <= tp.discountPrice) continue;
    const norm = normalizeTitle(el.title);
    if (seenEpic.has(norm)) continue;

    const decimals = tp.currencyInfo?.decimals ?? 2;
    const divisor = 10 ** decimals;
    const salePrice = Number((tp.discountPrice / divisor).toFixed(2));
    const normalPrice = Number((tp.originalPrice / divisor).toFixed(2));
    const discountPercent = Math.round(((normalPrice - salePrice) / normalPrice) * 100);
    if (discountPercent < 15) continue;

    seenEpic.add(norm);
    const activeOffer = flattenOffers(el.promotions?.promotionalOffers)[0];
    const cs = csLookup.get(norm);
    const steamAppId = cs?.steamAppID ? String(cs.steamAppID) : null;

    deals.push({
      id: `epic-cat-${el.id}`,
      store: 'epic',
      storeName: 'Epic Games',
      title: el.title,
      salePrice,
      normalPrice,
      discountPercent,
      dealRating: 8.5,
      featured: false,
      url: buildStoreUrl(el, LOCALE),
      image: pickImage(el.keyImages, ['OfferImageWide', 'DieselStoreFrontWide', 'Thumbnail']),
      thumb: pickImage(el.keyImages, ['Thumbnail', 'OfferImageWide']),
      steamAppId,
      steamUrl: steamAppId ? `https://store.steampowered.com/app/${steamAppId}/` : null,
      steamRatingPercent: cs && Number(cs.steamRatingPercent) > 0 ? Number(cs.steamRatingPercent) : null,
      steamRatingText: cs ? translateSteamRating(cs.steamRatingText) : null,
      steamRatingCount: cs && Number(cs.steamRatingCount) > 0 ? Number(cs.steamRatingCount) : null,
      metacritic: cs && Number(cs.metacriticScore) > 0 ? Number(cs.metacriticScore) : null,
      expiresAt: activeOffer?.endDate || null,
    });
  }
}

async function enrichGamesWithSteam(current, history, csLookup) {
  console.log('Enriqueciendo juegos con datos de Steam...');

  // Enriquecer historial (solo busca en Steam si aún no tiene `steam` o si es un juego activo hoy)
  const activeIds = new Set(current.map((c) => c.id));
  for (const game of history) {
    const isActiveToday = activeIds.has(game.id);
    const needsLookup = !game.steam || isActiveToday;
    if (!needsLookup) continue;

    const steamInfo = await fetchSteamInfoByTitle(game.title, csLookup);
    if (steamInfo) {
      game.steam = steamInfo;
      // Si el juego no tenía portada de Epic (ej. historial inicial), aprovechar portada HD de Steam
      if (!game.imageWide && steamInfo.headerImage) {
        game.imageWide = steamInfo.headerImage;
      }
      // Si la descripción original estaba en inglés y Steam trae versión en español, preferirla si es informativa
      if (steamInfo.shortDescription && (!game.description || game.description.length < 40)) {
        game.description = steamInfo.shortDescription;
      }
    }
    await sleep(200);
  }

  // Copiar datos de Steam enriquecidos a los objetos de `current`
  for (const game of current) {
    if (game.isMystery) continue;
    const match = history.find(
      (h) => (game.id && h.id === game.id) || normalizeTitle(h.title) === normalizeTitle(game.title)
    );
    if (match?.steam) {
      game.steam = match.steam;
    }
  }
}

function computeStats(history) {
  const totalUniqueGames = history.length;
  const totalGiveaways = history.reduce((sum, g) => sum + (g.timesFree || g.periods?.length || 1), 0);
  const totalValueUSD = Number(
    history.reduce((sum, g) => sum + (typeof g.originalPrice === 'number' ? g.originalPrice : 0), 0).toFixed(2)
  );
  const repeatedGames = history.filter((g) => (g.timesFree || g.periods?.length || 1) > 1).length;
  return {
    totalUniqueGames,
    totalGiveaways,
    totalValueUSD,
    repeatedGames,
  };
}

async function sendOptionalNotifications(newlyDiscovered) {
  if (!newlyDiscovered.length) return;

  const lines = newlyDiscovered.map((g) => {
    const priceTag = g.originalPrice > 0 ? ` (antes ${g.originalPriceFormatted || `$${g.originalPrice}`})` : '';
    const steamTag = g.steam?.ratingPercent ? ` · Steam ${g.steam.ratingPercent}%` : '';
    const repeatTag = g.isRepeat ? ' [Repetido]' : '';
    return `• ${g.title}${priceTag}${steamTag}${repeatTag}\n  ${g.url}`;
  });

  const title =
    newlyDiscovered.length === 1
      ? `🎮 Gratis en Epic: ${newlyDiscovered[0].title}`
      : `🎮 ${newlyDiscovered.length} juegos gratis en Epic Games`;
  const body = `Ya disponibles para reclamar:\n${lines.join('\n')}`;

  const ntfyTopic = process.env.NTFY_TOPIC?.trim();
  if (ntfyTopic) {
    try {
      const ntfyServer = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/$/, '');
      const headers = {
        Title: title,
        Priority: 'high',
        Tags: 'video_game,gift',
        Click: newlyDiscovered[0].url,
      };
      if (newlyDiscovered[0].imageWide) {
        headers.Attach = newlyDiscovered[0].imageWide;
      }
      const res = await fetch(`${ntfyServer}/${encodeURIComponent(ntfyTopic)}`, {
        method: 'POST',
        headers,
        body,
      });
      console.log(`[ntfy] Status: ${res.status}`);
    } catch (err) {
      console.warn('[ntfy] Error enviando notificación:', err.message);
    }
  }

  const tgToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const tgChat = process.env.TELEGRAM_CHAT_ID?.trim();
  if (tgToken && tgChat) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChat,
          text: `${title}\n\n${body}`,
          disable_web_page_preview: false,
        }),
      });
      console.log(`[telegram] Status: ${res.status}`);
    } catch (err) {
      console.warn('[telegram] Error enviando notificación:', err.message);
    }
  }

  const waPhone = process.env.CALLMEBOT_PHONE?.trim();
  const waKey = process.env.CALLMEBOT_APIKEY?.trim();
  if (waPhone && waKey) {
    try {
      const text = encodeURIComponent(`${title}\n\n${body}`);
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(waPhone)}&text=${text}&apikey=${encodeURIComponent(waKey)}`;
      const res = await fetch(url);
      console.log(`[callmebot] Status: ${res.status}`);
    } catch (err) {
      console.warn('[callmebot] Error enviando WhatsApp:', err.message);
    }
  }
}

async function readExistingData() {
  if (!existsSync(DATA_PATH)) {
    return {
      schemaVersion: 2,
      lastSync: null,
      locale: LOCALE,
      country: COUNTRY,
      current: [],
      upcoming: [],
      deals: [],
      history: [],
      stats: { totalUniqueGames: 0, totalGiveaways: 0, totalValueUSD: 0, repeatedGames: 0 },
    };
  }
  const raw = await readFile(DATA_PATH, 'utf-8');
  return JSON.parse(raw);
}

async function main() {
  console.log(`Consultando Epic Games API (${LOCALE} / ${COUNTRY})...`);
  const response = await fetch(EPIC_API_URL, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Epic Games API respondió HTTP ${response.status}`);
  }

  const payload = await response.json();
  const elements = payload?.data?.Catalog?.searchStore?.elements || [];
  const nowMs = Date.now();

  const current = [];
  const upcoming = [];

  for (const el of elements) {
    const mystery = isMysteryElement(el);
    const activeOffers = flattenOffers(el.promotions?.promotionalOffers);
    const upcomingOffers = flattenOffers(el.promotions?.upcomingPromotionalOffers);

    const activeFree = findFreeOffer(activeOffers, nowMs, 'current');
    if (activeFree) {
      current.push(toGameRecord(el, activeFree, { isMystery: mystery }));
      continue;
    }

    const upcomingFree = findFreeOffer(upcomingOffers, nowMs, 'upcoming');
    if (upcomingFree) {
      upcoming.push(toGameRecord(el, upcomingFree, { isMystery: mystery }));
    }
  }

  for (const el of elements) {
    if (current.some((c) => c.id === el.id) || upcoming.some((u) => u.id === el.id)) continue;
    const price = el.price?.totalPrice;
    const activeOffers = flattenOffers(el.promotions?.promotionalOffers);
    if (price?.discountPrice === 0 && price?.originalPrice > 0 && activeOffers.length > 0) {
      current.push(toGameRecord(el, activeOffers[0], { isMystery: isMysteryElement(el) }));
    }
  }

  current.sort((a, b) => Date.parse(a.endDate) - Date.parse(b.endDate));
  upcoming.sort((a, b) => Date.parse(a.startDate) - Date.parse(b.startDate));

  const existing = await readExistingData();
  const { history, newlyDiscovered } = mergeIntoHistory(existing.history || [], current);

  // Consultar descuentos de Epic Games + Steam
  console.log('Consultando descuentos activos en Epic Games y Steam...');
  const { deals: fetchedDeals, csLookup } = await fetchDeals();
  addEpicCatalogDeals(elements, fetchedDeals, csLookup);

  // Si la consulta de ofertas falló por red, conservar las últimas guardadas
  const deals = fetchedDeals.length > 0 ? fetchedDeals : existing.deals || [];

  // Enriquecer juegos gratis actuales e historial con información oficial de Steam
  await enrichGamesWithSteam(current, history, csLookup);

  const stats = computeStats(history);

  const prevComparable = JSON.stringify({
    current: existing.current,
    upcoming: existing.upcoming,
    deals: existing.deals,
    history: existing.history,
  });
  const nextComparable = JSON.stringify({ current, upcoming, deals, history });
  const contentChanged = prevComparable !== nextComparable;

  const todayUTC = new Date().toISOString().slice(0, 10);
  const lastSyncDate = existing.lastSync ? existing.lastSync.slice(0, 10) : null;
  const shouldWrite = contentChanged || lastSyncDate !== todayUTC || !existsSync(DATA_PATH);

  const nextData = {
    schemaVersion: 2,
    lastSync: new Date().toISOString(),
    locale: LOCALE,
    country: COUNTRY,
    current,
    upcoming,
    deals,
    history,
    stats,
  };

  if (shouldWrite) {
    await mkdir(dirname(DATA_PATH), { recursive: true });
    await writeFile(DATA_PATH, `${JSON.stringify(nextData, null, 2)}\n`, 'utf-8');
    console.log(`Guardado ${DATA_PATH}`);
  } else {
    console.log('Sin cambios desde la última sincronización de hoy.');
  }

  const epicDealsCount = deals.filter((d) => d.store === 'epic').length;
  const steamDealsCount = deals.filter((d) => d.store === 'steam').length;
  const steamMatched = history.filter((h) => h.steam?.appId).length;

  console.log(`Gratis hoy: ${current.map((g) => g.title).join(', ') || 'Ninguno'}`);
  console.log(`Próximos: ${upcoming.map((g) => g.title).join(', ') || 'Ninguno'}`);
  console.log(`Descuentos activos: ${epicDealsCount} en Epic + ${steamDealsCount} en Steam (${deals.length} total)`);
  console.log(`Historial: ${history.length} juegos (${steamMatched} vinculados con Steam · $${stats.totalValueUSD} USD)`);

  if (newlyDiscovered.length > 0) {
    console.log(`¡Nuevos juegos detectados!: ${newlyDiscovered.map((g) => g.title).join(', ')}`);
    await sendOptionalNotifications(newlyDiscovered);
  }
}

main().catch((err) => {
  console.error('Error sincronizando EpicVault:', err);
  process.exit(1);
});
