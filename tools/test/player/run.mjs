// Legendas e ponto de início no player de verdade, num navegador sem janela, com addons e servidor do PC de mentira.
// Rodar: npm run test:player [parte do nome]. Usa o Edge do Windows, ou o navegador (Chromium) de BROWSER.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const IP = '127.0.0.2';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Addons e servidor de mentira ----------

function film(len) {
  let seed = 1;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const out = [];
  for (let t = 20; t < len; ) {
    const d = 1 + 3 * rnd();
    out.push([t, t + d]);
    t += d + (rnd() < 0.2 ? 5 + 20 * rnd() : 0.1 + 2 * rnd());
  }
  return out;
}
const FULL = film(6900);
const srt = (cues, tag) => {
  const ts = (t) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace('.', ',');
  return cues.map(([a, b], i) => `${i + 1}\n${ts(a)} --> ${ts(b)}\n${tag} fala ${i + 1}\n`).join('\n');
};
const FILES = { 51: srt(FULL.slice(0, 20), 'S51'), 121: srt(film(7100), 'S121'), 122: srt(film(2300), 'S122') };

const S = (id, release, more) => Object.assign({ id: String(id), file: String(id), lang: 'pob', movieReleaseName: release, g: String(id) }, more);
const SPARKS = 'Filme.2010.1080p.BluRay.x264-SPARKS';
// caminho: [nome do addon, espera em ms, legendas]
const ADDONS = {
  episode: ['A', 200, [S(105, 'Show.S01E05.1080p.WEB-DL.H264-NTb'), S(102, 'Show.S01E02.1080p.WEB-DL.H264-NTb', { lang: 'por' })]],
  gone: ['A', 200, [S(404, SPARKS)]],
  late: ['B', 2500, [S(110, SPARKS)]],
  cuts: ['A', 200, [S(121, 'Filme.2010.Extended.Cut.1080p.BluRay.x264-SPARKS'), S(122, SPARKS)]],
  fewAndPt: ['A', 200, [S(51, SPARKS), S(75, SPARKS, { lang: 'por' })]],
  two: ['A', 200, [S(132, 'Filme.2010.1080p.WEB-DL.H264-NTb'), S(131, SPARKS)]],
  sameIdA: ['A', 200, [S(1, SPARKS, { file: '51' })]],
  sameIdB: ['B', 300, [S(1, 'Filme.2010.720p.BluRay.x264-AMIABLE', { file: '141' })]],
  many: ['A', 200, Array.from({ length: 120 }, (_, i) => S(200 + i, 'Filme.2010.1080p.BluRay.x264-G' + (100 + i), { lang: i < 30 ? 'pob' : 'eng' }))],
  web: ['A', 300, [S(71, 'Filme.2010.1080p.WEB-DL.x264-NTb')]],
  empty14s: ['B', 14000, []],
  late7s: ['B', 7000, [S(73, SPARKS)]],
};
const asked = [];
const www = {};

function answer(port, u, send) {
  const json = (o) => send(200, 'application/json', JSON.stringify(o));
  const text = (s) => send(200, 'text/plain; charset=utf-8', s);
  asked.push(u);
  let m;
  if ((m = u.match(/^\/os\/(\w+)\/manifest/))) return json({ id: m[1], name: ADDONS[m[1]][0], version: '1', resources: ['subtitles'], types: ['movie'], catalogs: [] });
  if ((m = u.match(/^\/os\/(\w+)\/subtitles/))) return setTimeout(() => json({ subtitles: ADDONS[m[1]][2].map((s) => ({ ...s, url: `http://${IP}:5299/sub/${s.file}.srt` })) }), ADDONS[m[1]][1]);
  if ((m = u.match(/^\/sub\/(\w+)\.srt/)) && m[1] !== '404') return text(FILES[m[1]] || srt(FULL, 'S' + m[1]));
  if (port === 5298 && u === '/settings') return json({ values: { serverVersion: 'x' } });
  if (port === 5298 && u.startsWith('/tracks/')) return setTimeout(() => json([{ type: 'video', codec: 'H264' }, { type: 'audio', lang: 'eng', codec: 'AAC' }, { type: 'text', lang: 'eng', codec: 'SRT', label: '' }]), 1500);
  if (port === 5298 && u.endsWith('/create')) return setTimeout(() => json({ guessedFileIdx: 0 }), 2500);
  if (www[u]) return send(200, u === '/' ? 'text/html' : 'text/javascript', www[u]);
  send(404, 'text/plain', '');
}
const servers = [5298, 5299].map((port) =>
  http
    .createServer((q, r) =>
      answer(port, decodeURIComponent(q.url), (code, type, body) => {
        r.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' });
        r.end(body);
      })
    )
    .listen(port, IP)
);

