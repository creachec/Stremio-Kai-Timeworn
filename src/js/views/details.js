// Detalhes: informações à esquerda; à direita, episódios (séries) ou fontes (streams).
import { h, clear, loadVisibleImages } from '../lib/dom.js';
import * as nav from '../lib/nav.js';
import * as addons from '../api/addons.js';
import * as stremio from '../api/stremio.js';
import * as server from '../api/server.js';
import * as hero from '../api/hero.js';
import * as store from '../lib/store.js';
import { fixSymbols } from '../lib/glyphs.js';
import { toast, spinnerLine, menu, fmtTime } from '../ui.js';
import * as router from '../router.js';
import { openPlayer } from './player.js';
import * as extras from '../api/extras.js';
import { smallThumb } from '../lib/img.js';
import { isAnime } from '../api/skip.js';
import { t } from '../lib/i18n.js';

export function openDetails(type, id, opts) {
  router.push(DetailsView(type, id, opts || {}));
}

export function sortedVideos(meta) {
  return (meta.videos || [])
    .filter((v) => v && v.id)
    .slice()
    .sort((a, b) => {
      const sa = a.season === 0 ? 9999 : a.season || 0;
      const sb = b.season === 0 ? 9999 : b.season || 0;
      return sa - sb || (a.episode || 0) - (b.episode || 0);
    });
}

