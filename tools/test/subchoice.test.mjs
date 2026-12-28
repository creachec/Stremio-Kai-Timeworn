// Regras da escolha de legenda. Rodar: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/js/lib/subchoice.js';

const file = (name, info) => C.videoRelease({ behaviorHints: { filename: name } }, info);
let id = 0;
const sub = (name, more) => Object.assign({ id: String(++id), lang: 'pob', addon: 'OpenSubtitles v3', movieReleaseName: name, subtitleFileName: name + '.srt' }, more);
const cues = (n, step, text) => Array.from({ length: n }, (_, i) => ({ start: i * step, end: i * step + 2, text: text || 'Olá.' }));

const VIDEO = file('Some.Movie.2010.1080p.BluRay.x264-SPARKS.mkv');

test('lê as marcas do nome', () => {
  const p = C.parseRelease('Show.Name.S02E05.Title.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb.pt-BR.srt');
  assert.deepEqual([p.sources, p.group, p.service, p.res, p.episode], [['web'], 'NTb', 'Amazon', 1080, { season: 2, from: 5, to: 5 }]);
  assert.equal(C.parseRelease('Movie.2010.1080p.WEB-DL.H.264-playWEB').group, 'playWEB');
  assert.equal(C.parseRelease('Movie 1986 1080p BluRay x264-[YTS.AM]').group, 'YTS');
  assert.equal(C.parseRelease('Movie (1986) Criterion (1080p BluRay x265 10bit Tigole)').group, 'Tigole');
  assert.equal(C.parseRelease('Movie.2025.1080p.WEB.H264-AccomplishedYak_ptBR.srt').group, 'AccomplishedYak');
});

test('palavra do título não vira marca', () => {
  assert.deepEqual(C.parseRelease("Charlotte's Web 2006 DVDRip XviD-DoNE").sources, ['dvd']);
  assert.equal(C.parseRelease('Spider-Man').group, '');
  assert.equal(C.parseRelease('Movie.2010.WEB-DL').group, '');
  assert.equal(C.parseRelease('Uncut.Gems.2019.1080p.BluRay').edition, '');
  assert.equal(C.parseRelease('Mad.Max.1979.1080p.BluRay').service, '');
  assert.equal(C.parseRelease('The.Force.Awakens.2015').forced, false);
  assert.deepEqual(C.parseRelease('Show.S01E33.HDTV-.AnimesTelecine').sources, ['hdtv']);
});

test('episódio: formatos e faixa', () => {
  assert.deepEqual(C.episodeOf('Os Simpsons - T35E5 A Casa'), { season: 35, from: 5, to: 5 });
  assert.deepEqual(C.episodeOf('Gumball - 1x02 - The Assistant'), { season: 1, from: 2, to: 2 });
  assert.deepEqual(C.episodeOf('Show.S09E01-E20.DVDRip'), { season: 9, from: 1, to: 20 });
  assert.deepEqual(C.episodeOf('Show.S01E05.720p'), { season: 1, from: 5, to: 5 });
  assert.equal(C.episodeOf('Movie.1920x1080.x264'), null);
});

test('ordem: mesmo grupo, mesmo tipo, sem informação, outro tipo, gravação', () => {
  const list = [sub('Some.Movie.2010.TS.XviD-ABC'), sub('Some.Movie.2010.WEB-DL.x264-FGT'), sub('Some Movie'), sub('Some.Movie.2010.720p.BRRip.x264-YIFY'), sub('Some.Movie.2010.720p.BluRay.x264-SPARKS')];
  const r = C.rank(list, VIDEO);
  assert.deepEqual(r.map((x) => list.indexOf(x.sub)), [4, 3, 2, 1, 0]);
  assert.deepEqual(r.map((x) => x.fit), ['good', 'good', 'unknown', 'weak', 'no']);
});

test('uma legenda para vários grupos', () => {
  const r = C.rank([sub('BluRay.x264-OTHER / SPARKS')], VIDEO)[0];
  assert.equal(r.group, true);
  assert.equal(C.describe(r, VIDEO), 'BluRay · SPARKS');
});

test('campos do addon completam o nome', () => {
  const r = C.rank([sub('Some Movie', { releaseFormat: 'BluRay', releaseGroup: 'SPARKS' })], VIDEO)[0];
  assert.equal(r.fit, 'good');
});