// ---------- Navegador ----------

const here = path.dirname(fileURLToPath(import.meta.url));
const define = Object.fromEntries(['DEVLOG', 'TMDB', 'MDBLIST', 'VERSION'].map((k) => [`__KAI_${k}__`, '""']));
const out = await build({ entryPoints: [path.join(here, 'page.js')], bundle: true, format: 'iife', write: false, charset: 'utf8', logLevel: 'error', define });
www['/page.js'] = out.outputFiles[0].text;
www['/'] = '<!DOCTYPE html><meta charset=utf-8><body><div id=app></div><div id=toast></div><script src=/page.js></script>';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kai-player-test-'));
const browser = spawn(process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--remote-debugging-port=9388', '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let tab;
for (let i = 0; i < 60 && !tab; i++) {
  await sleep(250);
  tab = await fetch('http://127.0.0.1:9388/json').then((r) => r.json()).then((l) => l.find((x) => x.type === 'page'), () => null);
}
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
const waiting = {};
let calls = 0;
const jsErrors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) waiting[m.id](m.result || m);
  else if (m.method === 'Runtime.exceptionThrown') jsErrors.push(JSON.stringify(m.params.exceptionDetails.exception));
};
const cdp = (method, params = {}) => new Promise((r) => { waiting[++calls] = r; ws.send(JSON.stringify({ id: calls, method, params })); });
async function run(expression) {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(expression.slice(0, 80) + ': ' + JSON.stringify(r.exceptionDetails.exception));
  return r.result.value;
}
await cdp('Runtime.enable');
await cdp('Page.enable');

// ---------- Ajudas dos casos ----------

const source = (name, file = 'v') => ({ behaviorHints: { filename: name }, name: name, title: name, url: `http://${IP}:5299/${file}.mkv` });
const BLURAY = source(SPARKS + '.mkv');
// Sem o número do arquivo: o servidor do PC leva 2,5 s para dizer o endereço.
const TORRENT = { name: 'TORRENT', title: 'TORRENT', infoHash: 'a'.repeat(40), sources: [] };

async function open(o) {
  await cdp('Page.navigate', { url: `http://${IP}:5299/` });
  for (let i = 0; i < 40 && !(await run('document.readyState === "complete" && !!window.go').catch(() => false)); i++) await sleep(100);
  await run('localStorage.clear()');
  asked.length = 0;
  await run('go(' + JSON.stringify({ streams: [BLURAY], ...o }) + ')');
}
const click = (txt) => run('K.click(' + JSON.stringify(txt) + ')');
const at = (s = 21) => run('K.at(' + s + ')').then((x) => x.replace(/ fala.*/, ''));
const files = () => asked.filter((u) => u.startsWith('/sub/')).map((u) => u.slice(5, -4)).filter((x, i, all) => all.indexOf(x) === i).join(' ');
async function until(fn, ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms && !(await fn())) await sleep(100);
  return Date.now() - t0;
}
// O texto na tela vira "want" e continua assim.
async function shows(want, ms) {
  await until(async () => (await at()) === want, ms);
  await sleep(700);
  assert.equal(await at(), want);
}
async function subsMenu() {
  await click('Legendas');
  await until(() => run('K.rows().length > 0'));
  return run('K.rows()');
}

