const STORAGE_KEYS = {
  claimed: 'epicvault_claimed_v1',
  notes: 'epicvault_notes_v1',
  customGames: 'epicvault_custom_games_v1',
  cachedData: 'epicvault_cached_data_v2',
};

const DEALS_PAGE_SIZE = 15;

const state = {
  data: loadJSON(STORAGE_KEYS.cachedData, null),
  activeTab: 'today',
  dirtyTabs: new Set(['today', 'deals', 'upcoming', 'history', 'vault']),
  // History filters
  filterStatus: 'all',
  filterYear: 'all',
  sortBy: 'recent',
  searchQuery: '',
  // Deals filters
  dealsStore: 'all',
  dealsFilter: 'all',
  dealsSort: 'featured',
  dealsSearch: '',
  dealsLimit: DEALS_PAGE_SIZE,
  // User local state
  claimed: loadJSON(STORAGE_KEYS.claimed, {}),
  notes: loadJSON(STORAGE_KEYS.notes, {}),
  customGames: loadJSON(STORAGE_KEYS.customGames, []),
  deferredInstallPrompt: null,
  pendingUpdate: null,
  countdownTimer: null,
  toastTimer: null,
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('No se pudo guardar en localStorage:', err);
  }
}

function debounce(fn, wait = 120) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

function escapeHTML(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url) {
  if (!url) return 'https://store.epicgames.com/es-ES/free-games';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    // ignore invalid URL
  }
  return 'https://store.epicgames.com/es-ES/free-games';
}

function gameKey(game) {
  return game.id || `title:${(game.title || '').toLowerCase().trim()}`;
}

function isClaimed(game) {
  return Boolean(state.claimed[gameKey(game)]);
}

function markAllDirty() {
  state.dirtyTabs.add('today');
  state.dirtyTabs.add('deals');
  state.dirtyTabs.add('upcoming');
  state.dirtyTabs.add('history');
  state.dirtyTabs.add('vault');
}

function renderActiveTab(force = false) {
  const tab = state.activeTab;
  if (!force && !state.dirtyTabs.has(tab)) return;
  state.dirtyTabs.delete(tab);

  if (tab === 'today') renderToday();
  else if (tab === 'deals') renderDeals();
  else if (tab === 'upcoming') renderUpcoming();
  else if (tab === 'history') renderHistory();
  else if (tab === 'vault') renderVault();
}

function updateHeaderAndBadges() {
  const subtitle = document.getElementById('sync-subtitle');
  subtitle.textContent = state.data?.lastSync
    ? `Sync: ${formatDateTime(state.data.lastSync)}`
    : 'Actualizando...';

  const current = state.data?.current || [];
  const hasUnclaimedToday = current.some((g) => !isClaimed(g));
  document.getElementById('nav-dot-today')?.classList.toggle('hidden', !hasUnclaimedToday);
}

function toggleClaimed(game) {
  const key = gameKey(game);
  if (state.claimed[key]) {
    delete state.claimed[key];
    showToast(`Quitado de reclamados: ${game.title}`);
  } else {
    state.claimed[key] = new Date().toISOString();
    showToast(`✓ Marcado como reclamado: ${game.title}`);
  }
  saveJSON(STORAGE_KEYS.claimed, state.claimed);
  state.dirtyTabs.add('today');
  state.dirtyTabs.add('history');
  state.dirtyTabs.add('vault');
  updateHeaderAndBadges();
  renderActiveTab(true);
}

function formatUSD(amount) {
  const num = Number(amount || 0);
  return `$${num.toFixed(2)}`;
}

function formatNumber(num) {
  return new Intl.NumberFormat('es').format(Number(num || 0));
}

