// Player: <video> nativo da TV (decodificação por hardware), legendas próprias, faixas via Luna.
import { h, clear } from '../lib/dom.js';
import * as nav from '../lib/nav.js';
import { KEY } from '../lib/nav.js';
import { luna, hasLuna, closeHeavyBackgroundApps } from '../lib/luna.js';
import * as subs from '../lib/subs.js';
import * as choice from '../lib/subchoice.js';
import * as substyle from '../lib/substyle.js';
import * as store from '../lib/store.js';
import { fixSymbols } from '../lib/glyphs.js';
import { log } from '../lib/log.js';
import { getText } from '../lib/http.js';
import * as server from '../api/server.js';
import * as addons from '../api/addons.js';
import * as stremio from '../api/stremio.js';
import * as skip from '../api/skip.js';
import { menu, toast, fmtTime, timeHM } from '../ui.js';
import * as router from '../router.js';
import { sortedVideos, openDetails } from './details.js';
import { t } from '../lib/i18n.js';

const HIDE_MS = 5000;
const SAVE_MS = 15000;
const HLS_IDLE_MS = 100000;
// Torrent sem ninguém conectado e sem nenhum byte depois desse tempo: fonte morta.
// (Uma fonte boa acha pessoas em poucos segundos; antes a TV esperava o player desistir e oferecia conversão inútil.)
const DEAD_SOURCE_MS = 20000;
// Legenda automática: quanto esperar os addons lentos quando nenhuma que chegou combina com o vídeo.
const SUBS_WAIT_MS = 4000;
// Trocar sozinho por uma melhor só no comecinho do vídeo; depois, só avisa.
const SUBS_SWAP_MS = 60000;
const SUBS_LIST_MAX = 200; // linhas em "todas as legendas"
const SUBS_MAX_TOTAL = 9; // com os outros idiomas
const SUBS_MAX_FILES = 3; // arquivos baixados na escolha automática, por idioma
const LANG_NAMES = {
  por: 'Português', pob: 'Português (BR)', pt: 'Português', 'pt-br': 'Português (BR)', eng: 'Inglês', en: 'Inglês',
  spa: 'Espanhol', es: 'Espanhol', jpn: 'Japonês', ja: 'Japonês', fre: 'Francês', fra: 'Francês', fr: 'Francês',
  ger: 'Alemão', deu: 'Alemão', de: 'Alemão', ita: 'Italiano', it: 'Italiano', kor: 'Coreano', ko: 'Coreano',
  chi: 'Chinês', zho: 'Chinês', rus: 'Russo', ara: 'Árabe', hin: 'Hindi', und: 'Indefinido',
};

function langName(code) {
  if (!code) return t('Desconhecido');
  const name = LANG_NAMES[String(code).toLowerCase()];
  return name ? t(name) : code;
}

export function openPlayer(opts) {
  router.push(PlayerView(opts));
}

