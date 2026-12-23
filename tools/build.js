/* 준칙 원문 → junchik/<id>.json + junchik/index.json
   사용: node tools/build.js <원문 폴더> [id …]
   sources.json에서 file이 있고 원문 폴더에 그 파일이 있는 준칙만 다시 만든다. 나머지는 이미 만든 파일을 그대로 쓴다. */
const fs = require('fs'), path = require('path');
const { readFile, cut, check } = require('./extract.js');
const ROOT = path.join(__dirname, '..', 'junchik'), src = JSON.parse(fs.readFileSync(path.join(__dirname, 'sources.json'), 'utf8'));
const [dir, ...only] = process.argv.slice(2);
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const refs = p => ['board', 'ec', 'gae', 'req', 'vote', 'promul', 'keep', 'dist', 'diff'].map(k => p[k]).filter(x => /^제\d+조/.test(x || ''));

(async () => {
  const has = f => dir && f && fs.existsSync(path.join(dir, f)), corpus = [];
  for (const s of src.items) if (has(s.file) && !/\.pdf$/i.test(s.file)) corpus.push(await readFile(path.join(dir, s.file)));
  const list = []; let bad = 0;
  for (const s of src.items) {
    const out = path.join(ROOT, s.id + '.json');
    if (has(s.file) && (!only.length || only.includes(s.id))) {
      const r = cut(await readFile(path.join(dir, s.file), corpus)), c = check(r);
      if (r.odd.length) { console.log(`✗ ${s.id}: 순서가 어긋난 조문`, r.odd); bad++; }
      if (c.tocOnly.length) { console.log(`✗ ${s.id}: 목차에만 있는 조문`, c.tocOnly); bad++; }
      /* 연도별 부칙이 쌓여 있으면 가장 최근 것만 쓴다. */
      const buchik = r.buchik.split(/\n(?=[<〈]?\s*부\s*칙)/).pop();
      fs.writeFileSync(out, JSON.stringify({ id: s.id, sido: s.sido, name: s.name, ver: s.ver, date: s.date, src: s.src, arts: r.arts, buchik }));
      console.log(`✓ ${s.id} ${s.sido} 본문 ${r.arts.length}개 조, 목차와 비교 ${r.toc.length}개, 부칙 ${buchik.length}자`);
    }
    const j = JSON.parse(fs.readFileSync(out, 'utf8'));
    for (const x of refs(s.p)) { const no = +x.match(/^제(\d+)조/)[1], h = (x.match(/제(\d+)항/) || [])[1], a = j.arts.find(a => a.no === no && !a.ga); if (!a || (h && !a.text.includes(String.fromCharCode(0x245F + +h)))) { console.log(`✗ ${s.id}: ${x}를 본문에서 찾지 못함`); bad++; } }
    const { file, src: from, ...pub } = s;
    list.push({ ...pub, src: j.src, n: j.arts.length });
  }
  if (bad) { console.log(`문제 ${bad}건 — 목록(index.json)을 바꾸지 않았습니다`); process.exit(1); }
  fs.writeFileSync(path.join(ROOT, 'index.json'), JSON.stringify({ updated: today(), items: list, missing: src.missing }, null, 1) + '\n');
  console.log(`목록 저장: 수록 ${list.length}곳, 미확보 ${src.missing.length}곳`);
})();