const shortDateFmt = new Intl.DateTimeFormat('es', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const dateTimeFmt = new Intl.DateTimeFormat('es', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function formatShortDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return shortDateFmt.format(date);
}

function formatDateTime(iso) {
  if (!iso) return 'Sin sincronizar';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Sin sincronizar';
  return dateTimeFmt.format(date);
}

function formatCountdown(targetIso, prefix) {
  if (!targetIso) return '';
  const diff = Date.parse(targetIso) - Date.now();
  if (Number.isNaN(diff)) return '';
  if (diff <= 0) return prefix === 'Termina en' ? 'Finalizado' : '¡Ya disponible!';

  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const pad = (n) => String(n).padStart(2, '0');
  if (days > 0) return `${prefix} ${days}d ${hours}h ${pad(mins)}m`;
  return `${prefix} ${hours}h ${pad(mins)}m ${pad(secs)}s`;
}

function getMonogram(title = '?') {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return title.slice(0, 2).toUpperCase() || 'EG';
}

function renderCoverMarkup(game, small = false, eager = false) {
  const src = game.imageWide || game.image || game.imageTall || game.steam?.headerImage;
  const fallback = game.thumb || game.imageTall || '';
  if (src) {
    const fbAttr = fallback && fallback !== src ? ` data-fallback="${escapeHTML(safeUrl(fallback))}"` : '';
    const loadAttr = eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
    return `<img src="${escapeHTML(safeUrl(src))}"${fbAttr} alt="${escapeHTML(game.title)}" ${loadAttr} decoding="async" />`;
  }
  return `
    <div class="cover-fallback ${small ? 'sm' : ''}">
      <div class="monogram">${escapeHTML(getMonogram(game.title))}</div>
      ${small ? '' : `<span class="muted">${escapeHTML(game.seller || game.storeName || 'Epic Games')}</span>`}
    </div>
  `;
}

function getCombinedHistory() {
  const cloudHistory = (state.data?.history || []).map((g) => ({ ...g, isCustom: false }));
  const custom = (state.customGames || []).map((g) => ({ ...g, isCustom: true }));
  return [...cloudHistory, ...custom];
}

function getActiveIdsSet() {
  const now = Date.now();
  const set = new Set();
  for (const g of state.data?.current || []) {
    const endMs = Date.parse(g.endDate || '');
    if (!Number.isNaN(endMs) && endMs > now) set.add(gameKey(g));
  }
  return set;
}

function renderSteamStrip(steam) {
  if (!steam?.appId) return '';
  const bits = [];
  if (steam.ratingPercent) {
    bits.push(`<strong>★ ${steam.ratingPercent}%</strong> ${escapeHTML(steam.ratingText || 'Steam')}`);
  } else if (steam.recommendations) {
    bits.push(`<strong>★ ${formatNumber(steam.recommendations)}</strong> reseñas`);
  }
  if (steam.metacritic) {
    bits.push(`Metacritic <strong>${steam.metacritic}</strong>`);
  }
  if (steam.price > 0) {
    bits.push(`En Steam: <strong>${escapeHTML(formatUSD(steam.price))}</strong>`);
  }
  return `
    <div class="steam-strip">
      <span>🎮 Steam: ${bits.length ? bits.join(' · ') : 'Disponible en Steam'}</span>
      <a href="${escapeHTML(safeUrl(steam.url))}" target="_blank" rel="noopener noreferrer">Ver en Steam ↗</a>
    </div>
  `;
}

function renderToday() {
  const listEl = document.getElementById('today-list');
  const badgeEl = document.getElementById('today-count-badge');
  const previewWrap = document.getElementById('today-upcoming-preview');
  const previewCard = document.getElementById('today-upcoming-card');
  const dealsPreviewWrap = document.getElementById('today-deals-preview');
  const dealsPreviewList = document.getElementById('today-deals-cards');

  const current = state.data?.current || [];
  badgeEl.textContent = String(current.length);

  if (!current.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <strong>No hay juegos activos en este momento</strong>
        Pulsa el botón de actualizar arriba o revisa la pestaña de Próximos.
      </div>
    `;
  } else {
    listEl.innerHTML = current
      .map((game, idx) => {
        const claimed = isClaimed(game);
        const key = escapeHTML(gameKey(game));
        const desc = game.steam?.shortDescription || game.description || 'Disponible gratis por tiempo limitado en Epic Games Store.';
        const priceHtml =
          game.originalPrice > 0
            ? `<span class="price-pill"><span class="price-old">${escapeHTML(formatUSD(game.originalPrice))}</span><span class="price-free">GRATIS</span></span>`
            : `<span class="price-pill"><span class="price-free">GRATIS</span></span>`;

        return `
          <article class="hero-card ${claimed ? 'claimed' : ''}">
            <div class="card-media" data-open-detail="${key}">
              ${renderCoverMarkup(game, false, idx === 0)}
              <div class="media-badges">
                <span class="badge free">Gratis ahora</span>
                ${claimed ? '<span class="badge claimed-tag">✓ Reclamado</span>' : ''}
              </div>
              <div class="countdown-overlay">
                <span class="countdown-pill" data-countdown="${escapeHTML(game.endDate || '')}" data-prefix="Termina en">
                  ${escapeHTML(formatCountdown(game.endDate, 'Termina en'))}
                </span>
                ${priceHtml}
              </div>
            </div>
            <div class="card-body">
              <h3 class="card-title" data-open-detail="${key}">${escapeHTML(game.title)}</h3>
              <div class="card-meta">${escapeHTML(game.seller || 'Epic Games')} · Hasta ${escapeHTML(formatShortDate(game.endDate))}</div>
              ${renderSteamStrip(game.steam)}
              <p class="card-desc">${escapeHTML(desc)}</p>
              <div class="card-actions">
                <a class="btn-primary" href="${escapeHTML(safeUrl(game.url))}" target="_blank" rel="noopener noreferrer">
                  Reclamar en Epic ↗
                </a>
                <button type="button" class="btn-claim ${claimed ? 'is-claimed' : ''}" data-toggle-claim="${key}">
                  ${claimed ? '✓ En mi biblioteca' : 'Marcar reclamado'}
                </button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  const upcoming = state.data?.upcoming || [];
  if (upcoming.length > 0) {
    const next = upcoming[0];
    previewWrap.classList.remove('hidden');
    previewCard.innerHTML = `
      <div class="preview-card ${next.isMystery ? 'mystery' : ''}" data-goto="upcoming">
        <div class="preview-thumb">${renderCoverMarkup(next, true)}</div>
        <div class="preview-info">
          <strong>${escapeHTML(next.isMystery ? '🎁 ' + next.title : next.title)}</strong>
          <span data-countdown="${escapeHTML(next.startDate || '')}" data-prefix="Disponible en">
            ${escapeHTML(formatCountdown(next.startDate, 'Disponible en'))}
          </span>
        </div>
      </div>
    `;
  } else {
    previewWrap.classList.add('hidden');
  }

  const deals = state.data?.deals || [];
  if (deals.length > 0) {
    const topEpic = deals.find((d) => d.store === 'epic');
    const topSteam = deals.find((d) => d.store === 'steam');
    const picks = [topEpic, topSteam].filter(Boolean);
    dealsPreviewWrap.classList.remove('hidden');
    dealsPreviewList.innerHTML = picks
      .map(
        (d) => `
        <div class="preview-card" data-goto="deals">
          <div class="preview-thumb">${renderCoverMarkup(d, true)}</div>
          <div class="preview-info">
            <strong>${escapeHTML(d.title)}</strong>
            <span>${escapeHTML(d.storeName)} · -${d.discountPercent}% (${escapeHTML(formatUSD(d.normalPrice))} → <strong style="display:inline;color:#34d399">${escapeHTML(formatUSD(d.salePrice))}</strong>)</span>
          </div>
        </div>
      `
      )
      .join('');
  } else {
    dealsPreviewWrap.classList.add('hidden');
  }
}

function renderDeals() {
  const allDeals = state.data?.deals || [];
  const q = state.dealsSearch.trim().toLowerCase();

  let filtered = allDeals.filter((deal) => {
    if (state.dealsStore !== 'all' && deal.store !== state.dealsStore) return false;
    if (q && !(deal.title || '').toLowerCase().includes(q)) return false;

    if (state.dealsFilter === '50' && (deal.discountPercent || 0) < 50) return false;
    if (state.dealsFilter === '75' && (deal.discountPercent || 0) < 75) return false;
    if (state.dealsFilter === 'under10' && Number(deal.salePrice || 999) > 10) return false;
    if (state.dealsFilter === 'toprated' && Number(deal.steamRatingPercent || 0) < 85) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (state.dealsSort === 'discount') {
      return (b.discountPercent || 0) - (a.discountPercent || 0) || (a.salePrice || 0) - (b.salePrice || 0);
    }
    if (state.dealsSort === 'price-asc') {
      return (a.salePrice || 0) - (b.salePrice || 0);
    }
    if (state.dealsSort === 'steam-rating') {
      return (b.steamRatingPercent || 0) - (a.steamRatingPercent || 0) || (b.metacritic || 0) - (a.metacritic || 0);
    }
    const scoreA = (a.featured ? 2 : 0) + (a.dealRating || 0) + (a.discountPercent || 0) / 40;
    const scoreB = (b.featured ? 2 : 0) + (b.dealRating || 0) + (b.discountPercent || 0) / 40;
    return scoreB - scoreA;
  });

  const epicTotal = allDeals.filter((d) => d.store === 'epic').length;
  const steamTotal = allDeals.filter((d) => d.store === 'steam').length;

  document.getElementById('deals-count-badge').textContent = String(filtered.length);
  document.getElementById('deals-summary-line').textContent =
    `${epicTotal} en Epic Games · ${steamTotal} en Steam`;

  const listEl = document.getElementById('deals-list');
  if (!filtered.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <strong>Sin ofertas para este filtro</strong>
        Cambia la tienda o limpia los filtros para ver más descuentos.
      </div>
    `;
    return;
  }

  const visible = filtered.slice(0, state.dealsLimit);
  const remaining = filtered.length - visible.length;

  const cardsHtml = visible
    .map((deal) => {
      const storeClass = deal.store === 'steam' ? 'store-steam' : 'store-epic';
      const metaClass = deal.metacritic >= 75 ? 'meta-high' : 'meta-mid';
      const showSteamBtn = deal.store === 'epic' && deal.steamUrl;

      return `
        <article class="deal-card">
          <div class="deal-media">
            ${renderCoverMarkup(deal)}
            <div class="media-badges">
              <span class="badge ${storeClass}">${escapeHTML(deal.storeName)}</span>
              <span class="badge discount">-${deal.discountPercent}%</span>
            </div>
            ${
              deal.expiresAt
                ? `<div class="countdown-overlay">
                    <span class="countdown-pill" data-countdown="${escapeHTML(deal.expiresAt)}" data-prefix="Termina en">
                      ${escapeHTML(formatCountdown(deal.expiresAt, 'Termina en'))}
                    </span>
                  </div>`
                : ''
            }
          </div>
          <div class="deal-body">
            <div class="deal-head">
              <h3 class="deal-title">${escapeHTML(deal.title)}</h3>
              <div class="deal-prices">
                <span class="old">${escapeHTML(formatUSD(deal.normalPrice))}</span>
                <span class="now">${escapeHTML(formatUSD(deal.salePrice))}</span>
              </div>
            </div>
            <div class="deal-meta-tags">
              ${
                deal.steamRatingPercent
                  ? `<span class="mini-tag steam">★ ${deal.steamRatingPercent}% ${escapeHTML(deal.steamRatingText || 'Steam')}</span>`
                  : ''
              }
              ${
                deal.metacritic
                  ? `<span class="mini-tag ${metaClass}">Metacritic ${deal.metacritic}</span>`
                  : ''
              }
              ${deal.featured ? '<span class="mini-tag live">Destacada</span>' : ''}
            </div>
            <div class="card-actions ${showSteamBtn ? '' : 'single'}">
              <a class="btn-primary" href="${escapeHTML(safeUrl(deal.url))}" target="_blank" rel="noopener noreferrer">
                Ver en ${escapeHTML(deal.storeName)} ↗
              </a>
              ${
                showSteamBtn
                  ? `<a class="btn-secondary" href="${escapeHTML(safeUrl(deal.steamUrl))}" target="_blank" rel="noopener noreferrer">Ficha Steam ↗</a>`
                  : ''
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  const loadMoreHtml =
    remaining > 0
      ? `<button type="button" class="btn-secondary load-more-btn" data-load-more-deals="true">Mostrar más ofertas (${remaining} restantes)</button>`
      : '';

  listEl.innerHTML = cardsHtml + loadMoreHtml;
}

function renderUpcoming() {
  const listEl = document.getElementById('upcoming-list');
  const badgeEl = document.getElementById('upcoming-count-badge');
  const upcoming = state.data?.upcoming || [];
  badgeEl.textContent = String(upcoming.length);

  if (!upcoming.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <strong>Aún no hay próximos juegos anunciados</strong>
        Epic Games suele revelar el próximo regalo cada jueves a las 16:00 UTC.
      </div>
    `;
    return;
  }

  listEl.innerHTML = upcoming
    .map((game) => {
      const mystery = Boolean(game.isMystery);
      const badgeClass = mystery ? 'mystery' : 'upcoming';
      const badgeText = mystery ? '🎁 Juego Misterioso' : 'Próximamente';
      const priceHtml =
        !mystery && game.originalPrice > 0
          ? `<span class="price-pill"><span class="price-old">${escapeHTML(formatUSD(game.originalPrice))}</span><span class="price-free">$0.00</span></span>`
          : '';

      return `
        <article class="hero-card ${mystery ? 'mystery' : ''}">
          <div class="card-media">
            ${renderCoverMarkup(game)}
            <div class="media-badges">
              <span class="badge ${badgeClass}">${badgeText}</span>
            </div>
            <div class="countdown-overlay">
              <span class="countdown-pill" data-countdown="${escapeHTML(game.startDate || '')}" data-prefix="Se desbloquea en">
                ${escapeHTML(formatCountdown(game.startDate, 'Se desbloquea en'))}
              </span>
              ${priceHtml}
            </div>
          </div>
          <div class="card-body">
            <h3 class="card-title">${escapeHTML(game.title)}</h3>
            <div class="card-meta">
              ${escapeHTML(game.seller || 'Epic Games Store')} · Del ${escapeHTML(formatShortDate(game.startDate))} al ${escapeHTML(formatShortDate(game.endDate))}
            </div>
            <p class="card-desc">
              ${escapeHTML(
                mystery
                  ? 'Epic mantiene este título en secreto hasta que se abra la bóveda. Se actualizará automáticamente en cuanto se revele.'
                  : game.description || 'Próximo juego gratuito confirmado en Epic Games Store.'
              )}
            </p>
            <div class="card-actions single">
              <a class="btn-secondary" href="${escapeHTML(safeUrl(game.url))}" target="_blank" rel="noopener noreferrer">
                Ver en Epic Games Store ↗
              </a>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function populateYearFilter(allGames) {
  const select = document.getElementById('history-year');
  const years = new Set();
  for (const g of allGames) {
    const iso = g.lastFreeStart || g.firstFreeStart;
    if (iso) {
      const y = new Date(iso).getFullYear();
      if (!Number.isNaN(y)) years.add(String(y));
    }
  }
  const sortedYears = [...years].sort((a, b) => Number(b) - Number(a));
  const currentValue = state.filterYear;

  select.innerHTML =
    `<option value="all">Todos</option>` +
    sortedYears.map((y) => `<option value="${y}">${y}</option>`).join('');
  select.value = sortedYears.includes(currentValue) ? currentValue : 'all';
  state.filterYear = select.value;
}

function renderHistory() {
  const allGames = getCombinedHistory();
  populateYearFilter(allGames);

  const activeIds = getActiveIdsSet();
  const q = state.searchQuery.trim().toLowerCase();

  let filtered = allGames.filter((game) => {
    if (q) {
      const genresText = (game.steam?.genres || []).join(' ');
      const hay = `${game.title || ''} ${game.seller || ''} ${genresText} ${state.notes[gameKey(game)] || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    const claimed = isClaimed(game);
    if (state.filterStatus === 'claimed' && !claimed) return false;
    if (state.filterStatus === 'unclaimed' && claimed) return false;
    if (state.filterStatus === 'repeated' && (game.timesFree || game.periods?.length || 1) < 2) return false;
    if (state.filterStatus === 'custom' && !game.isCustom) return false;

    if (state.filterYear !== 'all') {
      const gameYears = (game.periods || []).map((p) => String(new Date(p.startDate).getFullYear()));
      if (!gameYears.length && game.lastFreeStart) {
        gameYears.push(String(new Date(game.lastFreeStart).getFullYear()));
      }
      if (!gameYears.includes(state.filterYear)) return false;
    }

    return true;
  });

  filtered.sort((a, b) => {
    if (state.sortBy === 'oldest') {
      return Date.parse(a.lastFreeStart || 0) - Date.parse(b.lastFreeStart || 0);
    }
    if (state.sortBy === 'price-desc') {
      return (b.originalPrice || 0) - (a.originalPrice || 0);
    }
    if (state.sortBy === 'metacritic') {
      return (b.steam?.metacritic || 0) - (a.steam?.metacritic || 0);
    }
    if (state.sortBy === 'title') {
      return (a.title || '').localeCompare(b.title || '', 'es');
    }
    return Date.parse(b.lastFreeStart || 0) - Date.parse(a.lastFreeStart || 0);
  });

  const summaryEl = document.getElementById('history-summary-line');
  summaryEl.textContent = `Mostrando ${filtered.length} de ${allGames.length} juegos registrados`;

  const listEl = document.getElementById('history-list');
  if (!filtered.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <strong>Sin resultados para este filtro</strong>
        Prueba otro término de búsqueda o limpia los filtros activos.
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered
    .map((game) => {
      const key = escapeHTML(gameKey(game));
      const claimed = isClaimed(game);
      const isLive = activeIds.has(gameKey(game));
      const times = game.timesFree || game.periods?.length || 1;
      const dateLabel = game.lastFreeEnd
        ? `${formatShortDate(game.lastFreeStart)} – ${formatShortDate(game.lastFreeEnd)}`
        : formatShortDate(game.lastFreeStart);

      return `
        <article class="history-row ${claimed ? 'claimed' : ''}">
          <div class="history-thumb" data-open-detail="${key}">
            ${renderCoverMarkup(game, true)}
          </div>
          <div class="history-body" data-open-detail="${key}">
            <div class="history-title-line">
              <h3 class="history-title">${escapeHTML(game.title)}</h3>
            </div>
            <div class="history-dates">${escapeHTML(dateLabel)}</div>
            <div class="history-tags">
              ${isLive ? '<span class="mini-tag live">Gratis hoy</span>' : ''}
              ${game.originalPrice > 0 ? `<span class="mini-tag">${escapeHTML(formatUSD(game.originalPrice))}</span>` : ''}
              ${game.steam?.ratingPercent ? `<span class="mini-tag steam">★ ${game.steam.ratingPercent}%</span>` : ''}
              ${game.steam?.metacritic ? `<span class="mini-tag meta-high">MC ${game.steam.metacritic}</span>` : ''}
              ${times > 1 ? `<span class="mini-tag repeat">Regalado ${times}x</span>` : ''}
              ${game.isCustom ? '<span class="mini-tag custom">Manual</span>' : ''}
              ${state.notes[gameKey(game)] ? '<span class="mini-tag">📝 Nota</span>' : ''}
            </div>
          </div>
          <button
            type="button"
            class="quick-check ${claimed ? 'checked' : ''}"
            data-toggle-claim="${key}"
            aria-label="${claimed ? 'Quitar de reclamados' : 'Marcar como reclamado'}"
            title="${claimed ? 'Reclamado' : 'Marcar como reclamado'}"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </button>
        </article>
      `;
    })
    .join('');
}

function renderVault() {
  const allGames = getCombinedHistory();
  const totalGames = allGames.length;
  const claimedGames = allGames.filter((g) => isClaimed(g));
  const claimedCount = claimedGames.length;

  const totalValue = allGames.reduce((s, g) => s + Number(g.originalPrice || 0), 0);
  const savedValue = claimedGames.reduce((s, g) => s + Number(g.originalPrice || 0), 0);
  const totalGiveaways = allGames.reduce((s, g) => s + (g.timesFree || g.periods?.length || 1), 0);
  const repeatedCount = allGames.filter((g) => (g.timesFree || g.periods?.length || 1) > 1).length;
  const pct = totalGames ? Math.round((claimedCount / totalGames) * 100) : 0;

  const deals = state.data?.deals || [];
  const epicDeals = deals.filter((d) => d.store === 'epic').length;
  const steamDeals = deals.filter((d) => d.store === 'steam').length;

  document.getElementById('stat-saved').textContent = formatUSD(savedValue);
  document.getElementById('stat-saved-sub').textContent = `de ${formatUSD(totalValue)} registrados`;
  document.getElementById('stat-claimed').textContent = `${claimedCount} / ${totalGames}`;
  document.getElementById('stat-rate').textContent = `${pct}% reclamados`;
  document.getElementById('stat-giveaways').textContent = String(totalGiveaways);
  document.getElementById('stat-repeated').textContent = `${repeatedCount} repetidos`;
  document.getElementById('stat-deals').textContent = String(deals.length);
  document.getElementById('stat-deals-sub').textContent = `${epicDeals} Epic · ${steamDeals} Steam`;

  document.getElementById('progress-pct').textContent = `${pct}%`;
  document.getElementById('progress-fill').style.width = `${pct}%`;

  const byYear = new Map();
  for (const g of allGames) {
    const iso = g.lastFreeStart || g.firstFreeStart;
    const year = iso ? String(new Date(iso).getFullYear()) : 'Otro';
    const entry = byYear.get(year) || { total: 0, claimed: 0 };
    entry.total += 1;
    if (isClaimed(g)) entry.claimed += 1;
    byYear.set(year, entry);
  }

  const years = [...byYear.entries()].sort((a, b) => Number(b[0]) - Number(a[0]));
  const maxTotal = Math.max(1, ...years.map(([, v]) => v.total));
  const chartEl = document.getElementById('year-chart');

  if (!years.length) {
    chartEl.innerHTML = '<p class="panel-hint">Todavía no hay datos anuales.</p>';
  } else {
    chartEl.innerHTML = years
      .map(([year, v]) => {
        const totalPct = Math.max(8, Math.round((v.total / maxTotal) * 100));
        const claimedPct = v.total ? Math.round((v.claimed / v.total) * 100) : 0;
        return `
          <div class="year-bar-row">
            <strong>${escapeHTML(year)}</strong>
            <div class="year-bar-track">
              <div class="year-bar-total" style="width: ${totalPct}%">
                <div class="year-bar-claimed" style="width: ${claimedPct}%"></div>
              </div>
            </div>
            <span class="year-bar-val">${v.claimed}/${v.total}</span>
          </div>
        `;
      })
      .join('');
  }

  const cloudEl = document.getElementById('cloud-status-detail');
  cloudEl.textContent = state.data?.lastSync
    ? `Última actualización automática: ${formatDateTime(state.data.lastSync)} (Epic + Steam).`
    : 'Sin conexión inicial con data/games.json.';

  syncAndroidNotifPanel();
  syncAndroidUpdatePanel();
}

function syncAndroidUpdatePanel() {
  const panel = document.getElementById('android-update-panel');
  if (!panel || !window.AndroidBridge || typeof window.AndroidBridge.checkForUpdate !== 'function') {
    return;
  }
  panel.classList.remove('hidden');
  const verPill = document.getElementById('app-version-pill');
  if (verPill && typeof window.AndroidBridge.getAppVersion === 'function') {
    verPill.textContent = `v${window.AndroidBridge.getAppVersion()}`;
  }
}

function syncAndroidNotifPanel() {
  const panel = document.getElementById('android-notif-panel');
  if (!panel || !window.AndroidBridge || typeof window.AndroidBridge.isNotificationsEnabled !== 'function') {
    return;
  }
  panel.classList.remove('hidden');
  const enabled = Boolean(window.AndroidBridge.isNotificationsEnabled());
  const toggle = document.getElementById('toggle-android-notifs');
  const label = document.getElementById('notif-status-label');
  if (toggle) toggle.checked = enabled;
  if (label) label.textContent = enabled ? 'Activas' : 'Pausadas';
}

function findGameByKey(key) {
  const all = [...(state.data?.current || []), ...getCombinedHistory()];
  return all.find((g) => gameKey(g) === key) || null;
}

function renderSteamDetailSection(steam) {
  if (!steam?.appId) return '';
  const platforms = [];
  if (steam.platforms?.windows) platforms.push('Windows');
  if (steam.platforms?.mac) platforms.push('Mac');
  if (steam.platforms?.linux) platforms.push('Linux');

  return `
    <div class="steam-detail-card">
      <div class="steam-detail-head">
        <h4>Información en Steam</h4>
        ${
          steam.price > 0
            ? `<span class="mini-tag steam">Hoy en Steam: ${escapeHTML(formatUSD(steam.price))}${steam.discountPercent > 0 ? ` (-${steam.discountPercent}%)` : ''}</span>`
            : ''
        }
      </div>
      <div class="steam-detail-grid">
        ${steam.ratingPercent ? `<span class="mini-tag steam">★ ${steam.ratingPercent}% ${escapeHTML(steam.ratingText || '')}</span>` : ''}
        ${steam.recommendations ? `<span class="mini-tag">${formatNumber(steam.recommendations)} reseñas</span>` : ''}
        ${steam.metacritic ? `<span class="mini-tag meta-high">Metacritic ${steam.metacritic}</span>` : ''}
        ${steam.releaseDate ? `<span class="mini-tag">Lanzamiento: ${escapeHTML(steam.releaseDate)}</span>` : ''}
        ${platforms.length ? `<span class="mini-tag">${escapeHTML(platforms.join(' / '))}</span>` : ''}
        ${steam.controllerSupport ? `<span class="mini-tag">🎮 Mando: ${escapeHTML(steam.controllerSupport)}</span>` : ''}
        ${(steam.genres || []).map((g) => `<span class="mini-tag">${escapeHTML(g)}</span>`).join('')}
      </div>
      <a class="steam-link-btn" href="${escapeHTML(safeUrl(steam.url))}" target="_blank" rel="noopener noreferrer">
        Ver ficha y reseñas en Steam ↗
      </a>
    </div>
  `;
}

function openDetailModal(key) {
  const game = findGameByKey(key);
  if (!game) return;

  const modal = document.getElementById('detail-modal');
  const content = document.getElementById('detail-content');
  const claimed = isClaimed(game);
  const periods =
    Array.isArray(game.periods) && game.periods.length
      ? game.periods
      : [{ startDate: game.startDate || game.lastFreeStart, endDate: game.endDate || game.lastFreeEnd }];
  const currentNote = state.notes[key] || '';
  const desc = game.steam?.shortDescription || game.description || 'Sin descripción disponible.';

  content.innerHTML = `
    <div class="detail-cover">${renderCoverMarkup(game)}</div>
    <h3 id="detail-title" class="sheet-title">${escapeHTML(game.title)}</h3>
    <div class="detail-meta-row">
      <span class="mini-tag">${escapeHTML(game.seller || 'Epic Games')}</span>
      ${game.originalPrice > 0 ? `<span class="mini-tag">Valor: ${escapeHTML(formatUSD(game.originalPrice))}</span>` : ''}
      ${periods.length > 1 ? `<span class="mini-tag repeat">Regalado ${periods.length} veces</span>` : ''}
      ${game.isCustom ? '<span class="mini-tag custom">Registro manual</span>' : ''}
    </div>
    <p class="detail-desc">${escapeHTML(desc)}</p>

    ${renderSteamDetailSection(game.steam)}

    <div class="timeline-box">
      <h4>Fechas gratis en Epic Games</h4>
      <ul class="timeline-list">
        ${periods
          .map(
            (p, idx) => `
            <li>
              <span>${periods.length > 1 ? `#${periods.length - idx} · ` : ''}${escapeHTML(formatShortDate(p.startDate))}</span>
              <span class="muted">${p.endDate ? `hasta ${escapeHTML(formatShortDate(p.endDate))}` : 'Fecha registrada'}</span>
            </li>
          `
          )
          .join('')}
      </ul>
    </div>

    <div class="note-box">
      <label for="detail-note-input">Nota personal</label>
      <textarea id="detail-note-input" rows="2" placeholder="Ej: Ya lo instalé, jugar cooperativo...">${escapeHTML(currentNote)}</textarea>
    </div>

    <div class="card-actions">
      <a class="btn-primary" href="${escapeHTML(safeUrl(game.url))}" target="_blank" rel="noopener noreferrer">
        Abrir en Epic ↗
      </a>
      <button type="button" class="btn-claim ${claimed ? 'is-claimed' : ''}" id="detail-claim-btn">
        ${claimed ? '✓ Reclamado' : 'Marcar reclamado'}
      </button>
    </div>
    ${
      game.isCustom
        ? `<div style="margin-top:10px"><button type="button" class="btn-danger full" id="detail-delete-custom" style="width:100%">Eliminar registro manual</button></div>`
        : ''
    }
  `;

  modal.classList.remove('hidden');

  const noteInput = document.getElementById('detail-note-input');
  noteInput.addEventListener('change', () => {
    const val = noteInput.value.trim();
    if (val) {
      state.notes[key] = val;
    } else {
      delete state.notes[key];
    }
    saveJSON(STORAGE_KEYS.notes, state.notes);
    state.dirtyTabs.add('history');
    if (state.activeTab === 'history') renderHistory();
    showToast('Nota guardada');
  });

  document.getElementById('detail-claim-btn').addEventListener('click', () => {
    toggleClaimed(game);
    openDetailModal(key);
  });

  const delBtn = document.getElementById('detail-delete-custom');
  if (delBtn) {
    delBtn.addEventListener('click', () => {
      state.customGames = state.customGames.filter((g) => gameKey(g) !== key);
      delete state.claimed[key];
      delete state.notes[key];
      saveJSON(STORAGE_KEYS.customGames, state.customGames);
      saveJSON(STORAGE_KEYS.claimed, state.claimed);
      saveJSON(STORAGE_KEYS.notes, state.notes);
      closeModal('detail-modal');
      markAllDirty();
      updateHeaderAndBadges();
      renderActiveTab(true);
      showToast('Registro manual eliminado');
    });
  }
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}

function updateCountdowns() {
  if (document.hidden) return;
  document.querySelectorAll('.tab-view.active [data-countdown]').forEach((el) => {
    const target = el.getAttribute('data-countdown');
    const prefix = el.getAttribute('data-prefix') || '';
    el.textContent = formatCountdown(target, prefix);
  });
}

function switchTab(tabName) {
  if (state.activeTab === tabName) {
    window.scrollTo(0, 0);
    return;
  }
  state.activeTab = tabName;
  document.querySelectorAll('.tab-view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${tabName}`);
  });
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  renderActiveTab(false);
  window.scrollTo(0, 0);
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

async function fetchData(bustCache = false) {
  const refreshBtn = document.getElementById('btn-refresh');
  if (bustCache) refreshBtn.classList.add('spinning');
  try {
    const url = bustCache ? `./data/games.json?t=${Date.now()}` : './data/games.json';
    const res = await fetch(url, { cache: bustCache ? 'no-store' : 'default' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const fresh = await res.json();

    const prevSync = state.data?.lastSync;
    const prevCount = (state.data?.deals?.length || 0) + (state.data?.history?.length || 0);
    const nextCount = (fresh.deals?.length || 0) + (fresh.history?.length || 0);

    state.data = fresh;
    saveJSON(STORAGE_KEYS.cachedData, fresh);

    if (bustCache || !prevSync || prevSync !== fresh.lastSync || prevCount !== nextCount) {
      markAllDirty();
      updateHeaderAndBadges();
      renderActiveTab(true);
    }
    if (bustCache) showToast('Catálogo y ofertas actualizados');
  } catch (err) {
    console.error('Error cargando data/games.json:', err);
    if (bustCache) showToast('No se pudo actualizar (usando caché)');
    if (!state.data) {
      state.data = { current: [], upcoming: [], deals: [], history: [], lastSync: null };
      markAllDirty();
      updateHeaderAndBadges();
      renderActiveTab(true);
    }
  } finally {
    if (bustCache) setTimeout(() => refreshBtn.classList.remove('spinning'), 300);
  }
}

function setupEvents() {
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (img?.tagName !== 'IMG') return;
      const fb = img.dataset.fallback;
      if (fb && img.src !== fb) {
        img.dataset.fallback = '';
        img.src = fb;
      }
    },
    true
  );

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('main-content').addEventListener('click', (e) => {
    const loadMoreBtn = e.target.closest('[data-load-more-deals]');
    if (loadMoreBtn) {
      state.dealsLimit += DEALS_PAGE_SIZE;
      renderDeals();
      return;
    }

    const gotoEl = e.target.closest('[data-goto]');
    if (gotoEl) {
      switchTab(gotoEl.dataset.goto);
      return;
    }

    const claimBtn = e.target.closest('[data-toggle-claim]');
    if (claimBtn) {
      e.stopPropagation();
      const game = findGameByKey(claimBtn.dataset.toggleClaim);
      if (game) toggleClaimed(game);
      return;
    }

    const detailEl = e.target.closest('[data-open-detail]');
    if (detailEl) {
      openDetailModal(detailEl.dataset.openDetail);
    }
  });

  document.getElementById('btn-refresh').addEventListener('click', () => fetchData(true));

  // Deals filters
  document.getElementById('deals-store-segment').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.dealsStore = btn.dataset.store;
    state.dealsLimit = DEALS_PAGE_SIZE;
    document.querySelectorAll('#deals-store-segment .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderDeals();
  });

  const dealsSearchInput = document.getElementById('deals-search');
  const clearDealsBtn = document.getElementById('btn-clear-deals-search');
  const onDealsSearch = debounce(() => {
    state.dealsSearch = dealsSearchInput.value;
    state.dealsLimit = DEALS_PAGE_SIZE;
    renderDeals();
  }, 120);
  dealsSearchInput.addEventListener('input', () => {
    clearDealsBtn.classList.toggle('hidden', !dealsSearchInput.value);
    onDealsSearch();
  });
  clearDealsBtn.addEventListener('click', () => {
    dealsSearchInput.value = '';
    state.dealsSearch = '';
    state.dealsLimit = DEALS_PAGE_SIZE;
    clearDealsBtn.classList.add('hidden');
    renderDeals();
  });

  document.getElementById('deals-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.dealsFilter = chip.dataset.dealFilter;
    state.dealsLimit = DEALS_PAGE_SIZE;
    document.querySelectorAll('#deals-chips .chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderDeals();
  });

  document.getElementById('deals-sort').addEventListener('change', (e) => {
    state.dealsSort = e.target.value;
    state.dealsLimit = DEALS_PAGE_SIZE;
    renderDeals();
  });

  // History search & filters
  const searchInput = document.getElementById('history-search');
  const clearBtn = document.getElementById('btn-clear-search');
  const onHistorySearch = debounce(() => {
    state.searchQuery = searchInput.value;
    renderHistory();
  }, 120);
  searchInput.addEventListener('input', () => {
    clearBtn.classList.toggle('hidden', !searchInput.value);
    onHistorySearch();
  });
  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    clearBtn.classList.add('hidden');
    renderHistory();
  });

  document.getElementById('status-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.filterStatus = chip.dataset.filter;
    document.querySelectorAll('#status-chips .chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderHistory();
  });

  document.getElementById('history-year').addEventListener('change', (e) => {
    state.filterYear = e.target.value;
    renderHistory();
  });

  document.getElementById('history-sort').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    renderHistory();
  });

  // Android native notification controls
  document.getElementById('toggle-android-notifs')?.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    if (window.AndroidBridge?.setNotificationsEnabled) {
      window.AndroidBridge.setNotificationsEnabled(enabled);
      document.getElementById('notif-status-label').textContent = enabled ? 'Activas' : 'Pausadas';
      showToast(enabled ? '🔔 Notificaciones activadas (cada 4h)' : 'Notificaciones pausadas');
    }
  });

  document.getElementById('btn-test-notif')?.addEventListener('click', () => {
    if (window.AndroidBridge?.sendTestNotification) {
      window.AndroidBridge.sendTestNotification();
      showToast('Enviando notificación de prueba...');
    }
  });

  document.getElementById('btn-check-notif')?.addEventListener('click', () => {
    if (window.AndroidBridge?.checkNow) {
      window.AndroidBridge.checkNow();
      showToast('Revisando juegos gratis en segundo plano...');
    }
  });

  // In-app Android APK auto-updater buttons
  document.getElementById('btn-check-update')?.addEventListener('click', () => {
    if (window.AndroidBridge?.checkForUpdate) {
      const statusEl = document.getElementById('update-panel-status');
      if (statusEl) statusEl.textContent = 'Buscando nueva versión en GitHub...';
      window.AndroidBridge.checkForUpdate(true);
    }
  });

  const startApkUpdate = () => {
    if (!state.pendingUpdate?.downloadUrl || !window.AndroidBridge?.downloadAndInstallUpdate) return;
    window.AndroidBridge.downloadAndInstallUpdate(state.pendingUpdate.downloadUrl);
  };
  document.getElementById('btn-banner-update')?.addEventListener('click', startApkUpdate);
  document.getElementById('btn-install-update')?.addEventListener('click', startApkUpdate);

  // Add manual game modal
  document.getElementById('btn-open-add').addEventListener('click', () => {
    const form = document.getElementById('add-game-form');
    form.reset();
    form.elements.startDate.value = new Date().toISOString().slice(0, 10);
    document.getElementById('add-modal').classList.remove('hidden');
  });

  document.getElementById('add-game-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = String(fd.get('title') || '').trim();
    const startDateRaw = String(fd.get('startDate') || '').trim();
    if (!title || !startDateRaw) return;

    const startIso = `${startDateRaw}T16:00:00.000Z`;
    const price = Math.max(0, Number(fd.get('originalPrice') || 0));
    const seller = String(fd.get('seller') || '').trim() || 'Epic Games';
    const url = String(fd.get('url') || '').trim() || 'https://store.epicgames.com/es-ES/free-games';
    const note = String(fd.get('note') || '').trim();
    const claimed = fd.get('claimed') === 'on';

    const id = `custom-${Date.now()}`;
    const entry = {
      id,
      title,
      description: note || 'Juego registrado manualmente en tu historial personal.',
      seller,
      offerType: 'BASE_GAME',
      url,
      imageWide: null,
      imageTall: null,
      originalPrice: Number(price.toFixed(2)),
      originalPriceFormatted: price > 0 ? `$${price.toFixed(2)}` : null,
      currency: 'USD',
      firstFreeStart: startIso,
      lastFreeStart: startIso,
      lastFreeEnd: null,
      timesFree: 1,
      periods: [{ startDate: startIso, endDate: null }],
    };

    state.customGames.unshift(entry);
    saveJSON(STORAGE_KEYS.customGames, state.customGames);

    if (claimed) {
      state.claimed[id] = new Date().toISOString();
      saveJSON(STORAGE_KEYS.claimed, state.claimed);
    }
    if (note) {
      state.notes[id] = note;
      saveJSON(STORAGE_KEYS.notes, state.notes);
    }

    closeModal('add-modal');
    markAllDirty();
    updateHeaderAndBadges();
    renderActiveTab(true);
    showToast(`✓ "${title}" guardado en tu historial`);
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  // Export & Import personal backup
  document.getElementById('btn-export').addEventListener('click', () => {
    const payload = {
      app: 'EpicVault',
      exportedAt: new Date().toISOString(),
      claimed: state.claimed,
      notes: state.notes,
      customGames: state.customGames,
    };
    const jsonText = JSON.stringify(payload, null, 2);
    const filename = `epicvault-respaldo-${new Date().toISOString().slice(0, 10)}.json`;

    if (window.AndroidBridge && typeof window.AndroidBridge.shareBackup === 'function') {
      window.AndroidBridge.shareBackup(filename, jsonText);
      showToast('Elige dónde guardar tu respaldo');
      return;
    }

    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Respaldo descargado');
  });

  document.getElementById('input-import').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.claimed && typeof parsed.claimed === 'object') {
        state.claimed = { ...state.claimed, ...parsed.claimed };
        saveJSON(STORAGE_KEYS.claimed, state.claimed);
      }
      if (parsed.notes && typeof parsed.notes === 'object') {
        state.notes = { ...state.notes, ...parsed.notes };
        saveJSON(STORAGE_KEYS.notes, state.notes);
      }
      if (Array.isArray(parsed.customGames)) {
        const existingIds = new Set(state.customGames.map((g) => g.id));
        for (const item of parsed.customGames) {
          if (item?.id && item?.title && !existingIds.has(item.id)) {
            state.customGames.push(item);
          }
        }
        saveJSON(STORAGE_KEYS.customGames, state.customGames);
      }
      markAllDirty();
      updateHeaderAndBadges();
      renderActiveTab(true);
      showToast('✓ Respaldo importado correctamente');
    } catch {
      showToast('Archivo de respaldo inválido');
    } finally {
      e.target.value = '';
    }
  });

  const installBtn = document.getElementById('btn-install');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    installBtn.classList.remove('hidden');
  });

  installBtn.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const { outcome } = await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    installBtn.classList.add('hidden');
    if (outcome === 'accepted') showToast('¡EpicVault instalada!');
  });
}