test('quadros por segundo: 25 contra 23,976 é outra versão', () => {
  const v = file('Some.Movie.2010.1080p.BluRay.x264-SPARKS.mkv', { fps: 23.976 });
  const r = C.rank([sub('Some.Movie.2010.BluRay-A', { fpsMilli: 25000 }), sub('Some.Movie.2010.BluRay-B', { fpsMilli: 23976 })], v);
  assert.deepEqual(r.map((x) => [x.rel.fps, x.fit]), [[23.976, 'good'], [25, 'weak']]);
});

test('versão estendida não combina com a normal', () => {
  assert.notEqual(C.rank([sub('Some.Movie.2010.EXTENDED.1080p.BluRay.x264-SPARKS')], VIDEO)[0].fit, 'good');
});

test('nunca sozinhas: outro episódio, forçada, gravação', () => {
  const v = file('Show.S01E05.720p.WEB-DL-NTb.mkv', { season: 1, episode: 5 });
  const why = (n) => C.rank([sub(n)], v)[0].why;
  assert.equal(why('Show.S01E06.720p.WEB-DL-NTb'), 'episode');
  assert.equal(why('Show.S01E05.WEB-DL.pt-BR.forced'), 'forced');
  assert.equal(why('Show.S01E05.HDCAM'), 'cam');
  assert.equal(why('Show.S01E05.WEB-DL'), '');
});

test('anime: vale o número do arquivo ou o pedido', () => {
  const v = file('Show.S02E09.1080p.WEB-DL.mkv', { season: 1, episode: 33 });
  assert.equal(C.rank([sub('Show.S01E33.WEB-DL')], v)[0].why, '');
  assert.equal(C.rank([sub('Show.S02E09.WEB-DL')], v)[0].why, '');
});

test('nome do arquivo vale mais que o do pacote', () => {
  const v = C.videoRelease({ name: 'Addon\n1080p', title: 'Show.S01.COMPLETE.BluRay-PACK\nShow.S01E02.WEB-DL.x264-NTb.mkv\n10 GB', behaviorHints: { filename: 'Show.S01E02.WEB-DL.x264-NTb.mkv' } });
  assert.deepEqual([v.sources, v.group], [['web'], 'NTb']);
});

test('escolha: espera os lentos, menos quando já combina', () => {
  const good = C.rank([sub('Some.Movie.2010.BluRay-X')], VIDEO);
  const unknown = C.rank([sub('Some Movie')], VIDEO);
  assert.ok(C.pick(good, ['pob'], {}));
  assert.equal(C.pick(unknown, ['pob'], {}), null);
  assert.ok(C.pick(unknown, ['pob'], { waited: true }));
});

test('escolha: o idioma preferido continua na frente', () => {
  const r = C.rank([sub('Some.Movie.2010.1080p.BluRay.x264-SPARKS', { lang: 'por' }), sub('Some Movie')], VIDEO);
  assert.equal(C.pick(r, ['pob', 'por'], { done: true }).sub.lang, 'pob');
  assert.equal(C.pick(C.rank([sub('Some.Movie.forced')], VIDEO), ['pob'], { done: true }), null);
});

test('lembrada: a mesma; no outro episódio, o mesmo grupo', () => {
  const list = [sub('Some.Movie.2010.1080p.BluRay.x264-SPARKS'), sub('Some.Movie.2010.WEB-DL-FGT')];
  const saved = C.memory(C.rank(list, VIDEO)[1], 'tt1', VIDEO);
  const r = C.recall(C.rank(list, VIDEO), saved, 'tt1', { video: VIDEO });
  assert.equal(r.exact, true);
  assert.equal(r.item.sub, list[1]);
  assert.equal(C.recall(C.rank([list[0]], VIDEO), saved, 'tt1', {}), null); // ainda pode chegar
  assert.equal(C.recall(C.rank([list[0]], VIDEO), saved, 'tt1', { done: true }).exact, false);
  const v = file('Show.S01E02.WEB-DL.mkv');
  const next = [sub('Show.S01E02.WEB-DL-NTb'), sub('Show.S01E02.WEB-DL-FLUX')];
  const mem = { kind: 'addon', lang: 'pob', addon: 'OpenSubtitles v3', id: 'x', video: 'tt1:1:1', group: 'FLUX' };
  assert.equal(C.recall(C.rank(next, v, { remembered: mem }), mem, 'tt1:1:2', {}).item.sub, next[1]);
});

