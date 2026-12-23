/* 준칙 원문 파일에서 본문 글자를 꺼내고, 목차와 대조하며 조문 단위로 나눈다. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const CFB = require('cfb'), pako = require('pako'), JSZip = require('jszip');

/* 한글 파일은 앱(index.html)의 추출 함수를 그대로 써서, 앱에서 올린 규약과 같은 방식으로 읽는다. */
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const from = html.indexOf('async function inflateRaw'), to = html.indexOf('async function parseDocx');
if (from < 0 || to < 0) throw new Error('index.html에서 한글 추출 함수를 찾지 못했습니다');
const app = vm.runInNewContext(html.slice(from, to) + '\n;({ parseHwp, parseHwpx })', { CFB, pako, JSZip, DataView, Uint8Array, String, Number, Error });

/* PDF는 줄이 바뀐 자리에 빈칸이 있었는지 알 수 없다. 한글 원문(다른 시·도 준칙)에서 같은 글자 이음을 찾아
   띄어 쓴 경우와 붙여 쓴 경우 중 많은 쪽을 따른다. 앞뒤를 길게 본 결과부터 쓰고, 끝내 못 찾으면 띄어 쓴다. */
function spacer(corpus) {
  const N = [[5, 5], [4, 4], [3, 3], [2, 3], [3, 2], [2, 2], [1, 2], [2, 1], [1, 1]], T = N.map(() => new Map());
  for (const doc of corpus) for (const line of doc.split('\n')) {
    const c = [], sp = [];
    for (const x of line.trim()) if (/\s/.test(x)) sp[c.length] = 1; else c.push(x);
    for (let i = 1; i < c.length; i++) N.forEach(([a, b], k) => {
      if (i < a || i + b > c.length) return;
      const key = c.slice(i - a, i).join('') + '|' + c.slice(i, i + b).join(''), v = T[k].get(key) || [0, 0];
      v[sp[i] ? 1 : 0]++; T[k].set(key, v);
    });
  }
  return (l, r) => {
    const a = [...l.replace(/\s/g, '')], b = [...r.replace(/\s/g, '')];
    for (let k = 0; k < N.length; k++) {
      const v = T[k].get(a.slice(-N[k][0]).join('') + '|' + b.slice(0, N[k][1]).join(''));
      if (v && v[0] !== v[1]) return v[1] > v[0];
    }
    return true;
  };
}
async function parsePdf(buf, corpus = []) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise, lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent(); let l = '';
    for (const it of tc.items) { l += it.str; if (it.hasEOL) { lines.push(l); l = ''; } }
    if (l) lines.push(l);
  }
  const chap = /^\s*제\s*\d+\s*(장|절)\s/, sep = spacer(corpus);
  const head = l => RE.test(l) || (chap.test(l) && l.trim().length < 45) || /^\s*([①-⑳]|\d+\.\s|\d+\)\s|[가-하][.)]\s|[*※○●▪-]\s|부\s*칙|[<〈【])/.test(l) || APPENDIX.test(l);
  const out = [];
  for (const l of lines) {
    if (!l.trim() || /^\s*-\s*\d+\s*-\s*$/.test(l)) continue;
    const prev = out[out.length - 1];
    if (prev != null && !head(l) && !(chap.test(prev) && prev.trim().length < 45) && !TOC.test(prev)) out[out.length - 1] = prev.trimEnd() + (/\s$/.test(prev) || /^\s/.test(l) || sep(prev, l) ? ' ' : '') + l.trim(); else out.push(l);
  }
  return out.join('\n');
}

