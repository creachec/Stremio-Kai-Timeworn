// Escolha da legenda: diz quais combinam com o arquivo que está tocando e qual vem primeiro.
// Regras puras (sem tela, sem rede, sem t()). Testes: tools/test/subchoice.test.mjs.
//
// Pesos: medidos em 183 legendas pt-BR conferidas contra a fala dos filmes. Mesmo tipo de fonte (BluRay, WEB...):
// 15 de 16 em sincronia; tipo diferente: 1 de 30; sem informação: 18 de 53. Por isso o tipo manda.
export const WEIGHTS = {
  source: 30, // BluRay / WEB / HDTV / DVD
  group: 25, // mesmo grupo soma; diferente não tira
  edition: 20, // versão estendida, do diretor...
  service: 8, // Netflix, Amazon...
  fps: 8,
  fpsPal: 15, // 25 contra 23,976/24: a legenda vai se afastando da fala
  words: 10, // palavras em comum no nome (0 a 1)
  res: 3,
  hi: 10, // descrição de sons: texto na tela sem ninguém falando
  machine: 40,
  remembered: 12, // mesmo grupo da legenda escolhida antes neste título
};

const LANG_END = /[._ \-\[(]+(pt[-_ ]?br|pob|ptb|pb|por(tuguese)?|pt|br|eng?|english|brazil\w*|portugu[eê]s\w*|legendado|forced|for[cç]ad[ao]|sdh|hi|cc|utf-?8)[\])]*([._ -]+#?\d{1,2})?$/i;
const EXT = /\.(srt|ass|ssa|vtt|sub|mkv|mp4|avi|m4v|ts|webm|mov|wmv)$/i;
const RELEASE_MARK = /\d{3,4}[pi]\b|[xh][. ]?26[45]|hevc|xvid|divx|blu[-. ]?ray|b[dr]rip|web|hdtv|dvd|remux|s\d{1,2}e\d{1,3}/i;
const NOT_GROUP = /^(dl|rip|ray|hd|hdr|ts|ma|x|es|\d{1,2})$/i;

function bare(name) {
  let s = String(name || '').trim();
  let before;
  do {
    before = s;
    s = s.replace(EXT, '').replace(LANG_END, '').trim();
  } while (s !== before);
  return s;
}

function groupOf(name) {
  const s = bare(name);
  const m = s.match(/-([A-Za-z0-9]{2,20})(?:[._ ]?\[[^\]]*\])?$/) || s.match(/\[([A-Za-z0-9]{3,15})(?:\.[A-Za-z]{2,3})?\]$/) || s.match(/\([^()]* ([A-Za-z0-9]{3,15})\)$/);
  if (!m || NOT_GROUP.test(m[1]) || !RELEASE_MARK.test(s.slice(0, m.index + (m[0][0] === '(' ? m[0].length : 0)))) return '';
  // "(1080p BluRay x265)": a última palavra é o formato, não o grupo.
  return (/\d/.test(m[1]) && RELEASE_MARK.test(m[1])) || /^(web|blu[-. ]?ray|hdtv|hevc|xvid|divx|dvd|remux|[bd][rv]?d?rip|aac|ac3|dts|ddp?|10bit)$/i.test(m[1]) ? '' : m[1];
}

// Tipos de fonte citados. Os nomes soltos (WEB, CAM, TS) só em maiúsculas, para não confundir com o título.
const SOURCES = [
  ['cam', /\btelesync|\btelecine|hd-?cam|cam-?rip|hd-?ts\b|hd-?tc\b/i],
  ['bluray', /blu[-. ]?ray|\bb[dr]-?rip|bd-?remux|\bremux\b|\bbdmv\b/i],
  ['web', /web[-. ]?(dl|rip)|\bweb[. ]+[xh]\.?26|\bhd-?rip\b|\bppv-?rip\b/i],
  ['hdtv', /\b(hd|pd|sd)tv(rip)?\b|\b(tv|sat|dsr)-?rip\b/i],
  ['dvd', /\bdvd|\bdvd-?(scr|rip)/i],
];
const LOOSE = [
  ['bluray', /\bBD\b/],
  ['web', /\bWEB\b/],
  ['cam', /\b(CAM|TS|TC)\b/],
];