test('lembrada no formato antigo (só o idioma)', () => {
  const list = [sub('Some.Movie.2010.WEB-DL'), sub('Some.Movie.2010.BluRay')];
  assert.equal(C.recall(C.rank(list, VIDEO), { kind: 'addon', lang: 'pob' }, 'tt1', {}).item.sub, list[1]);
});

test('junta as de mesmo tempo ("g") e as de mesmo nome; "g" vazio não junta', () => {
  const list = [sub('A.BluRay-X', { g: '1' }), sub('B.BluRay-Y', { g: '1' }), sub('C.BluRay-Z', { g: '' }), sub('D.BluRay-W', { g: '' }), sub('C.BluRay-Z', { g: '7' })];
  const j = C.join(C.rank(list, VIDEO));
  assert.equal(j.length, 3);
  assert.equal(j.reduce((n, r) => n + 1 + r.more.length, 0), 5);
  assert.ok(C.join(C.rank(list, VIDEO), (r) => r.sub === list[1]).some((r) => r.sub === list[1] && r.more.length === 1));
});

test('lista curta: poucas linhas, a ligada sempre aparece', () => {
  const list = [];
  for (let i = 0; i < 20; i++) list.push(sub('Some Movie versao ' + i + 'a'));
  for (let i = 0; i < 9; i++) list.push(sub('Some.Movie.WEB-DL.' + i + 'a'));
  for (let i = 0; i < 9; i++) list.push(sub('Filme ' + i + 'x', { lang: 'eng' }));
  list.push(sub('Some.Movie.2010.BluRay-X'), sub('Filme PT', { lang: 'por' }));
  const r = C.rank(list, VIDEO);
  const s = C.shortList(r, ['pob', 'por']);
  assert.equal(s.length, 5); // 4 pt-BR + 1 pt-PT
  assert.equal(s[0].fit, 'good');
  assert.ok(C.shortList(r, ['pob', 'por'], (x) => x.sub === list[25]).some((x) => x.sub === list[25]));
});

test('arquivo baixado: poucas falas, passa do fim, acaba cedo, letras trocadas, sons', () => {
  assert.equal(C.checkFile(cues(30, 200), 7000).problem, 'forced');
  assert.equal(C.checkFile(cues(1000, 7), 5400).problem, 'longer');
  assert.equal(C.checkFile(cues(500, 7), 7000).problem, 'partial');
  assert.equal(C.checkFile(cues(1000, 7, 'n\ufffdo'), 7100).problem, 'broken');
  assert.deepEqual(C.checkFile(cues(1000, 7), 7100), { problem: '', hi: false });
  assert.equal(C.checkFile(cues(1000, 7, '[porta bate]'), 0).hi, true);
  assert.equal(C.checkFile([], 0).problem, 'broken');
});

test('addon que não informa nada não quebra', () => {
  const r = C.rank([{ id: 'x', lang: 'pob', url: 'http://a/x.srt' }], C.videoRelease(null))[0];
  assert.equal(r.fit, 'unknown');
  assert.equal(C.describe(r, C.videoRelease(null)), '');
});

// ---------- Casos achados na revisão ----------

const WEB = file('Some.Movie.2010.1080p.WEB-DL.H264-NTb.mkv');

test('lembrada: outro episódio nunca entra sozinha, e a escolha segue para o próximo idioma', () => {
  const v = file('Show.S01E02.1080p.WEB-DL.H264-NTb.mkv', { season: 1, episode: 2 });
  const list = [sub('Show.S01E05.1080p.WEB-DL.H264-NTb'), sub('Show.S01E02.1080p.WEB-DL.H264-NTb', { lang: 'por' })];
  const mem = { kind: 'addon', lang: 'pob', addon: 'OpenSubtitles v3', id: 'x', video: 'tt1:1:1', group: 'NTb' };
  const r = C.rank(list, v);
  assert.equal(C.recall(r, mem, 'tt1:1:2', { done: true, video: v }), null);
  assert.equal(C.pick(r, ['pob', 'por'], { done: true }).sub, list[1]);
});

