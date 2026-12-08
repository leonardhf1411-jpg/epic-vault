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

const HEX_HASH_RE = /^[a-f0-9]{32}$/i;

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
      // Refresh metadata with latest Epic info while preserving history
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
        // Update exact endDate in case Epic adjusted it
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
    const repeatTag = g.isRepeat ? ' [Repetido]' : '';
    return `• ${g.title}${priceTag}${repeatTag}\n  ${g.url}`;
  });

  const title =
    newlyDiscovered.length === 1
      ? `🎮 Gratis en Epic: ${newlyDiscovered[0].title}`
      : `🎮 ${newlyDiscovered.length} juegos gratis en Epic Games`;
  const body = `Ya disponibles para reclamar:\n${lines.join('\n')}`;

  // 1. ntfy.sh (push nativo gratis en Android / iOS)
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

  // 2. Telegram Bot (opcional)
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

  // 3. WhatsApp vía CallMeBot (opcional)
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
      schemaVersion: 1,
      lastSync: null,
      locale: LOCALE,
      country: COUNTRY,
      current: [],
      upcoming: [],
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
      'User-Agent': 'EpicVaultTracker/1.0 (Personal Free Games Archive)',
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

  // Fallback: if discountPrice === 0 and not already captured as current (rare edge case)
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
  const stats = computeStats(history);

  const prevContentComparable = JSON.stringify({
    current: existing.current,
    upcoming: existing.upcoming,
    history: existing.history,
  });
  const nextContentComparable = JSON.stringify({ current, upcoming, history });
  const contentChanged = prevContentComparable !== nextContentComparable;

  const todayUTC = new Date().toISOString().slice(0, 10);
  const lastSyncDate = existing.lastSync ? existing.lastSync.slice(0, 10) : null;
  const shouldWrite = contentChanged || lastSyncDate !== todayUTC || !existsSync(DATA_PATH);

  const nextData = {
    schemaVersion: 1,
    lastSync: new Date().toISOString(),
    locale: LOCALE,
    country: COUNTRY,
    current,
    upcoming,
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

  console.log(`Gratis hoy: ${current.map((g) => g.title).join(', ') || 'Ninguno'}`);
  console.log(`Próximos: ${upcoming.map((g) => g.title).join(', ') || 'Ninguno'}`);
  console.log(`Historial acumulado: ${history.length} juegos únicos ($${stats.totalValueUSD} USD)`);

  if (newlyDiscovered.length > 0) {
    console.log(`¡Nuevos juegos detectados!: ${newlyDiscovered.map((g) => g.title).join(', ')}`);
    await sendOptionalNotifications(newlyDiscovered);
  }
}

main().catch((err) => {
  console.error('Error sincronizando Epic Games:', err);
  process.exit(1);
});
