const C = require('./ptx_sync.js'); const assert = require('assert'); const FF = require('./fake_firestore.js');
const mkKv = () => { const m = new Map(); return { async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; }, async set(k, v) { m.set(k, JSON.stringify(v)); }, m }; };
global.btoa = global.btoa || (s => Buffer.from(s, 'binary').toString('base64')); global.unescape = global.unescape || require('querystring').unescape;
function device(fs) {
  const data = {}; const kv = mkKv();
  const adapter = { async snapshot() { const s = {}; for (const b in data) if (Object.keys(data[b]).length) s[b] = JSON.parse(JSON.stringify(data[b])); return s; },
    async apply(b, up, rm) { data[b] = data[b] || {}; rm.forEach(i => delete data[b][i]); Object.assign(data[b], JSON.parse(JSON.stringify(up))); } };
  const remote = C.createFirestoreRemote({ fetch: fs.fetch, token: async () => 'GOOD', projectId: 'p', kv });
  global.__t = (global.__t || 0);
  const eng = C.createEngine({ remote, adapter, kv, now: () => new Date(Date.UTC(2026, 11, 15, 1, 0, 0) + (++global.__t) * 1000).toISOString() });
  return { data, eng, kv, remote };
}
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };
(async () => {
  const fs = FF(), A = device(fs), B = device(fs);
  A.data.employees = { NV01: { maNV: 'NV01', hoTen: 'An' } }; A.data['records/2026-12'] = { r1: { id: 'r1', loai: 'in' }, r2: { id: 'r2', loai: 'out' } };
  let rep = await A.eng.cycle(); ok(rep.pushed === 3 && Object.keys(fs.docs).length === 3, 'A đẩy 3 document lên Firestore');
  rep = await B.eng.cycle(); ok(B.data.employees.NV01.hoTen === 'An' && Object.keys(B.data['records/2026-12']).length === 2, 'B kéo về đủ dữ liệu');
  const r0 = fs.stats.reads; await B.eng.cycle(); await A.eng.cycle();
  ok(fs.stats.reads - r0 <= 8, 'không đổi gì thì chỉ tốn rất ít lượt đọc (' + (fs.stats.reads - r0) + ')');
  // chỉ document đổi mới được ghi
  const c0 = fs.stats.commits; A.data['records/2026-12'].r1.loai = 'sửa'; await A.eng.cycle();
  const wrote = Object.values(fs.docs).filter(d => d.fields.d.stringValue.includes('sửa')).length;
  ok(fs.stats.commits - c0 === 1 && wrote === 1, 'sửa 1 bản ghi chỉ ghi 1 document');
  const r1 = fs.stats.reads; await B.eng.cycle();
  ok(B.data['records/2026-12'].r1.loai === 'sửa' && fs.stats.reads - r1 <= 6, 'B nhận bản sửa, chỉ đọc phần thay đổi (' + (fs.stats.reads - r1) + ' lượt)');
  // xung đột: B sửa trước khi nhận, A sửa sau -> bản sau thắng, hội tụ
  A.data.employees.NV01.hoTen = 'A sửa'; await A.eng.cycle();
  B.data.employees.NV01.hoTen = 'B sửa'; await B.eng.cycle(); await A.eng.cycle();
  ok(A.data.employees.NV01.hoTen === 'B sửa' && B.data.employees.NV01.hoTen === 'B sửa', 'xung đột: hội tụ về bản sửa sau');
  // xóa lan truyền
  delete A.data['records/2026-12'].r2; await A.eng.cycle(); await B.eng.cycle();
  ok(!B.data['records/2026-12'].r2, 'xóa lan truyền');
  // hai máy ghi cùng lúc: precondition làm lô đầu thất bại, engine tự gộp lại
  A.data.config = { a: { key: 'a', value: 1 } }; B.data.config = { b: { key: 'b', value: 2 } };
  await Promise.all([A.eng.cycle(), B.eng.cycle()]);
  await A.eng.cycle(); await B.eng.cycle(); await A.eng.cycle();
  ok(A.data.config.a && A.data.config.b && B.data.config.a && B.data.config.b, 'hai máy cùng ghi một nhóm: không mất dữ liệu nào');
  // máy mới tải toàn bộ
  const Cc = device(fs); await Cc.eng.cycle(); ok(Object.keys(Cc.data.employees).length === 1 && Cc.data['records/2026-12'].r1, 'máy mới tải đủ dữ liệu từ đầu');
  // mất quyền / token sai
  const bad = C.createFirestoreRemote({ fetch: fs.fetch, token: async () => 'BAD', projectId: 'p', kv: mkKv() });
  await assert.rejects(bad.list(), e => e.needLogin === true); ok(true, 'token sai -> needLogin');
  // Tiếng Việt + id lạ
  A.data.tasks = { 'job:x/y#1': { id: 'x/y#1', title: 'Họa viên ✓' } }; await A.eng.cycle(); await B.eng.cycle();
  ok(B.data.tasks['job:x/y#1'].title === 'Họa viên ✓', 'id có ký tự đặc biệt + tiếng Việt');
  console.log('\nALL ' + n + ' FIRESTORE TESTS PASSED');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