test('episódio de 4 algarismos e contagem corrida de anime', () => {
  assert.deepEqual(C.episodeOf('One.Piece.S01E1100.WEBRip'), { season: 1, from: 1100, to: 1100 });
  assert.deepEqual(C.episodeOf('Show.S01E05 1080p'), { season: 1, from: 5, to: 5 });
  assert.deepEqual(C.episodeOf('Show S01E05 2010 720p'), { season: 1, from: 5, to: 5 });
  assert.equal(C.episodeOf('SPY-x-FAMILY-S01E0pt5.srt'), null);
  const v = file('One.Piece.S01E1100.1080p.WEB-DL.mkv', { season: 1, episode: 1100 });
  const why = (n) => C.rank([sub(n)], v)[0].why;
  assert.equal(why('ONE.PIECE.S38E1100.WEBRip.Netflix'), '');
  assert.equal(why('One.Piece.S01E1101.WEBRip'), 'episode');
});

test('nome com outra contagem de temporadas: o campo do addon evita o veto, mas não vira "combina"', () => {
  const v = file('Show.S02E01.1080p.NF.WEB-DL-NTb.mkv', { season: 2, episode: 1 });
  const field = { season: 2, episode: 1 };
  const one = (n, more) => C.rank([sub(n, more)], v)[0];
  assert.deepEqual([one('Show.S01E10.NF.WEB-DL-NTb', field).fit, one('Show.S01E10.NF.WEB-DL-NTb').why], ['weak', 'episode']);
  // Engano de quem enviou: mesma temporada, ou número que nenhuma contagem explica.
  assert.equal(one('Show.S02E04.WEB-DL', field).why, 'episode');
  assert.equal(one('Show.S01E01.WEB-DL', field).why, 'episode');
  assert.equal(one('Show.S03E03.WEB-DL', field).why, 'episode');
});

test('escolhida para uma fonte não é imposta em outra versão', () => {
  const list = [sub('Some.Movie.2010.1080p.BluRay.x264-SPARKS'), sub('Some.Movie.2010.1080p.WEB-DL.H264-NTb')];
  const saved = C.memory(C.rank(list, VIDEO)[0], 'tt1', VIDEO);
  assert.equal(saved.id, C.subKey(list[0]));
  const r = C.recall(C.rank(list, WEB), saved, 'tt1', { done: true, video: WEB });
  assert.deepEqual([r.exact, r.item.sub], [false, list[1]]);
  // De outra versão, mas escolhida com esta mesma fonte: respeita.
  const mine = C.memory(C.rank(list, WEB)[1], 'tt1', WEB);
  assert.deepEqual([C.recall(C.rank(list, WEB), mine, 'tt1', { video: WEB }).exact, C.recall(C.rank(list, WEB), mine, 'tt1', { video: WEB }).item.sub], [true, list[0]]);
});

test('mesmo número em dois addons são arquivos diferentes', () => {
  const list = [sub('Some.Movie.2010.1080p.BluRay.x264-SPARKS', { id: '1', addon: 'A' }), sub('Some.Movie.2010.720p.BluRay.x264-AMIABLE', { id: '1', addon: 'B' })];
  const facts = { [C.subKey(list[0])]: { problem: 'forced' } };
  assert.deepEqual(C.rank(list, VIDEO, { facts }).map((r) => [r.sub.addon, r.fit]), [['B', 'good'], ['A', 'no']]);
});

test('lista completa: o limite não esconde a ligada', () => {
  const list = [];
  for (let i = 0; i < 30; i++) list.push(sub('Some.Movie.' + i + 'a', { lang: i < 20 ? 'eng' : 'pob' }));
  const r = C.rank(list, VIDEO);
  assert.equal(C.fullList(r, ['pob'], 200).length, 30);
  assert.equal(C.fullList(r, ['pob'], 12)[0].sub.lang, 'pob');
  const cut = C.fullList(r, ['pob'], 12, (x) => x.sub === list[19]);
  assert.deepEqual([cut.length, cut[11].sub], [12, list[19]]);
});