function setupNativeAndroidHooks() {
  if (window.AndroidBridge) {
    document.querySelector('.install-guide')?.classList.add('hidden');
    syncAndroidNotifPanel();
    syncAndroidUpdatePanel();

    window.__onAppUpdateInfo = (info) => {
      const banner = document.getElementById('update-banner');
      const statusEl = document.getElementById('update-panel-status');
      const installBtn = document.getElementById('btn-install-update');

      if (!info?.ok) {
        if (info?.userInitiated) {
          if (statusEl) statusEl.textContent = 'No se pudo comprobar actualizaciones (revisa tu internet).';
          showToast('Error al buscar actualización');
        }
        return;
      }

      if (info.hasUpdate) {
        state.pendingUpdate = info;
        const sizeMb = info.sizeBytes ? ` · ${(info.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : '';
        const titleEl = document.getElementById('update-banner-title');
        const subEl = document.getElementById('update-banner-sub');
        if (titleEl) titleEl.textContent = `🚀 Nueva versión v${info.latestVersion} disponible`;
        if (subEl) subEl.textContent = `Actual: v${info.currentVersion}${sizeMb} · Se actualiza sin perder datos`;
        banner?.classList.remove('hidden');
        installBtn?.classList.remove('hidden');
        if (statusEl) {
          statusEl.textContent = `Nueva versión v${info.latestVersion} lista para instalar encima de v${info.currentVersion}.`;
        }
        if (info.userInitiated) showToast(`¡Versión v${info.latestVersion} disponible!`);
      } else {
        banner?.classList.add('hidden');
        installBtn?.classList.add('hidden');
        if (statusEl) {
          statusEl.textContent = `Ya tienes la versión más reciente instalada (v${info.currentVersion}) ✓`;
        }
        if (info.userInitiated) showToast(`Ya estás en la última versión (v${info.currentVersion}) ✓`);
      }
    };

    window.__onUpdateProgress = (percent, status) => {
      const banner = document.getElementById('update-banner');
      const wrap = document.getElementById('update-progress-wrap');
      const fill = document.getElementById('update-progress-fill');
      const label = document.getElementById('update-progress-label');
      const bannerBtn = document.getElementById('btn-banner-update');
      const panelBtn = document.getElementById('btn-install-update');

      banner?.classList.remove('hidden');
      wrap?.classList.remove('hidden');

      if (status === 'downloading') {
        if (fill) fill.style.width = `${percent}%`;
        if (label) label.textContent = `Descargando actualización... ${percent}%`;
        if (bannerBtn) {
          bannerBtn.disabled = true;
          bannerBtn.textContent = `${percent}%`;
        }
        if (panelBtn) panelBtn.disabled = true;
      } else if (status === 'installing') {
        if (fill) fill.style.width = '100%';
        if (label) label.textContent = 'Abriendo instalador de Android...';
        if (bannerBtn) {
          bannerBtn.disabled = false;
          bannerBtn.textContent = 'Instalar';
        }
        if (panelBtn) panelBtn.disabled = false;
      } else {
        wrap?.classList.add('hidden');
        if (bannerBtn) {
          bannerBtn.disabled = false;
          bannerBtn.textContent = 'Reintentar';
        }
        if (panelBtn) panelBtn.disabled = false;
      }
    };

    // Comprobar actualizaciones silenciosamente poco después de abrir el APK
    if (typeof window.AndroidBridge.checkForUpdate === 'function') {
      setTimeout(() => window.AndroidBridge.checkForUpdate(false), 1500);
    }
  }
  window.__epicVaultHandleBack = () => {
    const detailOpen = !document.getElementById('detail-modal')?.classList.contains('hidden');
    if (detailOpen) {
      closeModal('detail-modal');
      return true;
    }
    const addOpen = !document.getElementById('add-modal')?.classList.contains('hidden');
    if (addOpen) {
      closeModal('add-modal');
      return true;
    }
    if (state.activeTab !== 'today') {
      switchTab('today');
      return true;
    }
    return false;
  };
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service Worker no registrado:', err);
    });
  }
}

setupEvents();
setupNativeAndroidHooks();
registerServiceWorker();

// Pintado instantáneo desde caché local si existe (cero espera de red al abrir!)
if (state.data) {
  updateHeaderAndBadges();
  renderActiveTab(true);
}
fetchData(false);
state.countdownTimer = setInterval(updateCountdowns, 1000);
