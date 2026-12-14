const C = require('./ptx_sync.js');
const assert = require('assert');
global.__t = 0; let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('PASS', m); };

// ---- OneDrive giả (dùng chung bởi nhiều "máy") ----
function fakeDrive() {
  const files = {}; let ver = 1;
  const drive = { files, calls: [] };
  drive.remote = {
    async list() { const o = {}; for (const k in files) o[k] = { etag: files[k].etag }; return o; },
    async get(name) { const f = files[name]; return f ? { map: JSON.parse(f.body), etag: f.etag } : null; },
    async put(name, map, etag) {
      const f = files[name];
      if (etag && (!f || f.etag !== etag)) { const e = new Error('412'); e.status = 412; throw e; }
      if (!etag && f) { const e = new Error('409'); e.status = 409; throw e; }
      files[name] = { body: JSON.stringify(map), etag: '"' + (++ver) + '"' }; return files[name].etag;
    }
  };
  return drive;
}
function fakeDevice(drive, name) {
  const data = { employees: {}, records: {}, config: {} };   // bucket -> id -> doc
  const store = new Map();
  const kv = { async get(k) { return store.has(k) ? JSON.parse(store.get(k)) : null; }, async set(k, v) { store.set(k, JSON.stringify(v)); } };
  const adapter = {
    async snapshot() { const s = {}; for (const b in data) if (Object.keys(data[b]).length) s[b] = JSON.parse(JSON.stringify(data[b])); return s; },
    async apply(b, up, rm) { data[b] = data[b] || {}; rm.forEach(i => delete data[b][i]); Object.assign(data[b], JSON.parse(JSON.stringify(up))); }
  };
  const eng = C.createEngine({ remote: drive.remote, adapter, kv, now: () => new Date(Date.UTC(2026, 11, 14, 3, 0, 0) + (++global.__t) * 1000).toISOString() });
  return { data, eng, kv, name };
}
(async () => {
  const d = fakeDrive(), A = fakeDevice(d, 'A'), B = fakeDevice(d, 'B');
  // 1. A có dữ liệu -> đẩy lên; B trống -> nhận
  A.data.employees.NV01 = { maNV: 'NV01', hoTen: 'An' }; A.data.records.r1 = { id: 'r1', loai: 'Check-in' };
  A.data.config.k = { key: 'k', value: 1 };
  let rep = await A.eng.cycle(); ok(rep.pushed === 3, 'A đẩy 3 bản ghi (' + rep.pushed + ')');
  rep = await B.eng.cycle(); ok(B.data.employees.NV01.hoTen === 'An' && B.data.records.r1 && rep.pulled === 3, 'B nhận đủ dữ liệu');
  ok(!('_u' in B.data.employees.NV01), 'doc nhận về không dính _u');
  // 2. không đổi gì -> không ghi thêm
  const v = JSON.stringify(d.files); rep = await A.eng.cycle(); await B.eng.cycle(); ok(JSON.stringify(d.files) === v && rep.pushed === 0, 'không đổi thì không ghi lại');
  // 3. B thêm bản ghi, A sửa nhân viên khác -> cả hai gộp
  B.data.records.r2 = { id: 'r2', loai: 'Check-out' }; A.data.employees.NV01.hoTen = 'An Sửa';
  await B.eng.cycle(); await A.eng.cycle(); await B.eng.cycle();
  ok(A.data.records.r2 && B.data.employees.NV01.hoTen === 'An Sửa', 'gộp thay đổi hai phía');
  // 4. cùng sửa 1 bản ghi: bản sửa sau thắng
  A.data.employees.NV01.hoTen = 'Bản A'; await A.eng.cycle();
  B.data.employees.NV01.hoTen = 'Bản B'; await B.eng.cycle();     // B chưa nhận A, sửa sau
  await A.eng.cycle();
  ok(A.data.employees.NV01.hoTen === 'Bản B' && B.data.employees.NV01.hoTen === 'Bản B', 'xung đột: bản mới hơn thắng, hai máy giống nhau');
  // 5. xóa lan truyền
  delete A.data.records.r1; await A.eng.cycle(); await B.eng.cycle();
  ok(!B.data.records.r1 && B.data.records.r2, 'xóa ở A lan sang B');
  // 6. sửa ở A, xóa ở B (B xóa sau) -> xóa thắng
  A.data.records.r2.loai = 'Sửa'; await A.eng.cycle();
  delete B.data.records.r2; await B.eng.cycle(); await A.eng.cycle();
  ok(!A.data.records.r2 && !B.data.records.r2, 'sửa vs xóa: thao tác sau thắng');
  // 7. tạo lại id đã xóa
  A.data.records.r2 = { id: 'r2', loai: 'Mới' }; await A.eng.cycle(); await B.eng.cycle();
  ok(B.data.records.r2 && B.data.records.r2.loai === 'Mới', 'tạo lại bản ghi sau khi xóa');
  // 8. lần đầu hai máy đều có dữ liệu khác nhau -> hợp nhất, OneDrive thắng
  const d2 = fakeDrive(), P = fakeDevice(d2, 'P'), Q = fakeDevice(d2, 'Q');
  P.data.employees.X = { maNV: 'X', hoTen: 'từ P' }; P.data.employees.Y = { maNV: 'Y', hoTen: 'chỉ P' };
  await P.eng.cycle();
  Q.data.employees.X = { maNV: 'X', hoTen: 'từ Q' }; Q.data.employees.Z = { maNV: 'Z', hoTen: 'chỉ Q' };
  await Q.eng.cycle(); await P.eng.cycle();
  ok(Q.data.employees.X.hoTen === 'từ P' && Q.data.employees.Y && P.data.employees.Z, 'lần đầu: gộp hai tập, trùng id lấy bản trên OneDrive');
  // 9. chặn xóa hàng loạt
  const d3 = fakeDrive(), M = fakeDevice(d3, 'M');
  for (let i = 0; i < 60; i++) M.data.records['r' + i] = { id: 'r' + i };
  await M.eng.cycle();
  M.data.records = {};                                // local "mất sạch" (lỗi/IDB trống)
  rep = await M.eng.cycle(); ok(rep.blocked.length === 1 && Object.keys(JSON.parse(d3.files.records.body)).length === 60, 'xóa hàng loạt bị chặn, OneDrive còn nguyên');
  rep = await M.eng.cycle({ allowMass: true }); ok(Object.values(JSON.parse(d3.files.records.body)).every(x => x._del), 'xác nhận rồi mới xóa');
  // 10. 412 khi hai máy ghi cùng lúc -> tự thử lại
  const d4 = fakeDrive(), E = fakeDevice(d4, 'E'), F = fakeDevice(d4, 'F');
  E.data.config.a = { key: 'a', value: 1 }; await E.eng.cycle(); await F.eng.cycle();
  const realPut = d4.remote.put; let raced = false;
  d4.remote.put = async (n, m, e) => { if (!raced) { raced = true; F.data.config.b = { key: 'b', value: 2 }; const r = d4.remote.put; d4.remote.put = realPut; await F.eng.cycle(); } return realPut(n, m, e); };
  E.data.config.c = { key: 'c', value: 3 };
  await E.eng.cycle(); await F.eng.cycle(); await E.eng.cycle();
  ok(['a', 'b', 'c'].every(k => E.data.config[k] && F.data.config[k]), 'ghi đụng nhau (412) được gộp lại đủ cả ba');
  console.log('\nALL ' + n + ' ENGINE TESTS PASSED');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
