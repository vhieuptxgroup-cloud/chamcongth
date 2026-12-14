const C = require('./ptx_sync.js'); const assert = require('assert');
// Graph giả: thư mục gốc id=ROOT, file lưu theo đường dẫn
const files = {}; let ver = 0; const log = [];
const fakeFetch = async (url, init = {}) => {
  init.method = init.method || 'GET'; log.push(init.method + ' ' + url.replace(C.GRAPH, ''));
  const H = init.headers || {}; const R = (st, body, hd) => ({ status: st, ok: st < 300, headers: { get: k => (hd || {})[k] || null }, json: async () => body, text: async () => typeof body === 'string' ? body : JSON.stringify(body) });
  if (H.Authorization !== 'Bearer T') return R(401, { error: { message: 'no' } });
  let m = url.match(/\/drives\/D\/items\/(\w+)\/children/);
  if (m) {
    const val = [];
    if (m[1] === 'ROOT') { const seen = new Set(); for (const p in files) { const [a, b] = p.split('/'); if (b) { if (!seen.has(a)) { seen.add(a); val.push({ id: 'F_' + a, name: a, folder: {} }); } } else val.push({ id: p, name: p, eTag: files[p].etag }); } }
    else { const dir = m[1].slice(2); for (const p in files) if (p.startsWith(dir + '/')) val.push({ id: p, name: p.slice(dir.length + 1), eTag: files[p].etag }); }
    return R(200, { value: val });
  }
  m = url.match(/\/drives\/D\/items\/ROOT:\/([^?]+?)(:\/content|:\/createUploadSession)?(\?.*)?$/);
  if (!m) return R(400, { error: { message: 'bad url ' + url } });
  const path = decodeURIComponent(m[1]); const f = files[path];
  if (!m[2]) return f ? R(200, { id: path, eTag: f.etag }) : R(404, {});
  if (init.method === 'GET') return f ? R(200, f.body) : R(404, {});
  if (init.method === 'PUT') {
    if (H['If-Match'] && (!f || f.etag !== H['If-Match'])) return R(412, { error: { message: 'etag' } });
    if (!H['If-Match'] && f && /conflictBehavior=fail/.test(url)) return R(409, { error: { message: 'exists' } });
    files[path] = { body: init.body, etag: '"v' + (++ver) + '"' }; return R(200, { eTag: files[path].etag });
  }
};
(async () => {
  const g = C.createGraphRemote({ fetch: fakeFetch, token: async () => 'T', driveId: 'D', itemId: 'ROOT' });
  assert.strictEqual(await g.get('employees'), null);
  const e1 = await g.put('employees', { A: { x: 1 } }, null);
  const e2 = await g.put('records/2026-12', { r: { id: 'r' } }, null);
  const l = await g.list(); assert.deepStrictEqual(Object.keys(l).sort(), ['employees', 'records/2026-12']);
  assert.strictEqual(l.employees.etag, e1);
  const got = await g.get('records/2026-12'); assert.deepStrictEqual(got.map, { r: { id: 'r' } }); assert.strictEqual(got.etag, e2);
  await assert.rejects(g.put('employees', {}, '"stale"'), e => e.status === 412);
  await assert.rejects(g.put('employees', { n: 1 }, null), e => e.status === 409);
  const e3 = await g.put('employees', { A: { x: 2 } }, e1); assert.notStrictEqual(e3, e1);
  // 401 -> needLogin
  const bad = C.createGraphRemote({ fetch: fakeFetch, token: async () => 'X', driveId: 'D', itemId: 'ROOT' });
  await assert.rejects(bad.list(), e => e.needLogin === true);
  // tiếng Việt trong tên file/nội dung
  await g.put('config', { 'ká': { value: 'Tiếng Việt ✓' } }, null); assert.strictEqual((await g.get('config')).map['ká'].value, 'Tiếng Việt ✓');
  console.log('GRAPH TESTS PASSED'); 
})().catch(e => { console.error('FAIL', e); process.exit(1); });
