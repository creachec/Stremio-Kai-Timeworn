// Página do teste do player: o player de verdade, com um <video> de mentira controlado pelo teste.
import '../../../src/js/polyfills.js';
import * as nav from '../../../src/js/lib/nav.js';
import * as i18n from '../../../src/js/lib/i18n.js';
import * as store from '../../../src/js/lib/store.js';
import * as server from '../../../src/js/api/server.js';
import * as addons from '../../../src/js/api/addons.js';
import * as router from '../../../src/js/router.js';
import { openPlayer } from '../../../src/js/views/player.js';

// Nada sai deste computador.
const open = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (m, u, a) {
  return open.call(this, m, /^https?:\/\/127\./.test(u) ? u : 'http://127.0.0.2:5299/blocked', a);
};

const media = HTMLMediaElement.prototype;
let now = 0;
let length = NaN;
Object.defineProperty(media, 'duration', { get: () => length });
const opened = []; // cada endereço aberto
const jumps = []; // cada pulo (s)
Object.defineProperty(media, 'currentTime', { get: () => now, set: (v) => jumps.push((now = v)) });
Object.defineProperty(media, 'paused', { get: () => !(length > 0) });
Object.defineProperty(media, 'src', {
  get: () => '',
  set(v) {
    opened.push(v);
    length = NaN;
    now = 0;
    setTimeout(() => {
      length = /long/.test(v) ? 7200 : /short/.test(v) ? 2400 : 7000;
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('playing'));
    }, 600);
  },
});
media.play = () => Promise.resolve();
media.pause = media.load = () => {};

const toasts = [];
new MutationObserver(() => {
  const x = document.getElementById('toast').textContent;
  if (x && toasts[toasts.length - 1] !== x) toasts.push(x);
}).observe(document.getElementById('toast'), { childList: true, subtree: true, characterData: true });

window.K = {
  opened: opened,
  jumps: jumps,
  toasts: toasts,
  // Texto da legenda neste segundo.
  at(s) {
    now = s;
    document.querySelector('video').dispatchEvent(new Event('timeupdate'));
    return document.querySelector('.subs').textContent;
  },
  click(txt) {
    const el = Array.from(document.querySelectorAll('[data-focus]')).filter((x) => x.textContent.indexOf(txt) >= 0).pop();
    if (el) el.__select();
    return !!el;
  },
  rows: () => Array.from(document.querySelectorAll('.modal .opt')).map((x) => (x.classList.contains('checked') ? '* ' : '') + x.childNodes[0].textContent + ' // ' + (x.querySelector('small') || { textContent: '' }).textContent),
  picks: () => store.get('subPicks', {}),
};

window.go = async (o) => {
  i18n.init('pt');
  store.saveSettings(Object.assign({ serverUrl: 'http://127.0.0.2:5298', localAddons: o.addons.map((x) => 'http://127.0.0.2:5299/os/' + x + '/manifest.json'), subtitlesAuto: true, subtitleLangs: ['pob', 'por'] }, o.set));
  if (o.picks) store.set('subPicks', o.picks);
  nav.install();
  await server.check();
  await addons.load(true);
  router.push({ el: document.createElement('div') });
  openPlayer({ isSeries: !!o.series, meta: { id: 'dev', type: 'movie', name: 'X' }, video: o.series || { id: 'dev' }, stream: o.streams[0], streams: o.streams, startTime: o.startTime || 0 });
};