const CASES = {
  async 'lembrada não traz outro episódio'() {
    await open({ addons: ['episode'], streams: [source('Show.S01E02.1080p.WEB-DL.H264-NTb.mkv')], series: { id: 'v2', season: 1, episode: 2 }, picks: { dev: { kind: 'addon', lang: 'pob', addon: 'A', id: 'A|99', video: 'v1', group: 'NTb' } } });
    await shows('S102');
  },
  async 'a primeira não baixa: usa a do addon que responde depois'() {
    await open({ addons: ['gone', 'late'] });
    await shows('S110');
    assert.deepEqual(await run('K.toasts'), []);
  },
  async 'nenhuma baixa: avisa uma vez'() {
    await open({ addons: ['gone'] });
    await sleep(5500);
    assert.deepEqual([await at(), await run('K.toasts')], ['', ['Não foi possível baixar a legenda.']]);
  },
  async 'trocou de fonte: a duração do vídeo anterior não conta'() {
    await open({ addons: ['cuts'], streams: [source(SPARKS + '.mkv', 'short'), source('Filme.2010.Extended.Cut.1080p.BluRay.x264-SPARKS.mkv', 'long')] });
    await sleep(3500);
    await shows('S122');
    await click('Fontes');
    await click('Extended');
    await shows('S121');
    await sleep(2500);
    assert.deepEqual([await at(), files()], ['S121', '122 121']);
  },
  async 'arquivo com problema: entra o próximo idioma'() {
    await open({ addons: ['fewAndPt'] });
    await shows('S75');
  },
  async 'escolhida numa fonte não é imposta em outra'() {
    await open({ addons: ['two'], streams: [BLURAY, source('Filme.2010.1080p.WEB-DL.H264-NTb.mkv', 'w')] });
    await subsMenu();
    await click('SPARKS');
    await shows('S131');
    await click('Fontes');
    await click('NTb');
    await shows('S132');
  },
  async 'mesmo número em dois addons'() {
    await open({ addons: ['sameIdA', 'sameIdB'] });
    await shows('S141');
    assert.equal((await subsMenu()).filter((x) => x[0] === '*').length, 1);
  },
  async 'mostrar todas mostra todas'() {
    await open({ addons: ['many'] });
    await sleep(1000);
    assert.ok((await subsMenu()).some((x) => x.includes('Mostrar todas (120)')));
    await click('Mostrar todas');
    assert.equal(await run('K.rows().length'), 120);
  },
  async 'addon lento não segura a legenda mais de 4 s'() {
    await open({ addons: ['web', 'empty14s'] });
    const ms = await until(at, 15000);
    assert.ok(ms > 3000 && ms < 6000, ms + ' ms');
  },
  async 'chegou depois uma que combina: troca'() {
    await open({ addons: ['web', 'late7s'] });
    await shows('S71');
    await shows('S73');
  },
  async 'trocar de fonte antes de começar não perde o ponto'() {
    await open({ addons: [], startTime: 1200000, streams: [BLURAY, TORRENT] });
    await sleep(100);
    await click('Fontes');
    await click('TORRENT');
    await until(async () => (await run('K.opened')).length === 2, 8000);
    await sleep(1500);
    assert.deepEqual(await run('K.jumps'), [1200]);
  },
  async 'avançar enquanto a outra fonte abre vale para ela'() {
    await open({ addons: [], streams: [BLURAY, TORRENT] });
    await sleep(1500);
    await run('K.at(1500)');
    await click('Fontes');
    await click('TORRENT');
    await sleep(100);
    await run("(() => { const e = new Event('keydown', { bubbles: true }); e.keyCode = 417; document.body.dispatchEvent(e); })()");
    await until(async () => (await run('K.opened')).length === 2, 8000);
    await sleep(1500);
    assert.deepEqual(await run('K.jumps'), [1510, 1510]);
  },
};

let failed = 0;
for (const name of Object.keys(CASES)) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  try {
    await CASES[name]();
    assert.deepEqual(jsErrors, []);
    console.log('ok    ' + name);
  } catch (e) {
    failed++;
    console.log('FALHA ' + name + '\n' + e.message);
  }
  jsErrors.length = 0;
}
ws.close();
browser.kill();
servers.forEach((s) => s.close());
await sleep(500);
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch (e) {
  /* o navegador ainda segura a pasta */
}
process.exit(failed ? 1 : 0);
