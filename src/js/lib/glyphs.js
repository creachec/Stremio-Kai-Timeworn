// Símbolos que a fonte da TV não tem: viram um retângulo ou somem. O texto dos addons traz vários.
// Testa cada símbolo uma vez, desenhando fora da tela, e troca só os que faltam.
const SWAP = { '⚙': '·', '⏱': '🕒', '🎞': '🎬', '📽': '🎥', '🖥': '📺', '🗣': '🔊', '🧲': '🔗' };
const SYMBOL = /(?:\uD83C[\uDDE6-\uDDFF]){2}|(?:[\uD83C-\uD83E][\uDC00-\uDFFF]|[\u2190-\u2BFF])\uFE0F?/g;
const known = {};
let ctx = null;
let blanks = null;

function draw(s) {
  ctx.clearRect(0, 0, 90, 50);
  ctx.fillText(s, 5, 25);
  const d = ctx.getImageData(0, 0, 90, 50).data;
  let hash = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) hash = (hash * 31 + i + d[i] + d[i + 3]) | 0;
  return hash;
}

function missing(s) {
  if (known[s] !== undefined) return known[s];
  try {
    if (!ctx) {
      const c = document.createElement('canvas');
      c.width = 90;
      c.height = 50;
      ctx = c.getContext('2d');
      ctx.font = '700 24px ' + window.getComputedStyle(document.body).fontFamily;
      ctx.textBaseline = 'middle';
      // Nada desenhado, ou o desenho usado para códigos que não existem.
      blanks = [0, draw('\u0378'), draw('\uE123')];
    }
    known[s] = blanks.indexOf(draw(s)) >= 0;
  } catch (e) {
    known[s] = false;
  }
  return known[s];
}

function replace(sym) {
  const s = sym.replace('\uFE0F', '');
  if (s === '⚙' || missing(s)) {
    // Bandeira sem desenho: as letras do país (BR, PT).
    if (s.length === 4) return String.fromCharCode(s.charCodeAt(1) - 0xdde6 + 65, s.charCodeAt(3) - 0xdde6 + 65);
    const alt = SWAP[s];
    return alt && !missing(alt) ? alt : '';
  }
  return sym;
}

export function fixSymbols(text) {
  return String(text || '').replace(SYMBOL, replace);
}