function PlayerView(opts) {
  const meta = opts.meta;
  let video = opts.video;
  let stream = opts.stream;
  const settings = store.settings();

  const videoEl = h('video', { preload: 'auto' });
  const subsEl = h('div.subs');
  const titleEl = h('div.p-title');
  const clockEl = h('div.p-clock');
  const posEl = h('div.pos');
  const bufEl = h('div.buf');
  const knobEl = h('div.knob');
  const seekLabel = h('div.seek-label');
  const bar = h('div.p-bar', { focusable: true, onSelect: () => togglePlay() }, [bufEl, posEl, knobEl, seekLabel]);
  const curTimeEl = h('span');
  const durEl = h('span');
  // Em SVG: a fonte da TV não tem o símbolo ⏭ (virava um retângulo).
  const ICON_NEXT = '<span class="ico"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M4 5l10 7-10 7V5zm11 0h3v14h-3V5z"/></svg></span>';
  const playBtn = h('div.btn', { focusable: true, onSelect: () => togglePlay() });
  const audioBtn = h('div.btn', { focusable: true, html: '<span class="ico">♫</span>' + t('Áudio'), onSelect: () => audioMenu() });
  const subsBtn = h('div.btn', { focusable: true, html: '<span class="ico">≡</span>' + t('Legendas'), onSelect: () => subsMenu() });
  const srcBtn = h('div.btn', { focusable: true, html: '<span class="ico">⇄</span>' + t('Fontes'), onSelect: () => sourcesMenu() });
  const nextBtn = h('div.btn', { focusable: true, html: ICON_NEXT + t('Próximo'), onSelect: () => playNext() });
  const buttons = h('div.p-buttons', { 'data-group': '' }, [playBtn, audioBtn, subsBtn, srcBtn, nextBtn]);
  const spinner = h('div.p-center', null, h('div.spinner'));
  const msgEl = h('div.p-msg');
  const loadText = h('div.l-text');
  const loadFill = h('i');
  const loadBar = h('div.l-bar', null, loadFill);
  const loadInfo = h('div.l-info');
  const loadEl = h('div.p-load', null, [loadText, loadBar, loadInfo]);
  const skipFill = h('i');
  const skipBtn = h('div.btn', { focusable: true, onSelect: () => doSkip() });
  const skipBox = h('div.p-skip', null, [skipBtn, h('div.bar', null, skipFill)]);
  const overlay = h('div.p-overlay', null, [
    h('div.p-top', null, [titleEl, clockEl]),
    h('div.p-bottom', null, [bar, h('div.p-times', null, [curTimeEl, h('div.spacer'), durEl]), buttons]),
  ]);
  const el = h('div.view.player', null, [videoEl, subsEl, overlay, skipBox, spinner, loadEl, msgEl]);

  const renderer = subs.Renderer(subsEl);
  substyle.apply(subsEl, settings);

  let alive = true;
  let controlsOn = false;
  let hideTimer = null;
  let ticker = null;
  let saveTimer = null;
  let watchTimer = null;
  let statusTimer = null;
  let mediaUrl = '';
  let viaServer = false;
  let lastTick = 0;
  let watchedDelta = 0;
  let pendingStart = opts.startTime || 0;
  let seekTarget = null;
  let seekCommitTimer = null;
  let seekRepeats = 0;
  let embedded = null; // { audio: [], subs: [] } do servidor
  let addonSubs = null;
  let currentSub = { kind: 'off' };
  let currentAudio = null;
  let audioLost = false; // o vídeo reabriu e voltou ao áudio padrão: aplicar de novo o escolhido
  let triedTranscode = false;
  let hlsRetries = 0;
  let pausedAt = 0;
  let healthTimer = null;
  let loadTimer = null;
  let loadSince = 0;
  let opening = false; // esperando o PC dizer o endereço do vídeo
  let indexFor = '';
  let indexBytes = 0;

  const seriesInfo = () => (opts.isSeries ? { season: video.season, episode: video.episode } : null);
  // O que se sabe do vídeo, para escolher a legenda.
  const releaseInfo = () => (opts.isSeries ? seriesInfo() : { title: meta.name, year: parseInt(meta.releaseInfo || meta.year, 10) || 0 });

  function setTitle() {
    clear(titleEl);
    titleEl.appendChild(document.createTextNode(meta.name || ''));
    if (opts.isSeries) titleEl.appendChild(h('small', { text: 'T' + video.season + ' E' + video.episode + ' · ' + (video.name || video.title || '') }));
    nextBtn.style.display = opts.isSeries && nextVideo() ? '' : 'none';
  }

  function nextVideo() {
    const vids = sortedVideos(meta);
    const i = vids.findIndex((v) => v.id === video.id);
    return i >= 0 && i + 1 < vids.length ? vids[i + 1] : null;
  }

  // ---------- Carregamento ----------
  function start() {
    clearInterval(healthTimer);
    const previousUrl = viaServer ? mediaUrl : '';
    setTitle();
    hasPlayed = false;
    opening = true;
    showSpinner(false); // recomeça a contagem do carregamento
    showSpinner(true);
    message('');
    embedded = null;
    tracksPromise = null;
    addonSubs = null;
    release = choice.videoRelease(stream, releaseInfo());
    subFacts = {};
    autoSub = null;
    lengthOf = '';
    directUrl = '';
    playedAt = 0;
    renderer.clear();
    currentSub = { kind: 'off' };
    segments = [];
    segmentsLoaded = false;
    nativeOffDone = false;
    currentAudio = null; // outro arquivo: a ordem das faixas pode mudar
    audioLost = false;
    hideSkip();
    server
      .toPlayable(stream, seriesInfo())
      .then((res) => {
        if (!alive) return;
        // Trocou de fonte: encerra o torrent anterior no PC (se for outro).
        if (previousUrl && server.torrentHash(previousUrl) !== server.torrentHash(res.url)) server.removeTorrent(previousUrl);
        mediaUrl = res.url;
        viaServer = res.viaServer;
        opening = false;
        log.info('Tocando', mediaUrl);
        // Só src + autoplay, como o player oficial do Stremio no webOS: load()/play() extras
        // faziam a TV abrir o stream duas vezes.
        hasPlayed = false;
        videoEl.autoplay = true;
        directUrl = mediaUrl;
        videoEl.src = mediaUrl;
        watchTorrentHealth(DEAD_SOURCE_MS);
        freeBackgroundMemory();
        loadSubtitles();
        scheduleRememberedSub();
        // Faixas embutidas só quando o usuário abre o menu: o ffprobe do servidor lê o arquivo
        // e, num torrent, rouba prioridade do trecho que está tocando.
      })
      .catch((e) => fail(e.message));
  }

  let tracksPromise = null;
  function loadEmbeddedTracks() {
    if (!server.isAvailable()) return Promise.resolve(null);
    if (!tracksPromise) {
      const forUrl = mediaUrl;
      tracksPromise = server
        .tracks(mediaUrl)
        .then((tracks) => {
          if (!alive || !tracks || forUrl !== mediaUrl) return null;
          embedded = tracks;
          log.info('Faixas embutidas', JSON.stringify(tracks));
          return tracks;
        })
        .catch(() => {
          tracksPromise = null;
          return null;
        });
    }
    return tracksPromise;
  }

  let subsDone = false;
  let subsWaited = false; // já esperou o bastante pelos addons lentos
  let subsTimer = null;
  function loadSubtitles() {
    const forVideo = video;
    addonSubs = null;
    subsDone = false;
    subsWaited = false;
    clearTimeout(subsTimer);
    subsTimer = null;
    addons
      .fetchSubtitles(meta.type, video.id, {}, (list) => {
        if (!alive || forVideo !== video) return;
        addonSubs = (addonSubs || []).concat(list);
        if (list.length && !subsTimer) {
          subsTimer = setTimeout(() => {
            if (!alive || forVideo !== video) return;
            subsWaited = true;
            autoPick();
          }, SUBS_WAIT_MS);
        }
        autoPick();
      })
      .catch(() => {
        if (!addonSubs) addonSubs = [];
      })
      .then(() => {
        if (!alive || forVideo !== video) return;
        subsDone = true;
        autoPick();
      });
  }

  function subPickKey() {
    return meta && meta.id ? String(meta.id) : '';
  }

  function rememberedSub() {
    const key = subPickKey();
    return key ? store.get('subPicks', {})[key] || null : null;
  }

  function rememberSub(pick) {
    const key = subPickKey();
    if (!key) return;
    const all = store.get('subPicks', {});
    delete all[key];
    all[key] = pick;
    const keys = Object.keys(all);
    keys.slice(0, Math.max(0, keys.length - 200)).forEach((k) => delete all[k]);
    store.set('subPicks', all);
  }

  function findEmbeddedSub(pick) {
    if (!embedded || !embedded.subs.length) return -1;
    const lang = String(pick.lang || '').toLowerCase();
    const sameLang = (tr) => String(tr.lang || '').toLowerCase() === lang;
    const exact = embedded.subs.findIndex((tr) => sameLang(tr) && (tr.label || '') === (pick.label || ''));
    return exact >= 0 ? exact : embedded.subs.findIndex(sameLang);
  }

  function scheduleRememberedSub() {
    const pick = rememberedSub();
    if (!pick || pick.kind !== 'embedded' || !server.isAvailable()) return;
    const forVideo = video;
    const forUrl = mediaUrl;
    const apply = () => {
      if (!alive || forVideo !== video || forUrl !== mediaUrl || currentSub.kind !== 'off') return;
      loadEmbeddedTracks().then(() => {
        if (!alive || forVideo !== video || currentSub.kind !== 'off') return;
        const idx = findEmbeddedSub(pick);
        if (idx >= 0) selectEmbeddedSub(idx);
        else {
          autoDone.sub = false;
          autoPick(true);
        }
      });
    };
    const afterPlaying = () => {
      if (!alive || forUrl !== mediaUrl) return;
      if (hasPlayed) setTimeout(apply, 20000);
      else setTimeout(afterPlaying, 1000);
    };
    server.streamProgress(mediaUrl).then((p) => {
      if (p !== null && p >= 0.999) apply();
      else afterPlaying();
    });
  }

  // Seleção automática no estilo do Smart Track Selector do Kai (versão leve).
  // Legenda: prefere a dos addons (arquivo pequeno à parte, não mexe no vídeo). Faixas embutidas
  // só são lidas se o usuário pediu um áudio preferido, e só depois de o vídeo estar rodando.
  let autoDone = { sub: false, audio: false };
  function autoPick(ignoreRemembered) {
    const prefSubs = (settings.subtitleLangs || []).map((x) => x.toLowerCase());
    const prefAudio = (settings.audioLangs || []).map((x) => x.toLowerCase());
    const pick = ignoreRemembered ? null : rememberedSub();
    if (pick && !autoDone.sub) {
      if (pick.kind === 'off' || (pick.kind === 'embedded' && server.isAvailable())) {
        autoDone.sub = true;
      } else if (pick.kind === 'addon' && addonSubs) {
        // A mesma legenda, se ainda existe; senão a melhor do mesmo idioma.
        const r = choice.recall(rankedSubs(), pick, video.id, { done: subsDone, video: release });
        if (r) {
          autoDone.sub = true;
          if (r.exact) selectAddonSub(r.item.sub, true);
          else startAutoSub(r.item, true);
        }
      }
    }
    if (!autoDone.audio && prefAudio.length && embedded && embedded.audio.length > 1) {
      autoDone.audio = true;
      const already = embedded.audio[0] && prefAudio.indexOf(String(embedded.audio[0].lang).toLowerCase()) >= 0;
      if (!already) {
        const idx = embedded.audio.findIndex((tr) => prefAudio.indexOf(String(tr.lang).toLowerCase()) >= 0);
        if (idx > 0) selectEmbeddedAudio(idx);
      }
    }
    if (autoDone.sub) return improveAutoSub();
    if (pick && pick.kind === 'addon' && !subsDone) return; // o addon da lembrada ainda pode responder
    if (!settings.subtitlesAuto || !prefSubs.length || !addonSubs) return;
    const best = choice.pick(rankedSubs(), prefSubs, { done: subsDone, waited: subsWaited });
    if (best) {
      autoDone.sub = true;
      startAutoSub(best);
    }
  }

  // ---------- Qual legenda combina com este vídeo ----------
  let release = choice.videoRelease(null);
  let subFacts = {}; // o que se descobriu de cada legenda baixada: { problem, hi }
  let autoSub = null; // escolha automática em curso; null = desligada ou escolhida pelo usuário
  let playedAt = 0; // quando a imagem apareceu

  function rankedSubs() {
    const pick = rememberedSub();
    return choice.rank(addonSubs || [], release, { facts: subFacts, remembered: pick && pick.kind === 'addon' ? pick : null });
  }

  function noteSub(key, facts) {
    subFacts[key] = Object.assign({}, subFacts[key], facts);
  }

  // Enquanto a fonte nova não abre, videoEl.duration ainda é a do vídeo anterior.
  let directUrl = ''; // endereço posto no vídeo, sem conversão
  let lengthOf = ''; // endereço cuja duração já se conhece
  const videoSeconds = () => (lengthOf && lengthOf === mediaUrl && videoEl.duration > 0 && isFinite(videoEl.duration) && !isTranscoding() ? videoEl.duration : 0);
  const canSwap = () => !playedAt || Date.now() - playedAt < SUBS_SWAP_MS;

  function fetchSub(s) {
    return subs.load(s.url, server.subtitlesProxy(s.url));
  }

  // Do mesmo idioma da que está na tela.
  function autoRivals(a) {
    return rankedSubs().filter((r) => String(r.sub.lang).toLowerCase() === a.lang);
  }

  // kept: veio da lembrança do usuário; mantém o idioma, a não ser que o arquivo tenha problema.
  function startAutoSub(item, kept) {
    const a = { id: '', lang: '', kept: kept ? String(item.sub.lang).toLowerCase() : '', files: 0, total: 0, busy: false, got: {}, tried: {}, offered: false, told: false };
    autoSub = a;
    useAuto(a, item);
  }

  function useAuto(a, item) {
    const lang = String(item.sub.lang).toLowerCase();
    const key = choice.subKey(item.sub);
    if (lang !== a.lang) a.files = 0; // outro idioma: conta de novo
    a.lang = lang;
    if (a.got[key]) showAuto(a, key);
    else tryAutoSub(a, item);
  }

  function showAuto(a, key) {
    a.id = key;
    disableEmbeddedSubs();
    currentSub = { kind: 'addon', id: key };
    renderer.set(a.got[key].cues);
    renderer.update(videoEl.currentTime);
  }

  // Olha de novo os arquivos já baixados (a duração do vídeo pode ter chegado depois deles).
  function checkFiles(a) {
    Object.keys(a.got).forEach((key) => {
      noteSub(key, choice.checkFile(a.got[key].cues, videoSeconds(), a.got[key].sub.lang));
    });
  }

  // Baixa, olha se o arquivo presta (forçada, de outra versão, letras trocadas) e, se não, tenta a próxima.
  function tryAutoSub(a, item) {
    const s = item.sub;
    const key = choice.subKey(s);
    a.busy = true;
    a.files++;
    a.total++;
    a.tried[key] = true;
    if (!a.id) currentSub = { kind: 'addon', id: key }; // o menu já mostra qual está vindo
    fetchSub(s)
      .then(
        (cues) => {
          if (autoSub === a) a.got[key] = { sub: s, cues: cues };
        },
        () => {
          if (autoSub === a) noteSub(key, { problem: 'broken' });
        }
      )
      .then(() => {
        if (!alive || autoSub !== a) return;
        a.busy = false;
        settleAutoSub(a);
      });
  }

  // Com o que se sabe agora: mostra a melhor das baixadas, baixa outra ou espera os addons que faltam.
  function settleAutoSub(a) {
    checkFiles(a);
    const all = rankedSubs();
    const keyOf = (r) => choice.subKey(r.sub);
    const better = (r) => keyOf(r) !== a.id && choice.beats(all, autoPrefs(a), r, all.filter((x) => keyOf(x) === a.id)[0]);
    // Primeira que chegou, ou melhor que a que está na tela.
    all.filter((r) => a.got[keyOf(r)]).forEach((r) => {
      if (better(r)) showAuto(a, keyOf(r));
    });
    const next = autoRivals(a)[0];
    if (next && next.fit !== 'no' && !a.tried[keyOf(next)] && a.files < SUBS_MAX_FILES && better(next)) return tryAutoSub(a, next);
    // As deste idioma não prestam: o próximo.
    const mine = all.filter((r) => keyOf(r) === a.id)[0];
    if (!mine || mine.fit === 'no') {
      const b = a.total < SUBS_MAX_TOTAL && upgradeOf(a);
      if (b) return useAuto(a, b);
    }
    if (mine) {
      a.lang = String(mine.sub.lang).toLowerCase();
      return;
    }
    currentSub = { kind: 'off' }; // um addon lento ainda pode trazer outra: improveAutoSub()
    if (subsDone) noSub(a);
  }

  function noSub(a) {
    if (!a.told) toast(t('Não foi possível baixar a legenda.'));
    a.told = true;
  }

  // Idiomas em ordem; o da legenda lembrada vem antes dos outros.
  function autoPrefs(a) {
    const prefs = settings.subtitlesAuto ? (settings.subtitleLangs || []).map((x) => x.toLowerCase()) : [];
    return a.kept ? [a.kept].concat(prefs.filter((x) => x !== a.kept)) : prefs;
  }

  function upgradeOf(a) {
    return choice.upgrade(rankedSubs(), autoPrefs(a), a.id, { done: subsDone, waited: subsWaited, kept: !!a.kept });
  }

  // Outro addon respondeu depois da escolha: troca no comecinho do vídeo; depois só avisa.
  function improveAutoSub() {
    const a = autoSub;
    if (!a || a.busy) return;
    const best = upgradeOf(a);
    if (!best) {
      if (!a.id && subsDone) noSub(a);
      return;
    }
    if (a.total >= SUBS_MAX_TOTAL) return;
    if (!a.id || canSwap()) useAuto(a, best);
    else offerBetter(a);
  }

  function offerBetter(a) {
    if (a.offered) return;
    a.offered = true;
    toast(t('Há uma legenda que combina melhor com este vídeo. Veja em Legendas.'), 6000);
  }

  // A duração só se sabe depois de abrir o vídeo: confere de novo a que já está na tela.
  function recheckAutoSub() {
    const a = autoSub;
    if (a && !a.busy && a.id && videoSeconds()) settleAutoSub(a);
  }

  // Áudio preferido configurado: lê as faixas uma vez, 20s depois de o vídeo começar.
  function scheduleAudioPick() {
    if (!(settings.audioLangs || []).length || !server.isAvailable()) return;
    setTimeout(() => {
      if (alive && hasPlayed) loadEmbeddedTracks().then(() => autoPick());
    }, 20000);
  }

  // ---------- Eventos do vídeo ----------
  videoEl.addEventListener('loadedmetadata', () => {
    if (opening) return; // é a fonte anterior: o ponto guardado agora é da próxima
    if (pendingStart > 0) {
      try {
        videoEl.currentTime = pendingStart / 1000;
        autoResume = true;
      } catch (e) {
        /* ignore */
      }
      pendingStart = 0;
    }
    updateTimes();
    loadSegments();
    lengthOf = directUrl;
    recheckAutoSub();
  });
  videoEl.addEventListener('playing', () => {
    if (!hasPlayed) {
      scheduleAudioPick();
    }
    hasPlayed = true;
    if (!playedAt) playedAt = Date.now();
    if (audioLost) restoreAudio(8);
    showSpinner(false);
    message('');
    updatePlayBtn();
    scheduleHide();
  });
  videoEl.addEventListener('pause', () => {
    pausedAt = Date.now();
    updatePlayBtn();
    showControls();
    saveProgress();
  });
  videoEl.addEventListener('play', () => {
    const idle = pausedAt ? Date.now() - pausedAt : 0;
    pausedAt = 0;
    if (isTranscoding() && hasPlayed && idle > HLS_IDLE_MS) {
      log.info('Conversão parada por ' + Math.round(idle / 1000) + 's; abrindo sessão nova');
      reopenAt(videoEl.currentTime);
    }
  });
  videoEl.addEventListener('waiting', () => showSpinner(true));
  videoEl.addEventListener('canplay', () => showSpinner(false));
  videoEl.addEventListener('timeupdate', () => {
    const now = Date.now();
    if (!videoEl.paused && lastTick) {
      const d = now - lastTick;
      if (d > 0 && d < 3000) watchedDelta += d;
    }
    lastTick = now;
    renderer.update(videoEl.currentTime);
    if (controlsOn) updateTimes();
  });
  videoEl.addEventListener('ended', () => {
    saveProgress();
    if (opts.isSeries && nextVideo()) playNext();
    else router.pop();
  });
  videoEl.addEventListener('error', () => {
    const err = videoEl.error;
    log.warn('Erro de vídeo', err && err.code, mediaUrl);
    if (!alive) return;
    if (isTranscoding() && hasPlayed && hlsRetries < 2) {
      hlsRetries++;
      log.info('Erro na conversão; abrindo sessão nova (' + hlsRetries + ')');
      reopenAt(videoEl.currentTime || lastT);
      return;
    }
    const codecFail = () => {
      if (!triedTranscode && server.isAvailable()) {
        fail(t('A TV não conseguiu tocar este arquivo diretamente.'), true);
      } else fail(t('A TV não conseguiu tocar este arquivo (formato ou codec não suportado).'));
    };
    // Torrent que nunca baixou nada: o problema é a fonte, não o formato. Não oferece conversão.
    if (viaServer && !hasPlayed) {
      const forUrl = mediaUrl;
      server.torrentHealth(forUrl).then((hs) => {
        if (!alive || forUrl !== mediaUrl) return;
        if (hs && hs.downloaded === 0) deadSource(hs.peers);
        else codecFail();
      });
      return;
    }
    codecFail();
  });

  // Vigia o torrent até o vídeo começar: sem pessoas e sem dados depois de `limitMs`, avisa logo.
  function watchTorrentHealth(limitMs) {
    clearInterval(healthTimer);
    if (!viaServer || !/\/[a-f0-9]{40}\//i.test(mediaUrl)) return;
    const forUrl = mediaUrl;
    const since = Date.now();
    healthTimer = setInterval(() => {
      if (!alive || forUrl !== mediaUrl || hasPlayed) {
        clearInterval(healthTimer);
        return;
      }
      server.torrentHealth(forUrl).then((hs) => {
        if (!hs || !alive || forUrl !== mediaUrl || hasPlayed) return;
        if (hs.downloaded > 0) {
          clearInterval(healthTimer); // já está chegando dado: o resto é com o player
          return;
        }
        const waited = Date.now() - since;
        // Ninguém conectado no limite, ou gente conectada sem mandar nada por 3x o limite.
        if ((hs.peers === 0 && waited > limitMs) || waited > limitMs * 3) {
          clearInterval(healthTimer);
          deadSource(hs.peers);
        }
      });
    }, 3000);
  }

  function stopVideo() {
    try {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    } catch (e) {
      /* ignore */
    }
  }

  function deadSource(peers) {
    clearInterval(healthTimer);
    log.info('Fonte sem dados', 'peers=' + peers, mediaUrl);
    // Solta o player da TV na hora: ficar tentando abrir o stream pesa na memória da TV.
    stopVideo();
    server.removeTorrent(mediaUrl);
    showSpinner(false);
    const text = peers
      ? t('Esta fonte tem pessoas conectadas, mas nenhuma está enviando o vídeo.')
      : t('Ninguém está compartilhando esta fonte agora.');
    const box = h('div', null, [text, h('small', { text: t('Escolha outra fonte, de preferência com mais seeds.') })]);
    clear(msgEl);
    msgEl.appendChild(box);
    menu(
      t('Fonte indisponível'),
      [
        { label: t('Escolher outra fonte'), value: 'src', checked: true },
        { label: t('Esperar mais'), sub: t('Tenta de novo por até 1 minuto'), value: 'wait' },
        { label: t('Voltar'), value: 'back' },
      ],
      {
        center: true,
        onPick: (v) => {
          if (v === 'src') sourcesMenu();
          else if (v === 'wait') {
            message('');
            showSpinner(true);
            hasPlayed = false;
            videoEl.autoplay = true;
            directUrl = mediaUrl;
            videoEl.src = mediaUrl;
            watchTorrentHealth(60000);
          } else router.pop();
        },
      }
    );
  }

  // ---------- Pular abertura / recapitulação / encerramento ----------
  let segments = [];
  let segmentsLoaded = false;
  let activeSeg = null;
  const doneSegs = {};

  function loadSegments() {
    if (segmentsLoaded || store.settings().skipMode === 'off') return;
    segmentsLoaded = true;
    const forVideo = video;
    skip
      .getSegments(meta, video, videoEl.duration)
      .then((list) => {
        if (alive && forVideo === video) segments = list;
      })
      .catch(() => {});
  }

  function segLabel(seg) {
    if (seg.type === 'intro') return t('Pular abertura');
    if (seg.type === 'recap') return t('Pular recapitulação');
    return opts.isSeries && nextVideo() ? t('Próximo episódio') : t('Pular encerramento');
  }

  function segKey(seg) {
    return video.id + ':' + seg.type + ':' + seg.start;
  }

  function checkSkip() {
    if (!segments.length || seekTarget !== null) return;
    const pos = videoEl.currentTime;
    const seg = segments.find((x) => pos >= x.start && pos < x.end - 0.5) || null;
    if (seg !== activeSeg) {
      activeSeg = seg;
      if (!seg || doneSegs[segKey(seg)]) {
        hideSkip();
        if (seg) activeSeg = null;
        return;
      }
      if (store.settings().skipMode === 'auto') {
        doSkip();
        return;
      }
      skipBtn.innerHTML = ICON_NEXT + segLabel(seg);
      skipBox.classList.add('show');
      if (controlsOn) nav.focus(skipBtn, { noScroll: true });
    }
    if (activeSeg) skipFill.style.width = Math.max(0, Math.min(100, ((pos - activeSeg.start) / (activeSeg.end - activeSeg.start)) * 100)) + '%';
  }

  function hideSkip() {
    skipBox.classList.remove('show');
    if (nav.current() === skipBtn) nav.focus(bar, { noScroll: true });
  }

  function dismissSkip() {
    if (activeSeg) doneSegs[segKey(activeSeg)] = true;
    activeSeg = null;
    hideSkip();
  }

  function doSkip() {
    const seg = activeSeg;
    if (!seg) return;
    doneSegs[segKey(seg)] = true;
    activeSeg = null;
    hideSkip();
    if (seg.type === 'outro' && opts.isSeries && nextVideo()) {
      playNext();
      return;
    }
    const d = videoEl.duration;
    try {
      videoEl.currentTime = Math.min(seg.end, isFinite(d) ? d - 1 : seg.end);
    } catch (e) {
      /* ignore */
    }
    if (store.settings().skipMode === 'auto') toast(seg.type === 'intro' ? t('Abertura pulada') : seg.type === 'recap' ? t('Recapitulação pulada') : t('Encerramento pulado'));
  }

  // ---------- Diagnóstico e recuperação de travamentos ----------
  function bufferedInfo() {
    try {
      const b = videoEl.buffered;
      const out = [];
      for (let i = 0; i < b.length; i++) out.push(b.start(i).toFixed(0) + '-' + b.end(i).toFixed(0));
      return out.join(',');
    } catch (e) {
      return '?';
    }
  }

  function diag(ev) {
    log.info(
      'video',
      ev,
      't=' + videoEl.currentTime.toFixed(1),
      'dur=' + (isFinite(videoEl.duration) ? videoEl.duration.toFixed(0) : '?'),
      'ready=' + videoEl.readyState,
      'net=' + videoEl.networkState,
      'buf=' + bufferedInfo()
    );
  }
  ['waiting', 'stalled', 'suspend', 'abort', 'emptied', 'seeking', 'seeked', 'ended', 'loadeddata'].forEach((ev) =>
    videoEl.addEventListener(ev, () => diag(ev))
  );

  // O player do webOS às vezes para de pedir dados no meio de arquivos longos via HTTP
  // e fica "carregando" para sempre. Se o tempo não anda por 15s sem pausa, reabre o stream no mesmo ponto.
  let lastT = -1;
  let hasPlayed = false; // só vigia depois que o vídeo começou (o torrent pode demorar a iniciar)
  let gaveUp = false;
  let autoResume = false;
  videoEl.addEventListener('seeked', () => {
    if (autoResume) {
      autoResume = false;
      const p = videoEl.play();
      if (p && p.catch) p.catch(() => {});
    }
  });

  function stuckMenu(pos) {
    showSpinner(false);
    menu(
      t('O vídeo parou de carregar'),
      [
        { label: t('Tentar de novo'), sub: t('Reabre o vídeo em {time}', { time: fmtTime(pos) }), value: 'retry', checked: true },
        { label: t('Escolher outra fonte'), value: 'src' },
        { label: t('Voltar'), value: 'back' },
      ],
      {
        center: true,
        onPick: (v) => {
          if (v === 'retry') {
            gaveUp = false;
            recoveries = 0;
            reopenAt(pos);
          } else if (v === 'src') sourcesMenu();
          else router.pop();
        },
      }
    );
  }

  // Memória: fecha apps pesados que o webOS deixa em segundo plano (ex.: Netflix ~80 MB)
  // e pede para a tela inicial soltar as fileiras enquanto o vídeo toca.
  function freeBackgroundMemory() {
    closeHeavyBackgroundApps().then((closed) => closed.length && log.info('Apps fechados em segundo plano: ' + closed.join(', ')));
    const home = router.tabView('home');
    if (home && home.freeMemory) home.freeMemory();
  }
  let stuckSince = 0;
  let recoveries = 0;
  let lastRecoveryAt = 0;
  function watchdog() {
    if (checkingSpeed) return;
    if (!alive || gaveUp || !hasPlayed || !mediaUrl || videoEl.paused || seekTarget !== null || videoEl.ended) {
      stuckSince = 0;
      return;
    }
    const pos = videoEl.currentTime;
    if (Math.abs(pos - lastT) > 0.05) {
      lastT = pos;
      stuckSince = 0;
      if (Date.now() - lastRecoveryAt > 120000) recoveries = 0;
      return;
    }
    if (!stuckSince) {
      stuckSince = Date.now();
      return;
    }
    const stuckFor = Date.now() - stuckSince;
    if (stuckFor > 15000) {
      stuckSince = 0;
      // Torrent: se o download é mais lento que o vídeo, reconectar não adianta. Avisa logo.
      if (viaServer && /\/[a-f0-9]{40}\//i.test(mediaUrl)) {
        checkingSpeed = true;
        const forUrl = mediaUrl;
        server.torrentHealth(forUrl).then((hs) => {
          checkingSpeed = false;
          if (!alive || forUrl !== mediaUrl || gaveUp) return;
          const dur = videoEl.duration;
          const need = hs && hs.fileLength && isFinite(dur) && dur > 0 ? hs.fileLength / dur : 0;
          if (need && hs.speed < need * 0.8) {
            diag('lento ' + Math.round(hs.speed / 1024) + 'KB/s precisa ' + Math.round(need / 1024) + 'KB/s');
            gaveUp = true;
            slowSource(pos, hs.speed, need);
          } else recover(pos);
        });
        return;
      }
      recover(pos);
    }
  }

  let checkingSpeed = false;
  function mbps(bytesPerSec) {
    return (Math.max(0, bytesPerSec) * 8 / 1e6).toFixed(1) + ' Mbps';
  }

  function slowSource(pos, speed, need) {
    showSpinner(false);
    try {
      videoEl.pause();
    } catch (e) {
      /* ignore */
    }
    const box = h('div', null, [
      t('Esta fonte está baixando a {have}, mas o vídeo precisa de {need}.', { have: mbps(speed), need: mbps(need) }),
      h('small', { text: t('Escolha uma versão menor (ex.: 1080p em vez de 4K) ou com mais seeds.') }),
    ]);
    clear(msgEl);
    msgEl.appendChild(box);
    menu(
      t('Fonte lenta demais'),
      [
        { label: t('Escolher outra fonte'), value: 'src', checked: true },
        { label: t('Tentar de novo'), sub: t('Reabre o vídeo em {time}', { time: fmtTime(pos) }), value: 'retry' },
        { label: t('Voltar'), value: 'back' },
      ],
      {
        center: true,
        onPick: (v) => {
          message('');
          if (v === 'retry') {
            gaveUp = false;
            recoveries = 0;
            reopenAt(pos);
          } else if (v === 'src') sourcesMenu();
          else router.pop();
        },
      }
    );
  }

  function recover(pos) {
    if (recoveries >= 3) {
      diag('travado-desisti');
      gaveUp = true; // para de vigiar até o usuário escolher (antes reabria o aviso sem parar)
      stuckMenu(pos);
      return;
    }
    recoveries++;
    lastRecoveryAt = Date.now();
    diag('travado-recuperando#' + recoveries);
    reopenAt(pos);
  }

  function isTranscoding() {
    return triedTranscode && /\/hlsv2\//.test(videoEl.currentSrc || videoEl.src || '');
  }

  function reopenAt(pos) {
    showSpinner(true);
    toast(t('Reconectando ao vídeo...'));
    audioLost = currentAudio !== null;
    pendingStart = Math.max(0, pos - 1) * 1000;
    if (isTranscoding()) {
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch (e) {
        /* ignore */
      }
      setTimeout(() => {
        if (!alive) return;
        hasPlayed = false;
        nativeOffDone = false;
        transcode();
      }, 300);
      return;
    }
    const src = videoEl.currentSrc || mediaUrl;
    try {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    } catch (e) {
      /* ignore */
    }
    // Reabre do zero: o ponto certo é aplicado no loadedmetadata e o play vem depois do seek.
    setTimeout(() => {
      if (!alive) return;
      hasPlayed = false;
      videoEl.autoplay = true;
      videoEl.src = src;
      nativeOffDone = false;
      // Legenda embutida nativa precisa ser reaplicada no novo mediaId.
      if (currentSub.kind === 'embedded' && !currentSub.extracted) {
        const idx = currentSub.index;
        setTimeout(() => alive && selectEmbeddedSub(idx), 2500);
      }
    }, 300);
  }

  function fail(text, offerTranscode) {
    showSpinner(false);
    const box = h('div', null, [text, h('small', { text: t('Tente outra fonte (de preferência MP4/MKV com H.264 ou HEVC e áudio AAC/AC3).') })]);
    clear(msgEl);
    msgEl.appendChild(box);
    const opts2 = [{ label: t('Escolher outra fonte'), value: 'src' }];
    if (offerTranscode) opts2.unshift({ label: t('Converter no PC (experimental)'), sub: t('O servidor converte para HLS que a TV aceita'), value: 'hls' });
    opts2.push({ label: t('Voltar'), value: 'back' });
    menu(t('Problema na reprodução'), opts2, {
      center: true,
      onPick: (v) => {
        if (v === 'hls') transcode();
        else if (v === 'src') sourcesMenu();
        else router.pop();
      },
    });
  }

  function transcode() {
    triedTranscode = true;
    audioLost = currentAudio !== null;
    const base = server.baseUrl();
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const q = ['mediaURL=' + encodeURIComponent(mediaUrl)];
    ['h264', 'h265', 'hevc'].forEach((c) => q.push('videoCodecs=' + c));
    ['aac', 'mp3', 'ac3', 'eac3'].forEach((c) => q.push('audioCodecs=' + c));
    q.push('maxAudioChannels=6');
    const url = base + 'hlsv2/' + id + '/master.m3u8?' + q.join('&');
    pendingStart = positionMs();
    showSpinner(true);
    message('');
    log.info('Transcodificando', url);
    videoEl.src = url;
    videoEl.load();
    videoEl.play();
  }

  // ---------- Controles ----------
  function togglePlay() {
    if (videoEl.paused) videoEl.play();
    else videoEl.pause();
    showControls();
  }

  function updatePlayBtn() {
    playBtn.innerHTML = videoEl.paused ? '<span class="ico">▶</span>' + t('Tocar') : '<span class="ico">❚❚</span>' + t('Pausar');
  }

  function updateTimes() {
    const d = videoEl.duration;
    const pos = seekTarget !== null ? seekTarget : videoEl.currentTime;
    const pct = d > 0 && isFinite(d) ? Math.min(100, (pos / d) * 100) : 0;
    posEl.style.width = pct + '%';
    knobEl.style.left = pct + '%';
    seekLabel.style.left = pct + '%';
    curTimeEl.textContent = fmtTime(pos);
    durEl.textContent = isFinite(d) ? fmtTime(d) : '--:--';
    try {
      const b = videoEl.buffered;
      for (let i = 0; i < b.length; i++) {
        if (b.start(i) <= videoEl.currentTime + 1 && b.end(i) >= videoEl.currentTime) {
          bufEl.style.width = (d > 0 ? Math.min(100, (b.end(i) / d) * 100) : 0) + '%';
        }
      }
    } catch (e) {
      /* ignore */
    }
    // Relógio + horário de término (player-clock-eta do Kai).
    const now = new Date();
    clear(clockEl);
    clockEl.appendChild(document.createTextNode(timeHM(now)));
    if (d > 0 && isFinite(d)) {
      const end = new Date(now.getTime() + Math.max(0, d - videoEl.currentTime) * 1000);
      clockEl.appendChild(h('small', { text: t('Termina às {time}', { time: timeHM(end) }) }));
    }
  }

  function showControls(focusEl) {
    if (!controlsOn) {
      controlsOn = true;
      el.classList.add('controls-on');
      updateTimes();
      updatePlayBtn();
      if (!nav.current() || !overlay.contains(nav.current())) nav.focus(focusEl || bar);
    } else if (focusEl) nav.focus(focusEl);
    scheduleHide();
  }

  function hideControls() {
    controlsOn = false;
    el.classList.remove('controls-on');
    clearTimeout(hideTimer);
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!videoEl.paused && seekTarget === null && nav.topLayer() && nav.topLayer().root === el) hideControls();
    }, HIDE_MS);
  }

  function showSpinner(on) {
    spinner.style.display = on ? '' : 'none';
    // Legenda só depois da primeira imagem (a primeira fala aparecia em cima do carregamento).
    el.classList.toggle('starting', on && !hasPlayed);
    if (on === !!loadTimer) return;
    clearInterval(loadTimer);
    loadTimer = null;
    loadEl.style.display = 'none';
    if (!on) return;
    loadSince = Date.now();
    loadTimer = setInterval(loadStatus, 1000);
  }

  // ---------- O que está acontecendo enquanto carrega ----------
  function showLoad(text, pct, info) {
    loadText.textContent = text;
    loadBar.style.display = pct === null ? 'none' : '';
    if (pct !== null) loadFill.style.width = pct + '%';
    loadInfo.textContent = info.filter(Boolean).join('  ·  ');
    loadEl.style.display = 'block';
  }

  const mb = (bytes) => (bytes / 1048576).toFixed(1);

  function runtimeSeconds() {
    const d = videoEl.duration;
    if (d > 0 && isFinite(d)) return d;
    const r = String(meta.runtime || '');
    const hours = r.match(/(\d+)\s*h/i);
    const mins = r.match(/(\d+)\s*min/i);
    return ((hours ? +hours[1] * 60 : 0) + (mins ? +mins[1] : 0)) * 60 || (opts.isSeries ? 2700 : 6600);
  }

  function loadStatus() {
    const secs = Math.round((Date.now() - loadSince) / 1000);
    const wait = t('{n} s', { n: secs });
    if (secs < 2) return; // carregamento curto: só o círculo
    if (opening) return showLoad(t('Abrindo a fonte...'), null, [wait]);
    if (!viaServer || !server.torrentHash(mediaUrl)) return showLoad(t('Abrindo o vídeo...'), null, [wait]);
    const forUrl = mediaUrl;
    server.torrentHealth(forUrl).then((hs) => {
      if (!alive || !loadTimer || forUrl !== mediaUrl) return;
      if (!hs) return showLoad(t('Esperando o servidor do PC...'), null, [wait]);
      const people = hs.peers === 1 ? t('1 pessoa conectada') : t('{n} pessoas conectadas', { n: hs.peers });
      if (hasPlayed) {
        const need = hs.fileLength / runtimeSeconds();
        return showLoad(t('Carregando mais vídeo...'), null, [mbps(hs.speed), need ? t('o filme precisa de {x}', { x: mbps(need) }) : '', people]);
      }
      if (!hs.downloaded) {
        return showLoad(hs.peers ? t('Conectado. Esperando os primeiros dados...') : t('Procurando quem tem o arquivo...'), null, [hs.peers ? people : '', wait]);
      }
      if (indexFor !== forUrl && hs.fileLength) {
        indexFor = forUrl;
        indexBytes = 0;
        server.mp4IndexBytes(forUrl, hs.fileLength).then((n) => {
          if (indexFor === forUrl) indexBytes = n;
        });
      }
      // Estimativa do que a TV precisa para começar: o índice do arquivo e uns segundos de vídeo.
      const goal = indexBytes + Math.max(3 * 1048576, (8 * hs.fileLength) / runtimeSeconds());
      const left = goal - hs.downloaded;
      if (left <= 0) return showLoad(t('Quase lá: a TV está preparando o vídeo...'), 100, [mbps(hs.speed), people, wait]);
      showLoad(t('Baixando o começo do vídeo...'), Math.min(99, Math.round((100 * hs.downloaded) / goal)), [
        t('{a} de ~{b} MB', { a: mb(hs.downloaded), b: mb(goal) }),
        mbps(hs.speed),
        people,
        hs.speed > 20000 ? t('faltam ~{n} s', { n: Math.max(1, Math.round(left / hs.speed)) }) : '',
      ]);
    });
  }

  function message(text) {
    msgEl.textContent = text;
  }

  // Busca acumulada: segurar a seta acelera (10s → 30s → 60s).
  function seekBy(dir) {
    const d = videoEl.duration;
    if (!(d > 0) || !isFinite(d)) return;
    if (seekTarget === null) {
      seekTarget = positionMs() / 1000;
      seekRepeats = 0;
    }
    seekRepeats++;
    const step = seekRepeats > 15 ? 60 : seekRepeats > 5 ? 30 : 10;
    seekTarget = Math.max(0, Math.min(d - 2, seekTarget + dir * step));
    bar.classList.add('seeking');
    seekLabel.textContent = fmtTime(seekTarget);
    showControls(bar);
    updateTimes();
    clearTimeout(seekCommitTimer);
    seekCommitTimer = setTimeout(commitSeek, 700);
  }

  // Onde o vídeo está, ou onde vai começar se a fonte ainda está abrindo.
  function positionMs() {
    return opening ? pendingStart : videoEl.currentTime * 1000 || pendingStart;
  }

  function commitSeek() {
    if (seekTarget === null) return;
    if (opening) pendingStart = seekTarget * 1000; // com outra fonte abrindo, o pulo vale para ela
    try {
      videoEl.currentTime = seekTarget;
    } catch (e) {
      /* ignore */
    }
    seekTarget = null;
    bar.classList.remove('seeking');
    if (videoEl.paused) videoEl.play();
    scheduleHide();
  }

  function cancelSeek() {
    clearTimeout(seekCommitTimer);
    seekTarget = null;
    bar.classList.remove('seeking');
    updateTimes();
  }

  // ---------- Faixas ----------
  function mediaId() {
    const id = String(videoEl.mediaId || '').trim();
    return id && id !== '<invalid mediaId>' ? id : null;
  }

  function selectEmbeddedAudio(index) {
    audioLost = false;
    const native = videoEl.audioTracks;
    if (native && native.length > index) {
      for (let i = 0; i < native.length; i++) native[i].enabled = i === index;
      currentAudio = index;
      return;
    }
    const id = mediaId();
    if (!id || !hasLuna()) return toast(t('Troca de áudio indisponível agora.'));
    luna('luna://com.webos.media', 'selectTrack', { mediaId: id, type: 'audio', index: index })
      .then(() => (currentAudio = index))
      .catch((e) => toast(t('Falha ao trocar áudio: {msg}', { msg: e.message })));
  }

  // Depois de reabrir o vídeo: o mediaId novo pode demorar um pouco para aparecer.
  function restoreAudio(tries) {
    if (!alive || !audioLost) return;
    const native = videoEl.audioTracks;
    if (!(native && native.length > currentAudio) && !mediaId()) {
      if (tries > 1) setTimeout(() => restoreAudio(tries - 1), 500);
      return;
    }
    audioLost = false;
    selectEmbeddedAudio(currentAudio);
  }

  // O player da TV às vezes liga sozinho a legenda padrão do MKV; desliga assim que houver mediaId.
  let nativeOffDone = false;
  function nativeSubsOff() {
    const id = mediaId();
    if (!id || !hasLuna()) return;
    nativeOffDone = true;
    luna('luna://com.webos.media', 'setSubtitleEnable', { mediaId: id, enable: false }).catch(() => {});
  }

  // Legenda embutida: se o arquivo já está 100% no PC, o servidor extrai a faixa (WebVTT, blocos
  // de 10s) e o app desenha no estilo Kai, sem os códigos ASS crus ({\an8}) do player da TV.
  // Com o torrent ainda baixando, não extrai: o ffmpeg leria o arquivo e roubaria a prioridade do download.
  function selectEmbeddedSub(index) {
    renderer.clear();
    server.streamProgress(mediaUrl).then((p) => {
      if (!alive) return;
      if (p !== null && p >= 0.999) extractedSub(index);
      else nativeEmbeddedSub(index);
    });
  }

  function extractedSub(index) {
    nativeSubsOff();
    const cs = { kind: 'embedded', index: index, extracted: true, sid: 'kai' + Math.random().toString(36).slice(2), segs: {}, cues: [], busy: false };
    currentSub = cs;
    ensureSegments();
  }

  function ensureSegments() {
    const cs = currentSub;
    if (!cs.extracted || cs.busy || !alive) return;
    const n = Math.floor(videoEl.currentTime / 10) + 1;
    const k = !cs.segs[n] ? n : !cs.segs[n + 1] ? n + 1 : 0;
    if (!k) return;
    cs.segs[k] = 'loading';
    cs.busy = true; // um bloco por vez
    const url = server.baseUrl() + 'hlsv2/' + cs.sid + '/subtitle' + cs.index + '/segment' + k + '.vtt?mediaURL=' + encodeURIComponent(mediaUrl);
    getText(url, { timeout: 30000, quiet: true })
      .then((txt) => {
        if (currentSub !== cs) return;
        const seen = {};
        cs.cues.forEach((c) => (seen[c.start + '|' + c.text] = true));
        subs.parse(txt).forEach((c) => {
          if (!seen[c.start + '|' + c.text]) cs.cues.push(c);
        });
        cs.cues.sort((a, b) => a.start - b.start);
        renderer.set(cs.cues);
        renderer.update(videoEl.currentTime);
      })
      .catch(() => delete cs.segs[k])
      .then(() => (cs.busy = false));
  }

  function nativeEmbeddedSub(index) {
    const id = mediaId();
    if (!id || !hasLuna()) {
      // mediaId pode demorar a existir logo após abrir o vídeo.
      setTimeout(() => alive && mediaId() && nativeEmbeddedSub(index), 1200);
      return;
    }
    substyle.applyNative(id, store.settings());
    luna('luna://com.webos.media', 'setSubtitleEnable', { mediaId: id, enable: true })
      .then(() => luna('luna://com.webos.media', 'selectTrack', { mediaId: id, type: 'text', index: index }))
      .then(() => {
        currentSub = { kind: 'embedded', index: index };
      })
      .catch((e) => toast(t('Falha na legenda embutida: {msg}', { msg: e.message })));
  }

  function disableEmbeddedSubs() {
    const id = mediaId();
    if (id && hasLuna() && currentSub.kind === 'embedded' && !currentSub.extracted) {
      luna('luna://com.webos.media', 'setSubtitleEnable', { mediaId: id, enable: false }).catch(() => {});
    }
  }

  // Escolhida pelo usuário (agora ou antes): fica como está.
  function selectAddonSub(s, silent) {
    autoSub = null;
    disableEmbeddedSubs();
    const subId = choice.subKey(s);
    currentSub = { kind: 'addon', id: subId };
    fetchSub(s)
      .then((cues) => {
        if (!alive || currentSub.id !== subId) return;
        renderer.set(cues);
        if (!silent) toast(t('Legenda: {lang}', { lang: langName(s.lang) }));
      })
      .catch(() => toast(t('Não foi possível baixar a legenda.')));
  }

  // Menus de faixas: lê as faixas embutidas só agora, quando o usuário pede.
  function withTracks(open) {
    if (embedded || !server.isAvailable()) return open();
    toast(t('Lendo as faixas do arquivo...'), 2500);
    loadEmbeddedTracks().then(() => alive && open());
  }

  function audioMenu() {
    withTracks(openAudioMenu);
  }

  function openAudioMenu() {
    const native = videoEl.audioTracks;
    let list = [];
    if (native && native.length) {
      for (let i = 0; i < native.length; i++) {
        list.push({ label: langName(native[i].language) + (native[i].label ? ' · ' + native[i].label : ''), value: i, checked: native[i].enabled });
      }
    } else if (embedded && embedded.audio.length) {
      list = embedded.audio.map((tr, i) => ({
        label: langName(tr.lang) + (tr.label ? ' · ' + tr.label : ''),
        sub: [tr.codec, tr.channels ? t('{n} canais', { n: tr.channels }) : ''].filter(Boolean).join(' · '),
        value: i,
        checked: currentAudio === null ? i === 0 : currentAudio === i,
      }));
    }
    menu(t('Áudio'), list, {
      empty: server.isAvailable() ? t('Só uma faixa de áudio.') : t('Para listar as faixas, conecte o servidor do PC em Ajustes.'),
      onPick: (i) => selectEmbeddedAudio(i),
    });
  }

  function subsMenu() {
    withTracks(openSubsMenu);
  }

  function openSubsMenu() {
    const opts2 = [{ label: t('Desligada'), value: { kind: 'off' }, checked: currentSub.kind === 'off' }];
    if (embedded && embedded.subs.length) {
      embedded.subs.forEach((tr, i) =>
        /PGS|VOBSUB|DVD/i.test(tr.codec || '') ? null : opts2.push({
          label: langName(tr.lang) + (tr.label ? ' · ' + tr.label : ''),
          sub: t('Embutida no arquivo') + (tr.codec ? ' · ' + tr.codec : ''),
          value: { kind: 'embedded', index: i },
          checked: currentSub.kind === 'embedded' && currentSub.index === i,
        })
      );
    }
    const pref = (settings.subtitleLangs || []).map((x) => x.toLowerCase());
    const ranked = rankedSubs();
    const isOn = (r) => currentSub.kind === 'addon' && currentSub.id === choice.subKey(r.sub);
    const short = choice.shortList(ranked, pref, isOn);
    short.forEach((r) => opts2.push(subRow(r, isOn(r), pref[0])));
    const total = Math.min(ranked.length, SUBS_LIST_MAX);
    if (ranked.length > short.length) opts2.push({ label: t(total < ranked.length ? 'Mostrar mais ({n})' : 'Mostrar todas ({n})', { n: total }), sub: t('Outras versões e outros idiomas'), value: { kind: 'all' } });
    opts2.push({ label: t('Atraso da legenda: {n}s', { n: renderer.offset().toFixed(1) }), sub: t('Ajustar sincronia'), value: { kind: 'delay' } });
    opts2.push({ label: t('Tamanho: {n}%', { n: store.settings().subtitleSize || 100 }), value: { kind: 'size' } });
    menu(t('Legendas'), opts2, {
      empty: addonSubs === null ? t('Carregando legendas...') : t('Nenhuma legenda.'),
      onPick: (v) => {
        if (v.kind === 'off' || v.kind === 'embedded') {
          autoDone.sub = true;
          autoSub = null;
        }
        if (v.kind === 'off') rememberSub({ kind: 'off' });
        else if (v.kind === 'embedded') {
          const tr = embedded.subs[v.index] || {};
          rememberSub({ kind: 'embedded', lang: tr.lang || '', label: tr.label || '' });
        }
        if (v.kind === 'off') {
          disableEmbeddedSubs();
          renderer.clear();
          currentSub = { kind: 'off' };
        } else if (v.kind === 'embedded') selectEmbeddedSub(v.index);
        else if (v.kind === 'addon') pickSub(v.item);
        else if (v.kind === 'all') allSubsMenu();
        else if (v.kind === 'delay') delayMenu();
        else if (v.kind === 'size') sizeMenu();
      },
    });
  }

  function pickSub(item) {
    autoDone.sub = true;
    rememberSub(choice.memory(item, video.id, release));
    selectAddonSub(item.sub);
  }

  const SUB_FIT = {
    good: 'Combina com este vídeo', unknown: 'Pode sair do tempo', weak: 'De outra versão do vídeo',
    episode: 'De outro episódio', year: 'De outro filme (ano diferente)', forced: 'Só falas estrangeiras', cam: 'De gravação no cinema', file: 'Arquivo com problema',
  };

  // Uma linha do menu: em cima o que diferencia a legenda; embaixo se combina, o idioma e o addon.
  function subRow(r, on, mainLang) {
    const name = langName(r.sub.lang);
    const main = String(r.sub.lang).toLowerCase() === mainLang;
    const what = fixSymbols(choice.describe(r, release)) || t('Versão não informada');
    return {
      label: (main ? '' : name + ' · ') + what,
      sub: [t(SUB_FIT[r.why || r.fit]), r.hi ? t('Descreve sons') : '', main ? name : '', r.sub.addon || 'Addon'].filter(Boolean).join(' · '),
      value: { kind: 'addon', item: r },
      checked: on,
    };
  }

  // Todas as legendas, o idioma preferido primeiro. As de nome igual ganham a resolução e, se preciso, um número.
  function allSubsMenu() {
    const pref = (settings.subtitleLangs || []).map((x) => x.toLowerCase());
    const isOn = (r) => currentSub.kind === 'addon' && currentSub.id === choice.subKey(r.sub);
    const rows = choice.fullList(rankedSubs(), pref, SUBS_LIST_MAX, isOn).map((r) => subRow(r, isOn(r), pref[0]));
    const seen = {};
    rows.forEach((row) => {
      const res = row.value.item.rel.res;
      if (res && row.label.indexOf(String(res)) < 0) row.label += ' · ' + res + 'p';
      seen[row.label] = (seen[row.label] || 0) + 1;
      if (seen[row.label] > 1) row.label += ' (' + seen[row.label] + ')';
    });
    menu(t('Todas as legendas'), rows, { onPick: (v) => pickSub(v.item) });
  }

  function delayMenu() {
    const vals = [-5, -3, -2, -1, -0.5, -0.25, 0, 0.25, 0.5, 1, 2, 3, 5];
    menu(
      t('Atraso da legenda'),
      vals.map((v) => ({ label: (v > 0 ? '+' : '') + v + 's', sub: v < 0 ? t('Legenda aparece antes') : v > 0 ? t('Legenda aparece depois') : t('Sem ajuste'), value: v, checked: renderer.offset() === v })),
      { onPick: (v) => renderer.setOffset(v) }
    );
  }

  function sizeMenu() {
    const vals = [70, 85, 100, 115, 130, 150];
    const cur = store.settings().subtitleSize || 100;
    menu(
      t('Tamanho da legenda'),
      vals.map((v) => ({ label: v + '%', value: v, checked: v === cur })),
      {
        onPick: (v) => {
          const next = store.saveSettings({ subtitleSize: v });
          substyle.apply(subsEl, next);
          if (currentSub.kind === 'embedded') substyle.applyNative(mediaId(), next);
        },
      }
    );
  }

  function sourcesMenu() {
    const list = (opts.streams || []).map((s, i) => ({
      label: fixSymbols(s.name || s.addon).replace(/\n/g, ' '),
      sub: fixSymbols(s.title || s.description).replace(/\n/g, ' · '),
      value: i,
      checked: s === stream,
    }));
    menu(t('Fontes'), list, {
      onPick: (i) => {
        const s = opts.streams[i];
        if (!s || s === stream) return;
        if (server.needsServer(s) && !server.isAvailable()) return toast(t('Essa fonte precisa do servidor do PC.'));
        saveProgress();
        pendingStart = positionMs();
        stream = s;
        triedTranscode = false;
        autoDone = { sub: false, audio: false };
        start();
      },
    });
  }

  // Próximo episódio: mantém o mesmo "bingeGroup" (mesma qualidade/fonte) quando possível.
  function playNext() {
    const nv = nextVideo();
    if (!nv) return;
    saveProgress();
    const group = stream.behaviorHints && stream.behaviorHints.bingeGroup;
    showSpinner(true);
    message(t('Procurando o próximo episódio...'));
    addons.fetchStreams(meta.type, nv.id).then((list) => {
      if (!alive) return;
      const match = group ? list.find((s) => s.behaviorHints && s.behaviorHints.bingeGroup === group) : null;
      if (match && (!server.needsServer(match) || server.isAvailable())) {
        video = nv;
        stream = match;
        opts.streams = list;
        pendingStart = 0;
        triedTranscode = false;
        autoDone = { sub: false, audio: false };
        start();
      } else {
        router.pop();
        openDetails(meta.type, meta.id, { videoId: nv.id, autoStreams: true });
      }
    });
  }

  // ---------- Progresso ----------
  function saveProgress() {
    const d = videoEl.duration;
    if (!(d > 0) || !isFinite(d) || !videoEl.currentTime || opening) return;
    const delta = watchedDelta;
    watchedDelta = 0;
    if (meta.id === 'dev') return; // teste de desenvolvimento: não mexe na biblioteca
    stremio.saveProgress(meta, video.id, videoEl.currentTime * 1000, d * 1000, delta);
  }

  // ---------- Teclas ----------
  function onKey(e) {
    const k = e.keyCode;
    const cur = nav.current();
    switch (k) {
      case KEY.PLAY:
        videoEl.play();
        showControls();
        return true;
      case KEY.PAUSE:
        videoEl.pause();
        return true;
      case KEY.PLAYPAUSE:
        togglePlay();
        return true;
      case KEY.STOP:
        close();
        return true;
      case KEY.FF:
        seekBy(1);
        return true;
      case KEY.RW:
        seekBy(-1);
        return true;
      case KEY.BACK:
      case KEY.ESC:
      case KEY.BACKSPACE:
        if (seekTarget !== null) cancelSeek();
        else if (activeSeg && !controlsOn) dismissSkip();
        else if (controlsOn && !videoEl.paused) hideControls();
        else close();
        return true;
    }
    if (!controlsOn && activeSeg) {
      if (k === KEY.ENTER) {
        doSkip();
        return true;
      }
    }
    if (!controlsOn) {
      if (k === KEY.LEFT) seekBy(-1);
      else if (k === KEY.RIGHT) seekBy(1);
      else if (k === KEY.ENTER) togglePlay();
      else if (k === KEY.DOWN) showControls(playBtn);
      else showControls(bar);
      return true;
    }
    scheduleHide();
    if (cur === bar) {
      if (k === KEY.LEFT) {
        seekBy(-1);
        return true;
      }
      if (k === KEY.RIGHT) {
        seekBy(1);
        return true;
      }
      if (k === KEY.UP) {
        hideControls();
        return true;
      }
    }
    return false;
  }

  function close() {
    saveProgress();
    router.pop();
  }

  return {
    el: el,
    onKey: onKey,
    onShow: () => {
      if (!ticker) {
        start();
        ticker = setInterval(() => {
          if (controlsOn) updateTimes();
          renderer.update(videoEl.currentTime);
          checkSkip();
          if (!nativeOffDone && !(currentSub.kind === 'embedded' && !currentSub.extracted)) nativeSubsOff();
          if (currentSub.extracted) ensureSegments();
        }, 250);
        saveTimer = setInterval(() => {
          if (!videoEl.paused) saveProgress();
        }, SAVE_MS);
        watchTimer = setInterval(watchdog, 2000);
        // Build de desenvolvimento: estado do buffer a cada 10s no log remoto.
        if (__KAI_DEVLOG__) statusTimer = setInterval(() => !videoEl.paused && diag('status'), 10000);
      }
      showControls(bar);
    },
    onBack: () => {
      close();
      return true;
    },
    destroy: () => {
      alive = false;
      clearInterval(ticker);
      clearInterval(saveTimer);
      clearInterval(watchTimer);
      clearInterval(statusTimer);
      clearInterval(healthTimer);
      clearInterval(loadTimer);
      clearTimeout(subsTimer);
      clearTimeout(hideTimer);
      clearTimeout(seekCommitTimer);
      disableEmbeddedSubs();
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch (e) {
        /* ignore */
      }
      // Saiu do player: o torrent não precisa ficar procurando gente no PC.
      if (viaServer) server.removeTorrent(mediaUrl);
    },
  };
}
