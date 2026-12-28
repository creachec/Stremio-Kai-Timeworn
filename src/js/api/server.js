// Servidor de streaming do Stremio (stremio-service) rodando num PC da rede, porta 11470.
// Ele baixa torrents e entrega à TV por HTTP; também expõe /tracks para as faixas embutidas.
import { getJSON, postJSON } from '../lib/http.js';
import * as store from '../lib/store.js';
import { getTvIp } from '../lib/luna.js';
import { t } from '../lib/i18n.js';

let status = { ok: false, checkedAt: 0, url: '' };

export function baseUrl() {
  let u = (store.settings().serverUrl || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//.test(u)) u = 'http://' + u;
  if (!/:\d+/.test(u.replace(/^https?:\/\//, ''))) u = u.replace(/\/$/, '') + ':11470';
  return u.replace(/\/$/, '') + '/';
}

export function check(urlOverride) {
  const u = urlOverride || baseUrl();
  if (!u) {
    status = { ok: false, checkedAt: Date.now(), url: '' };
    return Promise.resolve(status);
  }
  return getJSON(u + 'settings', { timeout: 4000, quiet: true })
    .then((r) => {
      status = { ok: true, checkedAt: Date.now(), url: u, version: r && r.values && r.values.serverVersion };
      return status;
    })
    .catch(() => {
      status = { ok: false, checkedAt: Date.now(), url: u };
      return status;
    });
}

export function isAvailable() {
  return status.ok && status.url === baseUrl();
}

export function lastStatus() {
  return status;
}

// Procura o servidor na mesma sub-rede da TV (x.x.x.1–254), em lotes.
export function scan(onProgress) {
  return getTvIp().then((ip) => {
    const prefix = ip.split('.').slice(0, 3).join('.') + '.';
    const hosts = [];
    for (let i = 1; i < 255; i++) if (prefix + i !== ip) hosts.push(prefix + i);
    let found = null;
    let done = 0;
    const batch = 24;
    const runBatch = (start) => {
      if (found || start >= hosts.length) return Promise.resolve(found);
      const slice = hosts.slice(start, start + batch);
      return Promise.all(
        slice.map((h) =>
          getJSON('http://' + h + ':11470/settings', { timeout: 1500, quiet: true })
            .then(() => {
              if (!found) found = h;
            })
            .catch(() => {})
            .then(() => {
              done++;
              if (onProgress) onProgress(done, hosts.length);
            })
        )
      ).then(() => runBatch(start + batch));
    };
    return runBatch(0);
  });
}

function parseMagnet(uri) {
  const m = uri.match(/xt=urn:btih:([a-zA-Z0-9]+)/);
  if (!m) return null;
  let hash = m[1];
  if (hash.length === 32) hash = base32ToHex(hash);
  const trackers = [];
  uri.replace(/[?&]tr=([^&]+)/g, (_, tracker) => {
    trackers.push('tracker:' + decodeURIComponent(tracker));
    return '';
  });
  return { infoHash: hash.toLowerCase(), sources: trackers };
}

function base32ToHex(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  s.toUpperCase()
    .split('')
    .forEach((c) => {
      const v = alphabet.indexOf(c);
      if (v >= 0) bits += ('00000' + v.toString(2)).slice(-5);
    });
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.substr(i, 4), 2).toString(16);
  return hex;
}

function torrentUrl(base, infoHash, fileIdx, sources) {
  let u = base + encodeURIComponent(infoHash) + '/' + encodeURIComponent(fileIdx);
  if (sources && sources.length) {
    u += '?' + sources.map((s) => 'tr=' + encodeURIComponent(s)).join('&');
  }
  return u;
}

// Fonte sem trackers (alguns addons mandam só o hash): sem isto o servidor abre o torrent sem nenhum jeito
// de achar pessoas e ele nunca baixa nada.
const DEFAULT_TRACKERS = [
  'tracker:udp://tracker.opentrackr.org:1337/announce',
  'tracker:udp://open.stealth.si:80/announce',
  'tracker:udp://tracker.torrent.eu.org:451/announce',
  'tracker:udp://explodie.org:6969/announce',
  'tracker:udp://tracker.qu.ax:6969/announce',
];

function createTorrent(base, infoHash, fileIdx, sources, seriesInfo, timeout) {
  const hasIdx = fileIdx !== null && fileIdx !== undefined && isFinite(fileIdx);
  if (!sources || !sources.length) sources = ['dht:' + infoHash].concat(DEFAULT_TRACKERS);
  const body = { torrent: { infoHash: infoHash } };
  if (sources && sources.length) {
    // Torrent abre milhares de conexões curtas e isso lota a tabela de conexões (NAT) do modem/operadora:
    // a internet da casa toda fica lenta. Por isso busca poucas pessoas e só usa a DHT (muitas consultas
    // UDP) quando a fonte traz poucos trackers.
    const norm = sources.map((s) => (/^(tracker|dht):/.test(s) ? s : 'tracker:' + s));
    const trackers = norm.filter((s) => s.indexOf('tracker:') === 0);
    const all = trackers.length >= 3 ? trackers : ['dht:' + infoHash].concat(norm);
    body.peerSearch = { sources: all.filter((s, i) => all.indexOf(s) === i), min: 15, max: 50 };
  }
  if (!hasIdx) {
    body.guessFileIdx = {};
    if (seriesInfo && isFinite(seriesInfo.season)) body.guessFileIdx.season = seriesInfo.season;
    if (seriesInfo && isFinite(seriesInfo.episode)) body.guessFileIdx.episode = seriesInfo.episode;
  } else body.guessFileIdx = false;
  return postJSON(base + encodeURIComponent(infoHash) + '/create', body, { timeout: timeout || 30000 }).then(
    (r) => torrentUrl(base, infoHash, hasIdx ? fileIdx : r && r.guessedFileIdx, body.peerSearch ? body.peerSearch.sources : []),
    (e) => {
      // Sem resposta (fonte morta esperando os dados do torrent): o servidor continuaria com o torrent aberto
      // procurando gente para sempre. Encerra.
      getJSON(base + encodeURIComponent(infoHash) + '/remove', { timeout: 4000, quiet: true }).catch(() => {});
      throw e;
    }
  );
}

// Chave estável de uma fonte torrent (hash + arquivo) para guardar a velocidade medida. '' se não é torrent.
export function streamKey(stream) {
  let hash = typeof stream.infoHash === 'string' ? stream.infoHash.toLowerCase() : '';
  if (!hash && typeof stream.url === 'string' && stream.url.indexOf('magnet:') === 0) {
    const mg = parseMagnet(stream.url);
    hash = mg ? mg.infoHash : '';
  }
  return hash ? hash + ':' + (stream.fileIdx != null ? stream.fileIdx : '') : '';
}

function proxyUrl(base, streamUrl, reqHeaders, resHeaders) {
  // Sem new URL(): o do Chromium 38 é incompleto e o polyfill pesa demais.
  const m = streamUrl.match(/^(https?:\/\/[^/?#]+)([^?#]*)(\?[^#]*)?/);
  if (!m) return streamUrl;
  const parts = ['d=' + encodeURIComponent(m[1])];
  Object.keys(reqHeaders || {}).forEach((k) => parts.push('h=' + encodeURIComponent(k + ':' + reqHeaders[k])));
  Object.keys(resHeaders || {}).forEach((k) => parts.push('r=' + encodeURIComponent(k + ':' + resHeaders[k])));
  return base + 'proxy/' + parts.join('&') + (m[2] || '/') + (m[3] || '');
}

// URL passando pelo proxy do servidor com CORS liberado (para APIs que bloqueiam o app).
export function corsProxyUrl(url) {
  const base = isAvailable() ? baseUrl() : '';
  const m = url.match(/^(https?:\/\/[^/?#]+)(.*)$/);
  if (!base || !m) return null;
  return base + 'proxy/d=' + encodeURIComponent(m[1]) + '&r=' + encodeURIComponent('Access-Control-Allow-Origin:*') + (m[2] || '/');
}

// Tenta direto; se a rede/CORS falhar e houver servidor no PC, tenta pelo proxy.
export function getJSONViaProxy(url, opts) {
  return getJSON(url, Object.assign({ quiet: true }, opts)).catch((e) => {
    const p = corsProxyUrl(url);
    if (!p || (e.status && e.status !== 0)) throw e;
    return getJSON(p, Object.assign({ quiet: true }, opts));
  });
}

// Diz se o stream precisa do servidor no PC (torrent) ou toca direto (HTTP/debrid).
export function needsServer(stream) {
  if (typeof stream.url === 'string') {
    if (stream.url.indexOf('magnet:') === 0) return true;
    return !!(stream.behaviorHints && stream.behaviorHints.proxyHeaders);
  }
  return typeof stream.infoHash === 'string';
}

export function isPlayableType(stream) {
  return typeof stream.url === 'string' || typeof stream.infoHash === 'string';
}

// Converte um stream de addon numa URL que o <video> da TV consegue abrir.
// opts.createTimeout: quanto esperar o servidor abrir o torrent (a medição de velocidade usa menos).
export function toPlayable(stream, seriesInfo, opts) {
  const base = baseUrl();
  const createTimeout = opts && opts.createTimeout;
  if (typeof stream.url === 'string') {
    if (stream.url.indexOf('magnet:') === 0) {
      if (!base) return Promise.reject(new Error(t('Este link é torrent: configure o servidor do PC')));
      const mg = parseMagnet(stream.url);
      if (!mg) return Promise.reject(new Error(t('Magnet inválido')));
      return createTorrent(base, mg.infoHash, null, mg.sources, seriesInfo, createTimeout).then((u) => ({ url: u, viaServer: true }));
    }
    const ph = stream.behaviorHints && stream.behaviorHints.proxyHeaders;
    if (ph && base) {
      return Promise.resolve({ url: proxyUrl(base, stream.url, ph.request, ph.response), viaServer: true });
    }
    return Promise.resolve({ url: stream.url, viaServer: false });
  }
  if (typeof stream.infoHash === 'string') {
    if (!base) return Promise.reject(new Error(t('Este link é torrent: configure o servidor do PC')));
    return createTorrent(base, stream.infoHash.toLowerCase(), stream.fileIdx, stream.sources || [], seriesInfo, createTimeout).then((u) => ({
      url: u,
      viaServer: true,
    }));
  }
  return Promise.reject(new Error(t('Tipo de link não suportado na TV')));
}

// Faixas embutidas (áudio/legenda) do arquivo, lidas pelo servidor com ffprobe.
export function tracks(mediaUrl) {
  const base = baseUrl();
  if (!base) return Promise.resolve(null);
  return getJSON(base + 'tracks/' + encodeURIComponent(mediaUrl), { timeout: 20000, quiet: true }).then((list) => {
    const arr = Array.isArray(list) ? list : [];
    return {
      audio: arr.filter((tk) => tk && tk.type === 'audio'),
      subs: arr.filter((tk) => tk && tk.type === 'text'),
    };
  });
}

// Quanto do arquivo do torrent já está no PC (0–1). Links diretos (debrid/HTTP) não têm: null.
export function streamProgress(mediaUrl) {
  const m = String(mediaUrl || '').match(/\/([a-f0-9]{40})\/(\d+)/i);
  const base = baseUrl();
  if (!m || !base) return Promise.resolve(null);
  return getJSON(base + m[1] + '/' + m[2] + '/stats.json', { timeout: 5000, quiet: true })
    .then((r) => (r && typeof r.streamProgress === 'number' ? r.streamProgress : null))
    .catch(() => null);
}

// Saúde do torrent no PC: quantas pessoas conectadas e quanto já baixou. Links diretos: null.
// speed em bytes/s; fileLength = tamanho do arquivo que está tocando (para comparar com o bitrate).
export function torrentHealth(mediaUrl) {
  const m = String(mediaUrl || '').match(/\/([a-f0-9]{40})\/(\d+)?/i);
  const base = baseUrl();
  if (!m || !base) return Promise.resolve(null);
  return getJSON(base + m[1] + '/stats.json', { timeout: 5000, quiet: true })
    .then((r) => {
      if (!r) return null;
      const f = m[2] != null && Array.isArray(r.files) ? r.files[+m[2]] : null;
      return {
        peers: r.peers || 0,
        sending: r.unchoked || 0,
        downloaded: r.downloaded || 0,
        speed: r.downloadSpeed || 0,
        fileLength: (f && f.length) || 0,
      };
    })
    .catch(() => null);
}

// Tamanho do índice (moov) de um MP4, lido dos primeiros bytes. A TV só mostra a primeira imagem depois de
// ler o índice inteiro, que muitas vezes fica no fim do arquivo. 0 = não é MP4 ou não deu para saber.
export function mp4IndexBytes(mediaUrl, fileLength) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open('GET', mediaUrl);
    x.setRequestHeader('Range', 'bytes=0-4095');
    x.responseType = 'arraybuffer';
    x.timeout = 60000;
    x.onerror = x.ontimeout = x.onabort = () => resolve(0);
    x.onload = () => {
      try {
        const d = new DataView(x.response);
        let pos = 0;
        while (pos + 16 <= d.byteLength) {
          let size = d.getUint32(pos);
          const type = String.fromCharCode(d.getUint8(pos + 4), d.getUint8(pos + 5), d.getUint8(pos + 6), d.getUint8(pos + 7));
          if (pos === 0 && type !== 'ftyp') break;
          if (type === 'moov') return resolve(size);
          if (size === 1) size = d.getUint32(pos + 8) * 4294967296 + d.getUint32(pos + 12);
          if (size < 8) break;
          pos += size;
          if (type === 'mdat') return resolve(Math.max(0, fileLength - pos));
        }
      } catch (e) {
        /* ignore */
      }
      resolve(0);
    };
    x.send();
  });
}

// Encerra o torrent no PC na hora (senão ele fica 1–2 min procurando gente e ocupando o NAT da casa).
export function removeTorrent(mediaUrl) {
  const m = String(mediaUrl || '').match(/\/([a-f0-9]{40})\//i);
  const base = baseUrl();
  if (!m || !base) return Promise.resolve();
  return getJSON(base + m[1] + '/remove', { timeout: 4000, quiet: true }).catch(() => {});
}

export function torrentHash(mediaUrl) {
  const m = String(mediaUrl || '').match(/\/([a-f0-9]{40})\//i);
  return m ? m[1].toLowerCase() : '';
}

// Converte legendas externas para VTT pelo servidor (contorna CORS/codificação).
export function subtitlesProxy(subUrl) {
  const base = baseUrl();
  return base ? base + 'subtitles.vtt?from=' + encodeURIComponent(subUrl) : null;
}