const RE = /^\s*제\s*(\d+)\s*조\s*(?:의?\s*(\d+))?\s*(?:\(([^)]{1,60})\)|【([^】]{1,60})】|\[([^\]]{1,60})\]|〔([^〕]{1,60})〕|<([^>]{1,60})>)\s*(.*)$/;
const TOC = /(·{2,}|\.{3,}|…|\t\s*-?\s*\d+\s*-?\s*$)/;
const CH = /^\s*제\s*(\d+)\s*(장|절)(?:의\s*\d+)?\s*(.*)$/;
const BU = /^\s*[<〈[【《]?\s*부\s*칙/;
const APPENDIX = /^\s*[■□]?\s*[[【<〈(]?\s*(별표|별지|별첨)/;
const titleOf = m => (m[3] || m[4] || m[5] || m[6] || m[7]).trim().replace(/\s+/g, ' ');

function cut(txt) {
  /* 여는 괄호가 빠진 조 제목(「제27조입주자대표회의의 의결사항】」)은 괄호를 채워 읽는다. */
  const L = txt.replace(/\r/g, '').split('\n').map(l => l.replace(/\s+$/, '').replace(/^(\s*제\s*\d+\s*조(?:의\s*\d+)?)\s*(?=[^\s([【〔<][^([【〔<]{1,38}】)/, '$1【'));
  const toc = [];
  L.forEach(l => { const m = l.match(RE); if (m && TOC.test(l)) toc.push({ no: +m[1], ga: +(m[2] || 0), title: titleOf(m) }); });
  const st = L.findIndex(l => { const m = l.match(RE); return m && m[1] === '1' && !TOC.test(l) && /목\s*적/.test(titleOf(m)) && m[8].length > 20; });
  if (st < 0) throw new Error('「제1조(목적)」을 찾지 못했습니다');
  /* 쪽 번호 없이 제목만 늘어놓은 목차 */
  if (!toc.length) L.slice(0, st).forEach(l => { const m = l.match(RE); if (m && !m[8]) toc.push({ no: +m[1], ga: +(m[2] || 0), title: titleOf(m) }); });
  const inToc = new Set(toc.map(key));
  let ch = '';
  for (let i = st - 1; i >= 0 && i > st - 15; i--) if (CH.test(L[i]) && !TOC.test(L[i])) { ch = L[i].trim().replace(/\s+/g, ' '); break; }
  const arts = [], odd = []; let cur = null, bu = -1;
  for (let i = st; i < L.length; i++) {
    const l = L[i], s = l.trim(); if (!s) continue;
    if (BU.test(s) && arts.length > 20 && s.length < 60) { bu = i; break; }
    const c = l.match(CH);
    if (c && s.length < 45 && !/[.다]$/.test(s)) { if (c[2] === '장') ch = s.replace(/\s+/g, ' '); continue; }
    const m = l.match(RE);
    if (m) {
      const no = +m[1], ga = +(m[2] || 0), pv = arts[arts.length - 1];
      /* 가지조는 보통 「의2」부터지만 「제79조의1」처럼 1부터 매긴 준칙도 있다. */
      const next = !pv || (no === pv.no && (ga === pv.ga + 1 || (!pv.ga && ga === 2) || (ga > pv.ga && inToc.has(`${no}-${ga}`))) && ga > 0) || (no === pv.no + 1 && !ga);
      if (next) { cur = { no, ga, title: titleOf(m), ch, text: s }; arts.push(cur); continue; }
      /* 원문에 같은 조가 두 번 들어 있으면 하나만 둔다. */
      const same = arts.find(a => a.no === no && a.ga === ga);
      if (same && flat(s) === flat(same.text.split('\n')[0])) continue;
      odd.push(`제${pv.no}조${pv.ga ? '의' + pv.ga : ''} 다음 「${s.slice(0, 40)}」`);
    }
    if (cur) cur.text += '\n  ' + s;
  }
  let buchik = '';
  if (bu >= 0) {
    const B = L.slice(bu).filter(x => x.trim()), end = B.findIndex((l, i) => i > 0 && APPENDIX.test(l));
    buchik = B.slice(0, end > 0 ? end : 200).map(x => x.trim()).join('\n');
  }
  return { arts, toc, odd, buchik };
}
const flat = s => s.replace(/[\s․·ㆍ‧･]/g, '');
const key = a => `${a.no}-${a.ga}`, nm = a => `제${a.no}조${a.ga ? '의' + a.ga : ''}(${a.title})`;
function check(r) {
  const A = new Map(r.arts.map(a => [key(a), a])), T = new Map([...r.toc].reverse().map(a => [key(a), a])); // 부칙의 제1조가 본문 제1조를 덮지 않게 앞의 것을 쓴다
  return {
    tocOnly: r.toc.filter(a => !A.has(key(a))).map(nm), bodyOnly: T.size ? r.arts.filter(a => !T.has(key(a))).map(nm) : [],
    title: r.arts.filter(a => T.has(key(a)) && flat(T.get(key(a)).title) !== flat(a.title)).map(a => `${nm(a)} ≠ 목차 「${T.get(key(a)).title}」`), odd: r.odd
  };
}
async function readFile(p, corpus) {
  const buf = fs.readFileSync(p), ext = p.split('.').pop().toLowerCase();
  if (ext === 'hwp') return app.parseHwp(buf);
  if (ext === 'hwpx') return app.parseHwpx(buf);
  if (ext === 'pdf') return parsePdf(buf, corpus);
  throw new Error('지원하지 않는 형식: ' + p);
}
module.exports = { readFile, spacer, cut, check, nm };
if (require.main === module) (async () => {
  for (const p of process.argv.slice(2)) {
    const r = cut(await readFile(p)), c = check(r);
    console.log(`== ${path.basename(p)}: 본문 ${r.arts.length}개 조, 목차 ${r.toc.length}개, 부칙 ${r.buchik.length}자`);
    for (const [k, v] of Object.entries(c)) if (v.length) console.log(`   ${k}: ${v.join(' / ')}`);
  }
})();