function DetailsView(type, id, opts) {
  const el = h('div.view');
  const bg = h('img.details-bg', { alt: '' });
  const info = h('div.details-info', null, spinnerLine(t('Carregando...')));
  const panel = h('div.details-panel');
  el.appendChild(bg);
  el.appendChild(h('div.details-shade'));
  el.appendChild(info);
  el.appendChild(panel);

  let meta = null;
  let mode = 'none';
  let season = null;
  let streamsVideo = null;
  let stopMeasuring = null;
  let playingHash = ''; // torrent que o player abriu: a medição não pode encerrá-lo
  let alive = true;
  let watchBtn = null;
  let libBtn = null;
  let tmdbInfo = null;

  const isSeries = () => meta && sortedVideos(meta).length > 0 && meta.type !== 'movie';

  function movieVideoId() {
    return (meta.behaviorHints && meta.behaviorHints.defaultVideoId) || meta.id;
  }

  function nextUpVideo() {
    const vids = sortedVideos(meta);
    const li = stremio.libraryItem(meta.id);
    if (li && li.state && li.state.video_id) {
      const i = vids.findIndex((v) => v.id === li.state.video_id);
      if (i >= 0) return vids[i];
    }
    return vids.filter((v) => v.season !== 0)[0] || vids[0];
  }

  function renderInfo() {
    clear(info);
    const logo = h('img.details-logo', { alt: '' });
    const title = h('div.details-title', { text: meta.name });
    title.style.display = 'none';
    logo.onerror = () => {
      logo.style.display = 'none';
      title.style.display = '';
    };
    logo.src = meta.logo || hero.logo(meta.id);
    const parts = [];
    if (meta.releaseInfo || meta.year) parts.push(meta.releaseInfo || meta.year);
    if (meta.runtime) parts.push(meta.runtime);
    if (isSeries()) {
      const seasons = uniqueSeasons().filter((s) => s !== 0);
      if (seasons.length) parts.push(t(seasons.length > 1 ? '{n} temporadas' : '{n} temporada', { n: seasons.length }));
    }
    const metaLine = h('div.details-meta', { text: parts.join('  ·  ') });
    const ratingsEl = h('div.ratings');
    renderRatings(ratingsEl, meta.imdbRating ? [{ cls: 'imdb', label: 'IMDb', value: String(meta.imdbRating) }] : []);
    const genres = h(
      'div.details-genres',
      null,
      (meta.genres || meta.genre || []).slice(0, 5).map((g) => h('span', { text: g }))
    );
    const desc = h('div.details-desc', { text: meta.description || '' });
    const cast = (meta.cast || []).slice(0, 5);
    const director = (meta.director || []).slice(0, 2);
    // Texto vindo do addon entra como texto, nunca como HTML (um addon malicioso não injeta código).
    const castLine = h('div.details-cast', null, [
      director.length ? h('b', { text: t('Direção: ') }) : null,
      director.length ? director.join(', ') + '   ' : null,
      cast.length ? h('b', { text: t('Elenco: ') }) : null,
      cast.length ? cast.join(', ') : null,
    ]);

    watchBtn = h('div.btn.primary', { focusable: true, 'data-autofocus': '', onSelect: onWatch });
    libBtn = h('div.btn', { focusable: true, onSelect: toggleLibrary });
    updateButtons();
    info.appendChild(logo);
    info.appendChild(title);
    info.appendChild(metaLine);
    info.appendChild(ratingsEl);
    info.appendChild(genres);
    info.appendChild(desc);
    info.appendChild(castLine);
    info.appendChild(h('div.details-buttons', { 'data-group': '' }, [watchBtn, libBtn]));
    loadExtras({ logo: logo, title: title, desc: desc, castLine: castLine, ratingsEl: ratingsEl });
  }

  function renderRatings(el, list) {
    clear(el);
    list.forEach((r) => el.appendChild(h('span.rating', { cls: r.cls }, [h('b', { text: r.label }), r.value])));
    el.style.display = list.length ? '' : 'none';
  }

  // Notas extras e dados em PT-BR (TMDB/MDBList opcionais, AniList sem chave).
  function loadExtras(ui) {
    extras
      .ratings(meta, isAnime(meta))
      .then((list) => alive && renderRatings(ui.ratingsEl, list))
      .catch(() => {});
    if (!extras.hasTmdb()) return;
    extras
      .localized(meta)
      .then((loc) => {
        if (!alive || !loc) return;
        tmdbInfo = loc;
        if (loc.overview) ui.desc.textContent = loc.overview;
        if (loc.title) ui.title.textContent = loc.title;
        if (loc.logo) {
          ui.logo.style.display = '';
          ui.title.style.display = 'none';
          ui.logo.src = loc.logo;
        }
        if (loc.cast.length) {
          const row = h(
            'div.cast-row',
            null,
            loc.cast.slice(0, 7).map((c) =>
              h('div.cast', null, [
                h('div.ph', null, c.photo ? h('img', { src: c.photo, alt: '' }) : null),
                h('div.nm', { text: c.name }),
                h('div.ch', { text: c.character }),
              ])
            )
          );
          ui.castLine.parentNode.replaceChild(row, ui.castLine);
        }
        if (mode === 'episodes') localizeEpisodes();
      })
      .catch(() => {});
  }

  // Troca títulos/sinopses dos episódios visíveis pelos do TMDB em PT-BR.
  function localizeEpisodes() {
    if (!tmdbInfo || tmdbInfo.tmdbType !== 'tv' || season === null) return;
    const forSeason = season;
    extras
      .seasonPt(tmdbInfo.tmdbId, season)
      .then((map) => {
        if (!alive || mode !== 'episodes' || forSeason !== season) return;
        Array.prototype.forEach.call(panel.querySelectorAll('.episode'), (row) => {
          const ep = map[row.__episode];
          if (!ep) return;
          if (ep.name) row.querySelector('.ep-title').textContent = row.__episode + '. ' + ep.name;
          if (ep.overview) row.querySelector('.ep-desc').textContent = ep.overview;
        });
      })
      .catch(() => {});
  }

  function updateButtons() {
    const li = stremio.libraryItem(meta.id);
    let label = t('Assistir');
    if (li && li.state && li.state.timeOffset > 0) {
      const ep = isSeries() ? sortedVideos(meta).find((v) => v.id === li.state.video_id) : null;
      label = t('Continuar') + (ep ? ' T' + ep.season + 'E' + ep.episode : '');
    }
    watchBtn.innerHTML = '<span class="ico">▶</span>' + label;
    libBtn.innerHTML = stremio.isInLibrary(meta.id) ? '<span class="ico">✓</span>' + t('Na biblioteca') : '<span class="ico">＋</span>' + t('Biblioteca');
  }

  function onWatch() {
    if (isSeries()) {
      const v = nextUpVideo();
      if (v) showStreams(v, true);
    } else {
      showStreams({ id: movieVideoId(), title: meta.name }, true);
    }
  }

  function toggleLibrary() {
    const inLib = stremio.isInLibrary(meta.id);
    stremio.setInLibrary(meta, !inLib).then(() => {
      updateButtons();
      toast(inLib ? t('Removido da biblioteca') : t('Adicionado à biblioteca'));
    });
  }

  function uniqueSeasons() {
    const out = [];
    sortedVideos(meta).forEach((v) => {
      const s = v.season || 0;
      if (out.indexOf(s) < 0) out.push(s);
    });
    return out;
  }

  // ---------- Episódios ----------
  function showEpisodes(focusVideoId) {
    mode = 'episodes';
    clear(panel);
    const seasons = uniqueSeasons();
    if (season === null) {
      const nu = nextUpVideo();
      season = nu ? nu.season || 0 : seasons[0];
    }
    panel.appendChild(h('div.panel-head', null, h('h2', { text: t('Episódios') })));
    const chips = h(
      'div.seasons',
      { 'data-scroll-x': '', 'data-group': '', 'data-pad': '60' },
      seasons.map((s) =>
        h('div.chip', {
          focusable: true,
          cls: s === season ? 'active' : '',
          text: s === 0 ? t('Especiais') : t('Temporada {n}', { n: s }),
          onSelect: () => {
            season = s;
            showEpisodes();
            const first = panel.querySelector('.episode');
            if (first) nav.focus(first);
          },
        })
      )
    );
    panel.appendChild(chips);
    const list = h('div.list', { 'data-scroll-y': '', 'data-pad-y': '120', 'data-group': '', 'data-vertical': '' });
    list.style.top = '190px';
    const li = stremio.libraryItem(meta.id);
    let focusEl = null;
    sortedVideos(meta)
      .filter((v) => (v.season || 0) === season)
      .forEach((v) => {
        const thumb = h('div.thumb');
        if (v.thumbnail) {
          const im = h('img', { alt: '' });
          im.setAttribute('data-lazy', smallThumb(v.thumbnail));
          im.onerror = () => (im.style.display = 'none');
          thumb.appendChild(im);
        }
        let sub = t('Episódio {n}', { n: v.episode || '?' });
        if (v.released) sub += ' · ' + formatDate(v.released);
        const inProgress = li && li.state && li.state.video_id === v.id && li.state.timeOffset > 0;
        if (inProgress) sub += ' · ' + t('parou em {time}', { time: fmtTime(li.state.timeOffset / 1000) });
        const row = h('div.episode', { focusable: true, onSelect: () => showStreams(v, true) }, [
          thumb,
          h('div.ep-info', null, [
            h('div.ep-title', { text: (v.episode ? v.episode + '. ' : '') + (v.name || v.title || t('Episódio')) }),
            h('div.ep-sub', { text: sub }),
            h('div.ep-desc', { text: v.overview || v.description || '' }),
          ]),
        ]);
        row.__episode = v.episode;
        if (v.id === focusVideoId || (!focusVideoId && inProgress)) focusEl = row;
        list.appendChild(row);
      });
    panel.appendChild(list);
    // Ao entrar na lista, cai no episódio em andamento (ou no primeiro), não no mais próximo.
    list.__last = focusEl || list.firstChild;
    localizeEpisodes();
    loadVisibleImages(panel, 300);
    if (focusEl && focusVideoId) setTimeout(() => nav.focus(focusEl), 0);
  }

  // ---------- Fontes (como no Kai do PC: filtro por addon, debrid primeiro) ----------
  function addonRank(a) {
    const n = (a.manifest.name || '') + ' ' + a.transportUrl;
    if (/realdebrid|alldebrid|premiumize|debridlink|torbox|easydebrid|offcloud|\bRD\b/i.test(n)) return 0;
    if (/torrentio/i.test(n)) return 1;
    return 2;
  }

  function runtimeMinutes() {
    const r = String(meta.runtime || '');
    const hMatch = r.match(/(\d+)\s*h/i);
    const mMatch = r.match(/(\d+)\s*min/i);
    const mins = (hMatch ? parseInt(hMatch[1], 10) * 60 : 0) + (mMatch ? parseInt(mMatch[1], 10) : 0);
    return mins || (isSeries() ? 45 : 110);
  }

  function streamText(s) {
    return (s.name || '') + ' ' + (s.title || s.description || '');
  }

  // Taxa estimada do arquivo (tamanho ÷ duração), em Mbps. 0 se o addon não informa o tamanho.
  function streamMbps(s) {
    const m = streamText(s).match(/(\d+(?:[.,]\d+)?)\s*(GB|MB)\b/i);
    if (!m) return 0;
    const mb = parseFloat(m[1].replace(',', '.')) * (m[2].toUpperCase() === 'GB' ? 1024 : 1);
    return (mb * 8) / (runtimeMinutes() * 60);
  }

  // Seeds informados pelo addon (Torrentio: "👤 123"). -1 se não informa.
  function streamSeeds(s) {
    const m = streamText(s).match(/👤\s*(\d+)/) || streamText(s).match(/seed(?:s|ers)?\W{0,3}(\d+)/i);
    return m ? parseInt(m[1], 10) : -1;
  }

  // Quão fluida a fonte deve tocar: links diretos primeiro; torrents por seeds ÷ taxa que o vídeo precisa
  // (muitos seeds num arquivo leve = melhor; um 4K de 20 GB precisa de muito mais gente enviando).
  function fluency(s) {
    if (!server.needsServer(s)) return Infinity;
    const seeds = streamSeeds(s);
    if (seeds < 0) return -1;
    return seeds / Math.max(streamMbps(s) || 8, 2);
  }

  function sortByFluency(streams) {
    return streams
      .map((s, i) => ({ s: s, i: i, f: fluency(s) }))
      .sort((a, b) => b.f - a.f || a.i - b.i)
      .map((x) => x.s);
  }

  // Estimativa da taxa do arquivo (tamanho ÷ duração): avisa o que pesa no Wi-Fi da TV (~34 Mbps medidos).
  function streamBadges(s) {
    const text = streamText(s);
    const out = [];
    if (/2160p|\b4k\b|uhd/i.test(text)) out.push({ t: '4K' });
    if (/dolby.?vision|\bdovi\b|\bdv\b/i.test(text)) out.push({ t: 'Dolby Vision', warn: true });
    else if (/hdr/i.test(text)) out.push({ t: 'HDR' });
    if (/remux/i.test(text)) out.push({ t: 'REMUX', warn: true });
    const mbps = Math.round(streamMbps(s));
    if (mbps > 0) out.push({ t: '~' + mbps + ' Mbps', warn: mbps > 30 });
    return out;
  }

  function showStreams(video, focusFirst) {
    mode = 'streams';
    streamsVideo = video;
    clear(panel);
    const head = isSeries() ? 'T' + video.season + 'E' + video.episode + ' · ' + (video.name || video.title || '') : t('Fontes');
    const filterBtn = h('div.btn.small', { focusable: true, text: t('Todos') + ' ›', onSelect: () => filterMenu() });
    const speedBtn = h('div.btn.small', { focusable: true, text: '⚡ ' + t('Medir velocidade'), onSelect: () => measureSpeeds() });
    panel.appendChild(h('div.panel-head.stacked', { 'data-group': '' }, [h('h2', { text: head }), speedBtn, filterBtn]));
    const sub = h('div.panel-sub');
    const barFill = h('i');
    panel.appendChild(sub);
    panel.appendChild(h('div.load-bar', null, barFill));
    const list = h('div.list', { 'data-scroll-y': '', 'data-pad-y': '120', 'data-group': '', 'data-vertical': '' });
    list.style.top = '242px';
    panel.appendChild(list);
    const srcs = addons
      .withResource('stream', meta.type, video.id)
      .map((a, i) => ({ a: a, i: i }))
      .sort((x, y) => addonRank(x.a) - addonRank(y.a) || x.i - y.i)
      .map((x) => x.a);
    if (!srcs.length) {
      list.appendChild(h('div.loading-line', { text: t('Nenhum addon de streams instalado (ex.: Torrentio). Instale pela sua conta Stremio.') }));
      return;
    }
    // Um grupo por addon, já na ordem de prioridade; os streams entram no grupo certo ao chegar.
    const groups = srcs.map((a) => {
      const el = h('div.stream-group');
      list.appendChild(el);
      return { addon: a, el: el, count: 0, done: false };
    });
    const loadingLine = spinnerLine(t('Buscando fontes nos addons...'));
    list.appendChild(loadingLine);
    let filter = 'all';
    let pendingCount = srcs.length;
    const all = [];
    let autoFocused = null;
    let serverOk = server.isAvailable();

    function status() {
      if (measuring) return; // a barra mostra o progresso da medição
      const srv = serverOk ? t('Servidor do PC conectado') : t('Servidor do PC não conectado: só links diretos');
      sub.textContent = srv + (pendingCount > 0 ? '  ·  ' + t('{n} addon(s) ainda carregando', { n: pendingCount }) : '  ·  ' + t('{n} fontes', { n: all.length }));
      barFill.style.width = Math.round(((srcs.length - pendingCount) / srcs.length) * 100) + '%';
      const g = groups.find((x) => x.addon.transportUrl === filter);
      filterBtn.textContent = (g ? g.addon.manifest.name : t('Todos')) + ' ›';
    }

    function firstVisibleItem() {
      const items = list.querySelectorAll('.stream');
      for (let i = 0; i < items.length; i++) if (items[i].offsetParent !== null && !items[i].classList.contains('disabled')) return items[i];
      return null;
    }

    function applyFilter() {
      groups.forEach((g) => (g.el.style.display = filter === 'all' || filter === g.addon.transportUrl ? '' : 'none'));
      list.scrollTop = 0;
      status();
      const first = firstVisibleItem();
      if (first) nav.focus(first);
    }

    function filterMenu() {
      const opts = [{ label: t('Todos'), sub: t('{n} fontes', { n: all.length }), value: 'all', checked: filter === 'all' }].concat(
        groups.map((g) => ({
          label: g.addon.manifest.name || g.addon.manifest.id,
          sub: g.done ? t('{n} fontes', { n: g.count }) : t('carregando...'),
          value: g.addon.transportUrl,
          checked: filter === g.addon.transportUrl,
        }))
      );
      menu(t('Mostrar fontes de'), opts, {
        onPick: (v) => {
          filter = v;
          applyFilter();
        },
      });
    }

    // ---------- Medir velocidade ----------
    // O PC mede a velocidade real das fontes torrent mais promissoras, UMA de cada vez, por até ~18 s.
    // Um torrent tenta conexões novas sem parar (a maioria das pessoas não responde); vários juntos passam do
    // que a tabela de conexões (NAT) do modem/operadora aguenta e, com a rede travada, nenhuma fonte consegue
    // pessoas. Uma por vez fica igual a assistir.
    const MEASURE_PARALLEL = 1;
    const MEASURE_MAX = 10;
    const MEASURE_MS = 18000;
    // Uma fonte boa pode levar ~10 s para achar a primeira pessoa (trackers + metadados): antes disso não é morta.
    const DEAD_MS = 18000;
    const MAX_ITEM_MS = MEASURE_MS + 3000; // pior caso de uma fonte (tempo de medir + última leitura)
    let measuring = false;
    let stopRequested = false;
    stopMeasuring = () => measuring && measureSpeeds();
    const run = { total: 0, done: 0, spent: 0, inflight: [], queue: [], shownSecs: Infinity, timer: null };

    // ---------- Velocidades medidas (guardadas por 3 dias, sobrevivem a reiniciar a TV) ----------
    // A primeira versão guardava o pico, bem acima do que a fonte sustenta.
    const SPEED_KEY = 'speedCache2';
    store.set('speedCache', null);
    const SPEED_TTL = 3 * 24 * 3600 * 1000;

    function loadSpeeds() {
      const now = Date.now();
      const raw = store.get(SPEED_KEY, {}) || {};
      const out = {};
      Object.keys(raw).forEach((k) => {
        if (raw[k] && now - raw[k].at < SPEED_TTL) out[k] = raw[k];
      });
      return out;
    }

    const CACHED_SPEED = 1e9; // ordena "já no PC" acima de qualquer velocidade medida

    function saveSpeed(s, r) {
      const key = server.streamKey(s);
      if (!key) return;
      const cache = loadSpeeds();
      cache[key] = { s: r.speed, at: Date.now(), cached: !!r.cached };
      // Limita o tamanho (localStorage da TV é pequeno): fica com as 400 mais recentes.
      const keys = Object.keys(cache).sort((a, b) => cache[b].at - cache[a].at);
      keys.slice(400).forEach((k) => delete cache[k]);
      store.set(SPEED_KEY, cache);
    }

    function ago(ms) {
      const m = Math.round(ms / 60000);
      if (m < 60) return t('há {n} min', { n: Math.max(1, m) });
      const hrs = Math.round(m / 60);
      if (hrs < 24) return t('há {n} h', { n: hrs });
      return t('há {n} d', { n: Math.round(hrs / 24) });
    }

    // Aplica as medições guardadas às fontes que acabaram de chegar e reordena.
    function applySavedSpeeds(items) {
      const cache = loadSpeeds();
      let any = false;
      items.forEach((el) => {
        const c = cache[server.streamKey(el.__stream)];
        if (!c) return;
        el.__speed = c.cached ? CACHED_SPEED : c.s;
        speedTag(el, el.__stream, { speed: c.s, cached: c.cached }, ago(Date.now() - c.at));
        any = true;
      });
      if (any) reorderByMeasured();
    }

    // Lê o arquivo do começo, em pedaços seguidos, como o player faz: mede o que a fonte sustenta, e o começo
    // já fica no PC para quando esta fonte for escolhida.
    const PULL_BYTES = 4 * 1024 * 1024;
    function pull(url, onBytes) {
      let offset = 0;
      let x = null;
      let stopped = false;
      const next = () => {
        if (stopped) return;
        let seen = 0;
        x = new XMLHttpRequest();
        x.onprogress = (e) => {
          onBytes(Math.max(0, e.loaded - seen));
          seen = Math.max(seen, e.loaded);
        };
        x.onload = () => {
          const n = (x.response && x.response.byteLength) || 0;
          if (n > seen) onBytes(n - seen);
          offset += PULL_BYTES;
          if (x.status === 206 && n === PULL_BYTES) next();
        };
        x.onerror = () => setTimeout(next, 1000);
        try {
          x.open('GET', url);
          x.setRequestHeader('Range', 'bytes=' + offset + '-' + (offset + PULL_BYTES - 1));
          x.responseType = 'arraybuffer';
          x.send();
        } catch (e) {
          /* ignore */
        }
      };
      next();
      return () => {
        stopped = true;
        if (x) x.abort();
      };
    }

    function measureOne(s) {
      const seriesInfo = isSeries() ? { season: video.season, episode: video.episode } : null;
      // O servidor só abre depois dos metadados do torrent: espera no máximo o tempo da medição.
      return server
        .toPlayable(s, seriesInfo, { createTimeout: MEASURE_MS })
        .then((res) => {
          const url = res.url;
          let peers = 0;
          let served = 0; // bytes que o servidor entregou (baixados agora ou já no disco do PC)
          let first = null; // primeira leitura com dados vindos de pessoas: { at, bytes }
          let last = null;
          const stop = pull(url, (n) => (served += n));
          return new Promise((resolve) => {
            const started = Date.now();
            let tick = null;
            let done = false;
            const finish = (result) => {
              if (done) return;
              done = true;
              clearInterval(tick);
              stop();
              // Encerra o torrent medido, a não ser que o player tenha acabado de abrir esta mesma fonte.
              if (server.torrentHash(url) !== playingHash) server.removeTorrent(url);
              resolve(result);
            };
            const note = (hs) => {
              if (!hs) return;
              peers = Math.max(peers, hs.peers);
              if (!hs.downloaded) return;
              last = { at: Date.now(), bytes: hs.downloaded };
              if (!first) first = last;
            };
            // Média desde os primeiros dados (não o pico): é o que o filme vai ter para tocar.
            const sustained = () => (first && last.at - first.at >= 2000 ? ((last.bytes - first.bytes) * 1000) / (last.at - first.at) : 0);
            tick = setInterval(() => {
              if (!alive || streamsVideo !== video || stopRequested) return finish(null);
              const elapsed = Date.now() - started;
              if (elapsed >= DEAD_MS && !peers && !first && !served) return finish({ speed: 0, peers: 0 });
              if (elapsed < MEASURE_MS) return server.torrentHealth(url).then(note);
              clearInterval(tick);
              server.torrentHealth(url).then((hs) => {
                note(hs);
                const speed = sustained();
                // Entregou bastante quase sem baixar: o vídeo já está no PC (ex.: fonte que você já assistiu).
                const cached = served >= 3 * PULL_BYTES && speed < 64 * 1024;
                finish({ speed: speed, peers: peers, cached: cached });
              });
            }, 1000);
          });
        })
        .catch(() => ({ speed: 0, peers: 0 }));
    }

    function setSpeedTag(el, text, cls) {
      const old = el.querySelector('.s-speed');
      if (old) old.parentNode.removeChild(old);
      const tags = el.querySelector('.s-tags');
      if (tags) tags.insertBefore(h('span.s-tag.s-speed', { cls: cls || '', text: '⚡ ' + text }), tags.firstChild);
    }

    function speedTag(el, s, r, when) {
      if (r.cached) return setSpeedTag(el, when ? t('já no PC') + ' · ' + when : t('já no PC'), 'ok');
      const mbpsVal = (r.speed * 8) / 1e6;
      const need = streamMbps(s);
      const ok = need ? mbpsVal >= need * 1.2 : mbpsVal >= 8;
      const label = r.speed > 0 ? mbpsVal.toFixed(1) + ' Mbps' : t('sem resposta');
      setSpeedTag(el, when ? label + ' · ' + when : label, ok ? 'ok' : 'warn');
    }

    // Medidas no topo de cada grupo (mais rápida primeiro); o resto na ordem de antes.
    function reorderByMeasured() {
      groups.forEach((g) => {
        const els = Array.prototype.slice.call(g.el.querySelectorAll('.stream'));
        const measured = els.filter((el) => typeof el.__speed === 'number').sort((a, b) => b.__speed - a.__speed);
        measured
          .slice()
          .reverse()
          .forEach((el) => g.el.insertBefore(el, g.el.firstChild));
      });
      all.sort((a, b) => speedOf(b) - speedOf(a));
    }

    // Tempo restante: o que falta de cada fonte em medição + as da fila (pela média das já medidas),
    // dividido pelas medições paralelas. Nunca sobe na tela (só desce), para não confundir.
    function measureProgress() {
      const now = Date.now();
      const left = run.total - run.done;
      const avg = run.done ? Math.min(MAX_ITEM_MS, run.spent / run.done) : MAX_ITEM_MS;
      let work = run.queue.length * avg;
      run.inflight.forEach((st) => (work += Math.max(1000, MAX_ITEM_MS - (now - st))));
      const est = Math.ceil(work / MEASURE_PARALLEL / 1000);
      run.shownSecs = Math.min(run.shownSecs, est);
      const secs = left ? Math.max(1, run.shownSecs) : 0;
      sub.textContent = stopRequested
        ? t('Parando a medição...')
        : t('Medindo velocidade: {done} de {total}  ·  ~{secs} s restantes', { done: run.done, total: run.total, secs: secs });
      barFill.style.width = Math.round((run.done / Math.max(1, run.total)) * 100) + '%';
    }

    function measureSpeeds() {
      if (measuring) {
        if (stopRequested) return;
        stopRequested = true;
        speedBtn.textContent = '■ ' + t('Parando...');
        measureProgress();
        return;
      }
      if (!serverOk) return toast(t('Torrent precisa do stremio-service rodando no PC. Configure em Ajustes.'), 5000);
      const candidates = Array.prototype.slice
        .call(list.querySelectorAll('.stream'))
        .filter((el) => el.offsetParent !== null && !el.classList.contains('disabled') && el.__stream && server.needsServer(el.__stream));
      // Fonte que o addon já diz ter 0 seeds não é medida (não tem quem envie).
      candidates.filter((el) => streamSeeds(el.__stream) === 0).forEach((el) => setSpeedTag(el, t('0 seeds'), 'warn'));
      // As mais promissoras primeiro (mais seeds para o peso do arquivo), MEASURE_MAX por vez.
      const ranked = candidates
        .filter((el) => streamSeeds(el.__stream) !== 0)
        .map((el, i) => ({ el: el, i: i, f: fluency(el.__stream) }))
        .sort((a, b) => b.f - a.f || a.i - b.i)
        .map((x) => x.el);
      // Pula as já medidas: "Medir mais 10" continua de onde parou. Se tudo já foi medido, começa de novo.
      const pending = ranked.filter((el) => typeof el.__speed !== 'number');
      const queue = (pending.length ? pending : ranked).slice(0, MEASURE_MAX);
      if (!queue.length) return toast(t('Nenhuma fonte torrent para medir.'));
      measuring = true;
      stopRequested = false;
      run.total = queue.length;
      run.done = 0;
      run.spent = 0;
      run.queue = queue;
      run.inflight = [];
      run.shownSecs = Infinity;
      speedBtn.textContent = '■ ' + t('Parar medição');
      queue.forEach((el) => {
        delete el.__speed;
        setSpeedTag(el, t('na fila'));
      });
      measureProgress();
      run.timer = setInterval(measureProgress, 1000);

      const worker = () => {
        const el = queue.shift();
        if (!el || stopRequested || !alive || streamsVideo !== video) return Promise.resolve();
        setSpeedTag(el, t('medindo...'));
        const t0 = Date.now();
        run.inflight.push(t0);
        return measureOne(el.__stream).then((r) => {
          run.inflight.splice(run.inflight.indexOf(t0), 1);
          if (r) {
            run.done++;
            run.spent += Date.now() - t0;
            el.__speed = r.cached ? CACHED_SPEED : r.speed;
            speedTag(el, el.__stream, r);
            saveSpeed(el.__stream, r);
            reorderByMeasured();
          }
          return worker();
        });
      };
      const workers = [];
      for (let i = 0; i < MEASURE_PARALLEL; i++) workers.push(worker());
      Promise.all(workers).then(() => {
        clearInterval(run.timer);
        measuring = false;
        const left = ranked.filter((el) => typeof el.__speed !== 'number').length;
        speedBtn.textContent = '⚡ ' + (left ? t('Medir mais {n}', { n: Math.min(MEASURE_MAX, left) }) : t('Medir velocidade'));
        if (!alive || streamsVideo !== video) return;
        // Fontes que ficaram na fila (parou no meio) perdem a etiqueta.
        Array.prototype.slice.call(list.querySelectorAll('.stream')).forEach((el) => {
          const tag = el.querySelector('.s-speed');
          if (typeof el.__speed !== 'number' && tag) tag.parentNode.removeChild(tag);
        });
        stopRequested = false;
        status();
        list.scrollTop = 0;
        const first = firstVisibleItem();
        if (!first) return; // parou porque o player abriu
        nav.focus(first);
        const anyFast = Array.prototype.slice.call(list.querySelectorAll('.stream')).some((el) => el.__speed > 0);
        toast(anyFast ? t('Fontes reordenadas pela velocidade medida.') : t('Nenhuma das fontes medidas está baixando.'));
      });
    }

    function speedOf(s) {
      const el = Array.prototype.slice.call(list.querySelectorAll('.stream')).find((x) => x.__stream === s);
      return el && typeof el.__speed === 'number' ? el.__speed : -1;
    }

    status();
    (serverOk ? Promise.resolve() : server.check().then((r) => (serverOk = r.ok)))
      .then(() => {
        status();
        return addons.fetchStreams(meta.type, video.id, (addon, streams) => {
          if (!alive || streamsVideo !== video) return;
          pendingCount--;
          const g = groups.find((x) => x.addon === addon);
          if (g) {
            g.done = true;
            g.count = streams.length;
            const added = sortByFluency(streams).map((s) => {
              all.push(s);
              const el = streamItem(s, video, serverOk, all);
              g.el.appendChild(el);
              return el;
            });
            applySavedSpeeds(added);
          }
          // Mantém o foco na primeira fonte (a de maior prioridade) enquanto o usuário não mexer.
          if (focusFirst && (!autoFocused || nav.current() === autoFocused)) {
            const first = firstVisibleItem();
            if (first) {
              autoFocused = first;
              nav.focus(first);
            }
          }
          if (pendingCount <= 0) {
            if (loadingLine.parentNode) list.removeChild(loadingLine);
            if (!all.length) list.appendChild(h('div.loading-line', { text: t('Nenhuma fonte encontrada.') }));
          }
          status();
        });
      })
      .catch(() => {});
  }

  function streamItem(s, video, serverOk, all) {
    const playableType = server.isPlayableType(s);
    const needs = server.needsServer(s);
    const disabled = !playableType || (needs && !serverOk);
    const tags = [];
    if (!playableType) tags.push(h('span.s-tag.warn', { text: t('Não suportado na TV') }));
    else if (needs) tags.push(h('span.s-tag', { cls: serverOk ? '' : 'warn', text: serverOk ? t('Torrent · via PC') : t('Torrent · precisa do PC') }));
    else tags.push(h('span.s-tag.ok', { text: t('Direto') }));
    streamBadges(s).forEach((b) => tags.push(h('span.s-tag', { cls: b.warn ? 'warn' : '', text: b.t })));
    const item = h(
      'div.stream',
      {
        focusable: true,
        cls: disabled ? 'disabled' : '',
        onSelect: () => {
          if (!playableType) return toast(t('Esse tipo de fonte não abre na TV.'));
          if (needs && !serverOk) return toast(t('Torrent precisa do stremio-service rodando no PC. Configure em Ajustes.'), 5000);
          play(video, s, all);
        },
      },
      [
        h('div.s-addon', { text: fixSymbols(s.name || s.addon).trim() }),
        h('div.s-body', null, [h('div.s-title', { text: fixSymbols(s.title || s.description).trim() }), h('div.s-tags', null, tags)]),
      ]
    );
    item.__stream = s;
    return item;
  }

  function play(video, stream, all) {
    const li = stremio.libraryItem(meta.id);
    const resumeMs = li && li.state && li.state.video_id === video.id ? li.state.timeOffset : 0;
    playingHash = server.streamKey(stream).split(':')[0];
    const start = (ms) => openPlayer({ meta: meta, video: video, stream: stream, streams: all, startTime: ms, isSeries: isSeries() });
    if (resumeMs > 30000) {
      menu(
        t('Continuar de onde parou?'),
        [
          { label: t('Continuar de {time}', { time: fmtTime(resumeMs / 1000) }), value: resumeMs, checked: true },
          { label: t('Começar do início'), value: 0 },
        ],
        { center: true, onPick: (v) => start(v) }
      );
    } else start(0);
  }

  function formatDate(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear();
  }

  addons
    .load()
    .then(() => addons.fetchMeta(type, id))
    .then((m) => {
      if (!alive) return;
      meta = m;
      if (!meta.type) meta.type = type;
      bg.onerror = () => (bg.style.display = 'none');
      // Fundo como imagem sob demanda: é liberado quando o player abre por cima.
      bg.setAttribute('data-lazy', meta.background || hero.background(meta.id));
      loadVisibleImages(el);
      renderInfo();
      if (isSeries()) {
        if (opts.videoId) {
          const v = sortedVideos(meta).find((x) => x.id === opts.videoId);
          if (v) season = v.season || 0;
          if (v && opts.autoStreams) {
            showStreams(v, true);
            return;
          }
        }
        showEpisodes(opts.videoId);
        if (opts.autoStreams) {
          const v = nextUpVideo();
          if (v) showStreams(v, true);
          return;
        }
      } else {
        showStreams({ id: movieVideoId(), title: meta.name }, !!opts.autoStreams);
      }
      if (!opts.autoStreams) nav.focus(watchBtn);
    })
    .catch((e) => {
      clear(info);
      info.appendChild(h('div.details-title', { text: t('Não foi possível abrir') }));
      info.appendChild(h('div.details-desc', { text: e.message }));
      info.appendChild(h('div.btn', { focusable: true, 'data-autofocus': '', text: t('Voltar'), onSelect: () => router.pop() }));
      nav.focusFirst(el);
    });

  return {
    el: el,
    // Abriu o player: medir outras fontes ao mesmo tempo disputaria a internet com o filme.
    onHide: () => stopMeasuring && stopMeasuring(),
    onShow: () => {
      playingHash = '';
      if (meta && watchBtn) updateButtons();
      loadVisibleImages(panel, 300);
    },
    onBack: () => {
      if (mode === 'streams' && isSeries()) {
        const v = streamsVideo;
        showEpisodes(v && v.id);
        return true;
      }
      return false;
    },
    destroy: () => {
      alive = false;
    },
  };
}