test('outro ano é outro filme; número do título não conta', () => {
  const why = (video, name, info) => C.rank([sub(name)], file(video, info))[0].why;
  assert.equal(why('By.the.Sea.1915.1080p.BluRay.x265.mkv', 'By.the.Sea.2015.LiMiTED.1080p.BluRay.x264-VETO'), 'year');
  assert.equal(why('Dune.1984.1080p.BluRay.mkv', 'Dune.2021.1080p.BluRay.x264'), 'year');
  assert.equal(why('Dune.1080p.BluRay.mkv', 'Dune.2021.1080p.BluRay.x264', { year: 1984 }), 'year');
  assert.equal(why('Some.Movie.2010.1080p.BluRay.mkv', 'Some.Movie.2012.BluRay'), '');
  assert.equal(why('Some.Movie.2010.1080p.BluRay.mkv', 'Some.Movie.2013.BluRay'), 'year');
  assert.equal(why('Some.Movie.2010.1920x1080.BluRay.mkv', 'Some.Movie.BluRay'), '');
  assert.equal(why('2012.2009.1080p.BluRay.mkv', '2012.BluRay.x264'), '');
  assert.equal(why('2001.A.Space.Odyssey.1968.BluRay.mkv', '2001 A Space Odyssey BluRay'), '');
  assert.equal(why('Wonder.Woman.1984.2020.BluRay.mkv', 'Wonder.Woman.1984.BluRay'), '');
  assert.equal(why('WW84.2020.BluRay.mkv', 'Wonder.Woman.1984.BluRay', { year: 2020, title: 'Wonder Woman 1984' }), '');
  assert.equal(why('Blade.Runner.2049.2017.BluRay.mkv', 'Blade.Runner.2049.BluRay'), '');
  assert.equal(why('Show.2005.S10E01.1080p.WEB-DL.mkv', 'Show.S10E01.2017.WEB-DL'), '');
});

test('depois da espera mostra o que há, e troca quando chega algo de um degrau melhor', () => {
  const up = (list, now, prefs, more) => {
    const b = C.upgrade(C.rank(list, VIDEO), prefs, C.subKey(now), Object.assign({ waited: true }, more));
    return b && b.sub;
  };
  const weak = sub('Some.Movie.2010.WEB-DL');
  const good = sub('Some.Movie.2010.1080p.BluRay.x264-SPARKS');
  const good2 = sub('Some.Movie.2010.1080p.BluRay.x264-OTHER');
  const por = sub('Some.Movie.2010.1080p.BluRay.x264-SPARKS', { lang: 'por' });
  assert.equal(C.pick(C.rank([weak], VIDEO), ['pob'], {}), null);
  assert.equal(C.pick(C.rank([weak], VIDEO), ['pob'], { waited: true }).sub, weak);
  assert.equal(up([weak, good], weak, ['pob']), good);
  assert.equal(up([por, good], por, ['pob', 'por']), good);
  assert.equal(up([good2, good], good2, ['pob']), null); // mesmo degrau
  // Lembrada: não troca de idioma.
  assert.equal(up([por, good], por, ['pob', 'por'], { kept: true }), null);
});

test('arquivo com problema dá lugar ao próximo idioma', () => {
  const bad = sub('Some.Movie.2010.1080p.BluRay.x264-SPARKS');
  const por = sub('Some Movie', { lang: 'por' });
  const facts = { [C.subKey(bad)]: { problem: 'forced' } };
  const up = (list, kept) => C.upgrade(C.rank(list, VIDEO, { facts }), ['pob', 'por'], C.subKey(bad), { done: true, kept });
  assert.equal(up([bad, por]).sub, por);
  assert.equal(up([bad, por], true).sub, por);
  assert.equal(up([bad]), null);
});

test('"Blu.Ray" e "Blu Ray" são BluRay', () => {
  const v = file('3096.Days.2013.Blu.Ray.1080p.CINEMANIA.mkv');
  assert.deepEqual(v.sources, ['bluray']);
  assert.deepEqual(C.rank([sub('3096.Days.2013.WEB-DL'), sub('3096.Days.2013.1080p.BluRay.x264-CONTRiBUTiON')], v).map((r) => r.fit), ['good', 'weak']);
  assert.deepEqual(C.parseRelease('Movie 2010 Blu Ray 720p').sources, ['bluray']);
});