function sourcesOf(s) {
  const hit = (list) => list.filter((x) => x[1].test(s)).map((x) => x[0]);
  const out = hit(SOURCES);
  return out.length ? out : hit(LOOSE).slice(0, 1);
}

const SERVICES = [
  ['Amazon', /\bAMZN\b|\bamazon\b/i],
  ['Netflix', /\bNF\b|\b[Nn]etflix\b|\bNETFLIX\b/],
  ['Disney+', /\bDSNP\b|disney\+?[. ]?(plus)?[. ]web/i],
  ['Max', /\bHMAX\b|\bMAX[. ]WEB/],
  ['Apple TV+', /\bATVP\b/i],
  ['Paramount+', /\bPMTP\b/i],
  ['Peacock', /\bPCOK\b/i],
  ['Hulu', /\bHULU\b/i],
  ['Crunchyroll', /\bCR[. ]WEB|crunchyroll/],
];

const EDITIONS = [
  ['director', /director'?s?[. _]?cut|vers[aã]o[. _]do[. _]diretor/i],
  ['extended', /extended[. _](cut|edition|version)|vers[aã]o[. _]estendida/i],
  ['final', /final[. _]cut/i],
  ['theatrical', /theatrical/i],
];
// Palavras que também podem estar no título: só valem depois do ano (ou do SxxEyy/resolução).
const EDITIONS_LATE = [
  ['extended', /\bextended\b/i],
  ['unrated', /\b(unrated|uncut|uncensored)\b/i],
  ['redux', /\bredux\b/i],
];

function editionOf(s) {
  const at = s.search(/[. _(\[](19|20)\d\d\b|s\d{1,2}e\d|\d{3,4}p/i);
  const late = at >= 0 ? s.slice(at) : '';
  const hit = EDITIONS.filter((x) => x[1].test(s))[0] || EDITIONS_LATE.filter((x) => x[1].test(late))[0];
  return hit && hit[0] !== 'theatrical' ? hit[0] : '';
}

// { season, from, to } de "S01E02", "S01E01-E02", "1x02", "T35E5"; null sem episódio no nome.
export function episodeOf(s) {
  let m = s.match(/\b[ST](\d{1,2})[. _-]*EP?[. _]?(\d{1,4})(?!\d|pt\d)(?:[-_ ]?E?P?(\d{1,4})\b(?!p))?/i);
  if (!m) m = s.match(/(?:^|[^\d])(\d{1,2})x(\d{2,3})(?!\d)()/i);
  if (!m) return null;
  const from = +m[2];
  const to = m[3] && +m[3] > from && +m[3] - from < 40 ? +m[3] : from;
  return { season: +m[1], from: from, to: to };
}

// Anos do filme citados no nome. Número logo no começo é o título ("2012", "1917"); numa série, só vale antes do SxxEyy.
function yearsOf(s) {
  const ep = s.search(/\b[ST]\d{1,2}[. _-]*E|\b\d{1,2}x\d{2}\b/i);
  const at = (ep > 0 ? s.slice(0, ep) : s).replace(/^[^a-z0-9]*(19|20)\d\d(?!\d)/i, '');
  return (at.match(/(^|[^\da-z])(19\d\d|20[0-3]\d)(?![\dpix])/gi) || []).map((x) => +x.slice(-4));
}

const NOISE = /^(srt|ass|mkv|mp4|avi|the|and|of|a|o|e|en|eng|por|pt|br|ptbr|pob|sub|subs|legendado)$/;
function wordsOf(s) {
  const seen = {};
  (s.toLowerCase().replace(/web[-. ]dl/g, 'webdl').replace(/blu[-. ]ray/g, 'bluray').match(/[a-z0-9à-ÿ]+/g) || []).forEach((w) => {
    if (!NOISE.test(w)) seen[w] = true;
  });
  return seen;
}

export function parseRelease(name) {
  const s = String(name || '').replace(/_/g, ' '); // "_" conta como letra em \b
  const res = s.match(/\b(2160|1080|720|576|480)[pi]/i);
  const fps = s.match(/\b(23[.,]976|24|25|29[.,]97|50|59[.,]94)[ ._]?fps\b/i);
  return {
    sources: sourcesOf(s),
    group: groupOf(name),
    service: (SERVICES.filter((x) => x[1].test(s))[0] || [''])[0],
    edition: editionOf(s),
    res: res ? +res[1] : /\b(4k|uhd)\b/i.test(s) ? 2160 : 0,
    fps: fps ? parseFloat(fps[1].replace(',', '.')) : 0,
    episode: episodeOf(s),
    years: yearsOf(s),
    forced: /\bforced\b|\bfor[cç]ad[ao]s?\b|foreign[. ]parts/i.test(s),
    hi: /\bSDH\b|hearing[. -]?impaired|closed[. -]?caption|\bsurdos\b/i.test(s) || /\b(HI|CC)\b/.test(s) || /[. ]hi$/.test(s.replace(EXT, '')),
    machine: /google[. ]?trad|google[. ]?trans|machine[. -]?trans|auto[. -]?trans|tradu[cç][aã]o[. ]autom|traduzid[oa][. ](por|com)[. ](ia|google|chatgpt)/i.test(s),
    words: wordsOf(s),
  };
}

// Junta o que cada nome diz: o primeiro que souber de cada coisa vale.
function mergeInfo(names) {
  const out = { sources: [], group: '', service: '', edition: '', res: 0, fps: 0, episode: null, years: [], forced: false, hi: false, machine: false, words: [], names: names };
  names.forEach((n) => {
    const p = parseRelease(n);
    out.words.push(p.words);
    out.years = out.years.concat(p.years);
    if (!out.sources.length) out.sources = p.sources;
    ['group', 'service', 'edition', 'res', 'fps', 'episode', 'forced', 'hi', 'machine'].forEach((k) => {
      if (!out[k]) out[k] = p[k];
    });
  });
  return out;
}

function lines(s) {
  return String(s || '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
}

// O arquivo que está tocando, pelo que a fonte informa. O nome do arquivo vale mais que o título, e o título
// (que pode ser o nome do pacote da temporada) mais que o nome curto do addon.
// info, quando se sabe: { season, episode, fps, year e title (do filme) }.
export function videoRelease(stream, info) {
  const st = stream || {};
  const file = (st.behaviorHints && st.behaviorHints.filename) || '';
  const text = lines(st.title).concat(lines(st.description));
  let url = '';
  const tail = String(st.url || '').split(/[?#]/)[0].match(/\/([^/]+\.(?:mkv|mp4|avi|m4v|webm))$/i);
  if (tail) {
    try {
      url = decodeURIComponent(tail[1]);
    } catch (e) {
      url = tail[1];
    }
  }
  const names = [file, url].concat(text, lines(st.name)).filter((x, i, all) => x && all.indexOf(x) === i);
  const v = mergeInfo(names);
  if (info && info.fps) v.fps = info.fps;
  if (info && info.year > 0) v.years.push(+info.year);
  // Número que faz parte do título ("Mulher-Maravilha 1984") não é o ano de outro filme.
  if (info && info.title) v.years = v.years.concat(yearsOf('- ' + info.title));
  // Episódio pedido e o do nome do arquivo (animes às vezes numeram diferente): os dois servem.
  v.episodes = [v.episode];
  v.asked = info && info.season !== undefined && isFinite(info.season) && isFinite(info.episode) ? { season: +info.season, from: +info.episode, to: +info.episode } : null;
  v.episodes.push(v.asked);
  v.episodes = v.episodes.filter(Boolean);
  return v;
}

// O que se sabe de uma legenda, pelos campos do OpenSubtitles v3 e de outros addons.
export function subRelease(s) {
  const names = [s.movieReleaseName, s.subtitleFileName, s.releaseName, s.release, s.fileName, s.filename, s.title, s.name, s.label].filter(
    (x, i, all) => x && typeof x === 'string' && all.indexOf(x) === i
  );
  const r = mergeInfo(names);
  if (!r.sources.length && s.releaseFormat) r.sources = sourcesOf(String(s.releaseFormat).toUpperCase());
  if (s.episode > 0 && s.season >= 0) r.field = { season: +s.season, episode: +s.episode };
  if (s.releaseGroup) r.group = String(s.releaseGroup);
  if (s.releaseOther && !r.service) r.service = parseRelease(String(s.releaseOther)).service;
  if (s.fpsMilli > 0) r.fps = s.fpsMilli / 1000;
  if (s.hearingImpaired === true || s.hi === true) r.hi = true;
  if (s.foreignPartsOnly === true || s.forced === true) r.forced = true;
  return r;
}

function overlap(a, b) {
  let both = 0;
  let all = Object.keys(a).length;
  Object.keys(b).forEach((w) => (a[w] ? both++ : all++));
  return all ? both / all : 0;
}

// O episódio do nome da legenda é o do vídeo? 'same' | 'maybe' | 'other'; '' sem episódio.
function episodeFit(sub, video) {
  const e = sub.episode;
  if (!e || !video.episodes.length) return '';
  // De 100 em diante é a contagem corrida de anime: a temporada do nome não importa.
  if (video.episodes.some((v) => (v.season === e.season || e.from >= 100) && v.from <= e.to && v.to >= e.from)) return 'same';
  // O addon diz que é este episódio, e o nome conta as temporadas de outro jeito (S01E10 = S02E01): temporada menor
  // com número maior, ou o contrário. Fora disso é engano de quem enviou (S03E03 no lugar do S01E01).
  const f = sub.field;
  const a = video.asked;
  if (f && a && f.season === a.season && f.episode === a.from && (e.season - a.season) * (e.from - a.from) < 0) return 'maybe';
  return 'other';
}

// Os dois nomes dizem o ano e não batem: outro filme de mesmo nome. Até 2 anos é normal
// (estreia em outro país, engano de quem enviou: há legenda certa de um filme de 2012 com "2014" no nome).
function otherYear(sub, video) {
  return !!(sub.years.length && video.years.length) && !sub.years.some((a) => video.years.some((b) => Math.abs(a - b) <= 2));
}

/**
 * Compara a legenda com o vídeo.
 * fit: 'good' (mesma versão) | 'unknown' (falta informação) | 'weak' (outra versão) | 'no' (nunca sozinha)
 * why: motivo do 'no': 'episode' | 'year' | 'forced' | 'cam' | 'file' (o texto baixado tem problema)
 * facts (opcional, depois de baixar): { problem, hi } de checkFile().
 */
export function score(sub, video, facts) {
  const W = WEIGHTS;
  const f = facts || {};
  const common = video.sources.filter((x) => sub.sources.indexOf(x) >= 0);
  const known = video.sources.length && sub.sources.length;
  const source = !known ? 0 : common.length ? 1 : -1;
  let n = W.source * source;
  let conflict = false;

  // Procura o grupo do vídeo em todos os nomes: uma legenda pode servir para vários ("ArGoNAuTS / LUSi").
  const g = video.group.toLowerCase();
  const group = !!g && (sub.group.toLowerCase() === g || (g.length > 2 && sub.words.some((w) => w[g])));
  if (group) n += W.group;

  if (video.edition && video.edition === sub.edition) n += W.edition;
  else if ((sub.edition && (video.edition || video.sources.length)) || (video.edition && sub.sources.length)) {
    n -= W.edition;
    conflict = true;
  }
  if (video.service && sub.service) {
    const same = video.service === sub.service;
    n += same ? W.service : -W.service;
    if (!same) conflict = true;
  }
  let pal = false;
  if (video.fps && sub.fps) {
    pal = (Math.abs(video.fps - 25) < 0.1 || Math.abs(sub.fps - 25) < 0.1) && Math.abs(video.fps - sub.fps) > 0.5;
    const same = Math.abs(video.fps - sub.fps) < 0.1;
    n += same ? W.fps : pal ? -W.fpsPal : -W.fps;
    if (!same) conflict = true;
  }
  if (video.res && sub.res) n += video.res === sub.res ? W.res : -W.res;
  let best = 0;
  video.words.forEach((a) => sub.words.forEach((b) => (best = Math.max(best, overlap(a, b)))));
  n += W.words * best;
  const hi = sub.hi || !!f.hi;
  if (hi) n -= W.hi;
  if (sub.machine) n -= W.machine;

  let why = '';
  const ep = episodeFit(sub, video);
  if (ep === 'other') why = 'episode';
  else if (otherYear(sub, video)) why = 'year';
  else if (sub.forced && !video.forced) why = 'forced';
  else if (sub.sources[0] === 'cam' && video.sources[0] !== 'cam') why = 'cam';
  else if (f.problem) why = f.problem === 'forced' ? 'forced' : 'file';

  let fit = 'unknown';
  if (why) fit = 'no';
  else if (source < 0 || sub.machine || pal || ep === 'maybe' || (conflict && !common.length)) fit = 'weak';
  else if ((source > 0 || group) && !conflict) fit = 'good';
  return { score: n, fit: fit, why: why, hi: hi, group: group };
}

const FIT_ORDER = { good: 0, unknown: 1, weak: 2, no: 3 };

function lang(x) {
  return String(x || '').toLowerCase();
}

// Com o addon: dois addons podem usar o mesmo número para arquivos diferentes.
export function subKey(s) {
  return (s.addon || '') + '|' + (s.id || s.url);
}

/**
 * Lista com tudo o que o menu e a escolha automática precisam, melhor primeiro:
 * [{ sub, rel, score, fit, why, hi }]. Empate: ordem do addon.
 * o: { facts: { chave: fatos }, remembered: { group } }
 */
export function rank(list, video, o) {
  const opt = o || {};
  const liked = lang(opt.remembered && opt.remembered.group);
  return (list || [])
    .map((s, i) => {
      const rel = subRelease(s);
      const facts = opt.facts && opt.facts[subKey(s)];
      const r = score(rel, video, facts);
      r.sub = s;
      r.rel = rel;
      r.at = i;
      if (liked && lang(rel.group) === liked) r.score += WEIGHTS.remembered;
      return r;
    })
    .sort((a, b) => FIT_ORDER[a.fit] - FIT_ORDER[b.fit] || b.score - a.score || a.at - b.at);
}

/**
 * Escolha automática. ranked: saída de rank(); prefs: idiomas em ordem.
 * o.done: todos os addons responderam; o.waited: já se esperou o bastante pelos lentos.
 * Ordem: 1º idioma (que combine, que não se saiba, de outra versão) > próximo idioma.
 * Devolve o item escolhido ou null (esperar mais, ou nada serve). O que chegar depois passa por upgrade().
 */
export function pick(ranked, prefs, o) {
  for (let p = 0; p < prefs.length; p++) {
    const best = ranked.filter((r) => lang(r.sub.lang) === lang(prefs[p]) && r.fit !== 'no')[0];
    if (best && best.fit === 'good') return best;
    if (!o.done && !o.waited) return null; // um addon lento ainda pode trazer algo melhor
    if (best) return best;
  }
  return null;
}

// Degrau de pick() em que a legenda está: menor é melhor.
function tier(r, prefs) {
  if (r.fit === 'no') return Infinity;
  const p = prefs.map(lang).indexOf(lang(r.sub.lang));
  return (p < 0 ? prefs.length : p) * 10 + FIT_ORDER[r.fit];
}

// x é melhor que y? Mesmo idioma: a ordem de rank(); senão, o degrau de pick(). Sem y, sim.
export function beats(ranked, prefs, x, y) {
  if (!y) return true;
  if (lang(x.sub.lang) === lang(y.sub.lang)) return ranked.indexOf(x) < ranked.indexOf(y);
  return tier(x, prefs) < tier(y, prefs);
}

/**
 * Há algo melhor que a que está na tela (key)? Só conta degrau: entre duas do mesmo degrau, não troca.
 * o: como em pick(), mais kept: a escolha veio da lembrança do usuário, então mantém o idioma dela
 * (a não ser que o arquivo tenha problema).
 */
export function upgrade(ranked, prefs, key, o) {
  const mine = ranked.filter((r) => subKey(r.sub) === key)[0];
  const stay = o.kept && mine && mine.fit !== 'no';
  const best = pick(stay ? ranked.filter((r) => lang(r.sub.lang) === lang(mine.sub.lang)) : ranked, stay ? [mine.sub.lang] : prefs, o);
  if (!best || (mine && tier(best, prefs) >= tier(mine, prefs))) return null;
  return best;
}

/**
 * Legenda lembrada deste título. saved: o que memory() guardou (os antigos só têm lang).
 * Devolve { item, exact } ou null. exact: a mesma legenda que o usuário escolheu, não se mexe nela. Em outra fonte do mesmo filme, só é "exact" se não for de outra versão.
 * o: { done, video: videoRelease() }
 */
export function recall(ranked, saved, videoId, o) {
  const same = ranked.filter((r) => lang(r.sub.lang) === lang(saved.lang));
  if (saved.id && saved.video === videoId) {
    const it = same.filter((r) => subKey(r.sub) === saved.id && (!saved.addon || r.sub.addon === saved.addon))[0];
    const sameSource = !!saved.release && saved.release === releaseName(o.video);
    if (it && (sameSource || it.fit === 'good' || it.fit === 'unknown')) return { item: it, exact: true };
    if (!it && !o.done) return null; // o addon dela pode ainda não ter respondido
  }
  const fine = same.filter((r) => r.fit !== 'no');
  const it = fine.filter((r) => (!saved.addon || r.sub.addon === saved.addon) && (o.done || r.fit !== 'weak'))[0] || (o.done && fine[0]) || null;
  return it ? { item: it, exact: false } : null;
}

function releaseName(video) {
  return (video && video.names[0]) || '';
}

export function memory(item, videoId, playing) {
  const s = item.sub;
  return { kind: 'addon', lang: s.lang || '', addon: s.addon || '', id: subKey(s), video: videoId, group: item.rel.group, release: releaseName(playing) };
}

// ---------- Menu ----------

function plain(s) {
  return bare(s).toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, ' ').trim();
}

// Mesma marcação de tempo: o campo "g" do OpenSubtitles agrupa por isso (não é número de downloads).
// Vazio não agrupa. Forçada e com descrição de sons nunca se juntam às outras.
function sameFile(a, b) {
  if (a.why !== b.why || a.hi !== b.hi || lang(a.sub.lang) !== lang(b.sub.lang)) return false;
  if (a.sub.g && a.sub.addon === b.sub.addon && String(a.sub.g) === String(b.sub.g)) return true;
  const x = plain(a.rel.names[0]);
  return !!x && x === plain(b.rel.names[0]);
}

// Junta quase iguais; fica a melhor de cada grupo, com as outras em "more".
// keep(item): esta aparece sempre como a do grupo (a que está ligada).
export function join(ranked, keep) {
  const out = [];
  ranked.forEach((r) => {
    const hit = out.filter((x) => sameFile(x, r) || x.more.some((m) => sameFile(m, r)))[0];
    if (!hit) return out.push(Object.assign({}, r, { more: [] }));
    if (keep && keep(r)) {
      const more = hit.more.concat([Object.assign({}, hit, { more: undefined })]);
      out[out.indexOf(hit)] = Object.assign({}, r, { more: more });
    } else hit.more.push(r);
  });
  return out;
}

const MAX_ROWS = 4;

/**
 * Lista curta do menu: até 4 do 1º idioma (as que combinam; as sem informação completam) e a melhor de
 * cada outro idioma preferido. As de outra versão só entram se não houver nada melhor. A ligada sempre aparece.
 */
export function shortList(ranked, prefs, keep) {
  const joined = join(ranked, keep);
  const out = [];
  const langs = prefs.length ? prefs : joined.map((r) => lang(r.sub.lang)).filter((x, i, all) => all.indexOf(x) === i).slice(0, MAX_ROWS);
  langs.forEach((p, i) => {
    const same = joined.filter((r) => lang(r.sub.lang) === lang(p));
    const usable = same.filter((r) => r.fit !== 'no');
    const fine = usable.filter((r) => r.fit !== 'weak');
    const max = i || !prefs.length ? 1 : MAX_ROWS;
    const good = fine.filter((r) => r.fit === 'good').length;
    // Com 2 ou mais que combinam, as sem informação só alongariam a lista.
    const rows = fine.length ? fine.slice(0, good >= 2 ? Math.min(good, max) : max) : usable.slice(0, i ? 1 : 2);
    rows.forEach((r) => out.push(r));
  });
  if (keep) joined.filter((r) => keep(r) && out.indexOf(r) < 0).forEach((r) => out.push(r));
  return out;
}

const SOURCE_NAMES = { bluray: 'BluRay', web: 'WEB', hdtv: 'TV', dvd: 'DVD', cam: 'CAM' };

// "BluRay · GRUPO · Netflix"; sem grupo nem serviço, o nome da legenda; '' se o addon não disse nada.
export function describe(item, video) {
  const r = item.rel;
  const src = r.sources.filter((x) => video && video.sources.indexOf(x) >= 0)[0] || r.sources[0];
  const group = item.group && video && video.group ? video.group : r.group;
  // Só "BluRay" não diferencia uma da outra: aí vai o nome.
  if (group || (src && r.service)) return [src ? SOURCE_NAMES[src] : '', group, r.service].filter(Boolean).join(' · ');
  return bare(r.names[0] || '').replace(/[._]+/g, ' ') || (src ? SOURCE_NAMES[src] : '');
}

/**
 * Lista completa do menu: idiomas preferidos primeiro, no máximo "max". A ligada (keep) nunca fica de fora.
 */
export function fullList(ranked, prefs, max, keep) {
  const place = (r) => {
    const i = prefs.indexOf(lang(r.sub.lang));
    return i < 0 ? prefs.length : i;
  };
  const all = ranked.map((r, i) => ({ r: r, i: i, p: place(r) })).sort((a, b) => a.p - b.p || a.i - b.i).map((x) => x.r);
  const out = all.slice(0, max);
  const on = keep && all.slice(max).filter(keep)[0];
  if (on) out[max - 1] = on;
  return out;
}

// ---------- Depois de baixar ----------

/**
 * Problemas que só o arquivo mostra. duration em segundos (0 = não se sabe).
 * problem: 'forced' (poucas falas) | 'longer' (passa do fim do vídeo: outra versão) | 'partial' (acaba cedo: CD1) |
 *          'broken' (letras trocadas) | ''
 * hi: tem descrição de sons ("[porta bate]"), que aparece sem ninguém falando.
 */
export function checkFile(cues, duration, language) {
  const n = cues.length;
  const out = { problem: '', hi: false };
  if (!n) return Object.assign(out, { problem: 'broken' });
  const last = cues[n - 1].start;
  const len = duration > 0 && isFinite(duration) ? duration : 0;
  let sounds = 0;
  let bad = 0;
  const latin = /^(pob|por|pt|eng|en|spa|es|fre|fra|ita|ger|deu)/i.test(language || '');
  for (let i = 0; i < n; i++) {
    const x = cues[i].text.replace(/<[^>]+>/g, '').trim();
    if (/^[-–\s]*[\[(][^\])]{2,}[\])][.\s]*$/.test(x)) sounds++;
    if (/\ufffd/.test(x) || (latin && /[\u0400-\u04ff]/.test(x))) bad++;
  }
  out.hi = sounds / n > 0.04;
  if (bad / n > 0.1) out.problem = 'broken';
  else if (n < 90 && Math.max(last, len) > 1200) out.problem = 'forced';
  else if (len && last > len + 60) out.problem = 'longer';
  else if (len > 1200 && last < len * 0.6) out.problem = 'partial';
  return out;
}
