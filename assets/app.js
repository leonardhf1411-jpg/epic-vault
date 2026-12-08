const STORAGE_KEYS = {
  claimed: 'epicvault_claimed_v1',
  notes: 'epicvault_notes_v1',
  customGames: 'epicvault_custom_games_v1',
};

const state = {
  data: null,
  activeTab: 'today',
  filterStatus: 'all',
  filterYear: 'all',
  sortBy: 'recent',
  searchQuery: '',
  claimed: loadJSON(STORAGE_KEYS.claimed, {}),
  notes: loadJSON(STORAGE_KEYS.notes, {}),
  customGames: loadJSON(STORAGE_KEYS.customGames, []),
  deferredInstallPrompt: null,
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
  renderAll();
}

function formatUSD(amount) {
  const num = Number(amount || 0);
  return `$${num.toFixed(2)}`;
}

function formatShortDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function formatDateTime(iso) {
  if (!iso) return 'Sin sincronizar';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Sin sincronizar';
  return new Intl.DateTimeFormat('es', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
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

function renderCoverMarkup(game, small = false) {
  const src = game.imageWide || game.imageTall;
  if (src) {
    return `<img src="${escapeHTML(safeUrl(src))}" alt="${escapeHTML(game.title)}" loading="lazy" />`;
  }
  return `
    <div class="cover-fallback ${small ? 'sm' : ''}">
      <div class="monogram">${escapeHTML(getMonogram(game.title))}</div>
      ${small ? '' : `<span class="muted">${escapeHTML(game.seller || 'Epic Games')}</span>`}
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

function renderToday() {
  const listEl = document.getElementById('today-list');
  const badgeEl = document.getElementById('today-count-badge');
  const navDot = document.getElementById('nav-dot-today');
  const previewWrap = document.getElementById('today-upcoming-preview');
  const previewCard = document.getElementById('today-upcoming-card');

  const current = state.data?.current || [];
  badgeEl.textContent = String(current.length);

  const hasUnclaimedToday = current.some((g) => !isClaimed(g));
  navDot.classList.toggle('hidden', !hasUnclaimedToday);

  if (!current.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <strong>No hay juegos activos en este momento</strong>
        Pulsa el botón de actualizar arriba o revisa la pestaña de Próximos.
      </div>
    `;
  } else {
    listEl.innerHTML = current
      .map((game) => {
        const claimed = isClaimed(game);
        const key = escapeHTML(gameKey(game));
        const priceHtml =
          game.originalPrice > 0
            ? `<span class="price-pill"><span class="price-old">${escapeHTML(formatUSD(game.originalPrice))}</span><span class="price-free">GRATIS</span></span>`
            : `<span class="price-pill"><span class="price-free">GRATIS</span></span>`;

        return `
          <article class="hero-card ${claimed ? 'claimed' : ''}">
            <div class="card-media" data-open-detail="${key}">
              ${renderCoverMarkup(game)}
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
              <p class="card-desc">${escapeHTML(game.description || 'Disponible gratis por tiempo limitado en Epic Games Store.')}</p>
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

  select.innerHTML = `<option value="all">Todos</option>` +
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
      const hay = `${game.title || ''} ${game.seller || ''} ${state.notes[gameKey(game)] || ''}`.toLowerCase();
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
  const pricedGames = allGames.filter((g) => Number(g.originalPrice || 0) > 0);
  const avgPrice = pricedGames.length ? totalValue / pricedGames.length : 0;
  const totalGiveaways = allGames.reduce((s, g) => s + (g.timesFree || g.periods?.length || 1), 0);
  const repeatedCount = allGames.filter((g) => (g.timesFree || g.periods?.length || 1) > 1).length;
  const pct = totalGames ? Math.round((claimedCount / totalGames) * 100) : 0;

  document.getElementById('stat-saved').textContent = formatUSD(savedValue);
  document.getElementById('stat-saved-sub').textContent = `de ${formatUSD(totalValue)} registrados`;
  document.getElementById('stat-claimed').textContent = `${claimedCount} / ${totalGames}`;
  document.getElementById('stat-rate').textContent = `${pct}% reclamados`;
  document.getElementById('stat-giveaways').textContent = String(totalGiveaways);
  document.getElementById('stat-repeated').textContent = `${repeatedCount} repetidos`;
  document.getElementById('stat-avg').textContent = formatUSD(avgPrice);

  document.getElementById('progress-pct').textContent = `${pct}%`;
  document.getElementById('progress-fill').style.width = `${pct}%`;

  // Gráfica por año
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
    ? `Última actualización automática: ${formatDateTime(state.data.lastSync)} (${state.data.locale || 'es-ES'} / ${state.data.country || 'US'}).`
    : 'Sin conexión inicial con data/games.json.';
}

function findGameByKey(key) {
  const all = [...(state.data?.current || []), ...getCombinedHistory()];
  return all.find((g) => gameKey(g) === key) || null;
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

  content.innerHTML = `
    <div class="detail-cover">${renderCoverMarkup(game)}</div>
    <h3 id="detail-title" class="sheet-title">${escapeHTML(game.title)}</h3>
    <div class="detail-meta-row">
      <span class="mini-tag">${escapeHTML(game.seller || 'Epic Games')}</span>
      ${game.originalPrice > 0 ? `<span class="mini-tag">Valor: ${escapeHTML(formatUSD(game.originalPrice))}</span>` : ''}
      ${periods.length > 1 ? `<span class="mini-tag repeat">Regalado ${periods.length} veces</span>` : ''}
      ${game.isCustom ? '<span class="mini-tag custom">Registro manual</span>' : ''}
    </div>
    <p class="detail-desc">${escapeHTML(game.description || 'Sin descripción disponible.')}</p>

    <div class="timeline-box">
      <h4>Fechas en las que estuvo gratis</h4>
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
    renderHistory();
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
      renderAll();
      showToast('Registro manual eliminado');
    });
  }
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}

function updateCountdowns() {
  document.querySelectorAll('[data-countdown]').forEach((el) => {
    const target = el.getAttribute('data-countdown');
    const prefix = el.getAttribute('data-prefix') || '';
    el.textContent = formatCountdown(target, prefix);
  });
}

function renderAll() {
  const subtitle = document.getElementById('sync-subtitle');
  subtitle.textContent = state.data?.lastSync
    ? `Sync: ${formatDateTime(state.data.lastSync)}`
    : 'Modo sin conexión';

  renderToday();
  renderUpcoming();
  renderHistory();
  renderVault();
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${tabName}`);
  });
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

async function fetchData(bustCache = false) {
  const refreshBtn = document.getElementById('btn-refresh');
  refreshBtn.classList.add('spinning');
  try {
    const url = bustCache ? `./data/games.json?t=${Date.now()}` : './data/games.json';
    const res = await fetch(url, { cache: bustCache ? 'no-store' : 'default' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
    renderAll();
    if (bustCache) showToast('Catálogo actualizado');
  } catch (err) {
    console.error('Error cargando data/games.json:', err);
    showToast('No se pudo actualizar (usando datos locales)');
    if (!state.data) {
      state.data = { current: [], upcoming: [], history: [], lastSync: null };
      renderAll();
    }
  } finally {
    setTimeout(() => refreshBtn.classList.remove('spinning'), 350);
  }
}

function setupEvents() {
  // Bottom nav
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Delegated clicks inside main
  document.getElementById('main-content').addEventListener('click', (e) => {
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

  // Refresh button
  document.getElementById('btn-refresh').addEventListener('click', () => fetchData(true));

  // Search & filters
  const searchInput = document.getElementById('history-search');
  const clearBtn = document.getElementById('btn-clear-search');
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    clearBtn.classList.toggle('hidden', !state.searchQuery);
    renderHistory();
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
    renderAll();
    showToast(`✓ "${title}" guardado en tu historial`);
  });

  // Modal close handlers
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
      renderAll();
      showToast('✓ Respaldo importado correctamente');
    } catch {
      showToast('Archivo de respaldo inválido');
    } finally {
      e.target.value = '';
    }
  });

  // PWA Install Prompt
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

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service Worker no registrado:', err);
    });
  }
}

function setupNativeAndroidHooks() {
  if (window.AndroidBridge) {
    document.querySelector('.install-guide')?.classList.add('hidden');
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

setupEvents();
setupNativeAndroidHooks();
registerServiceWorker();
fetchData(false);
state.countdownTimer = setInterval(updateCountdowns, 1000);
