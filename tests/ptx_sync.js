/* ===== PTX · Đồng bộ OneDrive (Microsoft Graph) =====
 * Mỗi "bucket" là một nhóm bản ghi (employees, config, departments, projects, engineers, teams,
 * tasks, records/YYYY-MM). Trong file: { id: doc | {_del:true,_u} }. Gộp 3 chiều theo từng bản ghi
 * (local ↔ lần đồng bộ trước ↔ đám mây), bản mới hơn (_u) thắng khi cùng sửa một bản ghi.
 */
(function (root) {
'use strict';

/* ---------- tiện ích ---------- */
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
}
function hash(v) { // cyrb53
  const s = stable(v);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + '.' + s.length.toString(36);
}
function strip(d) { const o = {}; for (const k in d) if (k !== '_u' && k !== '_del') o[k] = d[k]; return o; }
const TOMB_DAYS = 90;

/* ---------- Bộ máy gộp ---------- */
function createEngine(o) {
  const { remote, adapter, kv } = o;
  const now = o.now || (() => new Date().toISOString());
  const log = o.log || (() => {});

  async function cycle(opts) {
    opts = opts || {};
    const snap = await adapter.snapshot();
    const list = await remote.list();
    const idx = (await kv.get('base-names')) || [];
    const names = new Set([...Object.keys(snap), ...Object.keys(list), ...idx]);
    const rep = { pushed: 0, pulled: 0, removed: 0, conflicts: 0, buckets: 0, applied: new Set(), blocked: [] };
    for (const name of names) {
      try { await syncBucket(name, snap[name] || {}, list[name], rep, opts); }
      catch (e) {
        if (e && e.massDelete) { rep.blocked.push(e.message); continue; }
        throw e;
      }
    }
    await kv.set('base-names', [...names].sort());
    return rep;
  }

  async function syncBucket(name, L, rinfo, rep, opts) {
    const B = (await kv.get('base:' + name)) || { map: {}, etag: null, init: false };
    const lh = {};
    for (const id in L) lh[id] = hash(L[id]);
    let localDiff = false;
    for (const id in lh) { const b = B.map[id]; if (!b || b.h !== lh[id]) { localDiff = true; break; } }
    if (!localDiff) for (const id in B.map) { if (B.map[id].h !== null && !(id in L)) { localDiff = true; break; } }
    if (B.init && rinfo && rinfo.etag === B.etag && !localDiff) return;
    if (B.init && !rinfo && !localDiff && Object.values(B.map).every(e => e.h === null)) return;

    const pend = (await kv.get('pend:' + name)) || {};
    for (let attempt = 0; attempt < 4; attempt++) {
      const rem = await remote.get(name);              // {map, etag} | null
      const R = rem ? rem.map : {};
      const result = {};
      const up = {}, rm = [];
      let needPush = !rem && false, conflicts = 0, nLocalDel = 0, nLive = 0;
      const ids = new Set([...Object.keys(L), ...Object.keys(R), ...Object.keys(B.map)]);
      for (const id of ids) { if (B.map[id] && B.map[id].h !== null) nLive++; }
      const stamp = now();
      for (const id of ids) {
        const l = L[id], r = R[id], b = B.map[id];
        const lHash = l !== undefined ? lh[id] : null;
        const bHash = b ? b.h : null;
        const rLive = r !== undefined && !r._del;
        const rHash = rLive ? hash(strip(r)) : null;
        const lChanged = lHash !== bHash;
        const rChanged = rHash !== bHash;
        if (!lChanged && !rChanged) { if (r !== undefined) result[id] = r; continue; }
        const takeLocal = () => {
          const u = pend[id] || stamp; pend[id] = u;
          if (l !== undefined) result[id] = Object.assign({}, l, { _u: u });
          else { result[id] = { _del: true, _u: u }; nLocalDel++; }
        };
        const takeRemote = () => {
          if (r === undefined) { return; }
          result[id] = r;
          if (r._del) { if (l !== undefined) rm.push(id); }
          else up[id] = strip(r);
        };
        if (lChanged && !rChanged) { takeLocal(); continue; }
        if (!lChanged && rChanged) { takeRemote(); if (r === undefined && l !== undefined) { rm.push(id); } continue; }
        // cả hai cùng đổi
        if (lHash === rHash) { if (r !== undefined) result[id] = r; continue; }   // cùng nội dung
        conflicts++;
        if (!B.init) { takeRemote(); continue; }                                  // lần đầu: bản trên OneDrive thắng
        const lu = pend[id] || stamp, ru = (r && r._u) || '';
        if (lu > ru) takeLocal(); else takeRemote();
      }
      // dọn bia mộ cũ
      const cut = new Date(Date.now() - TOMB_DAYS * 864e5).toISOString();
      for (const id in result) if (result[id]._del && String(result[id]._u) < cut) delete result[id];

      // phòng xóa nhầm hàng loạt
      if (!opts.allowMass && B.init && nLocalDel > Math.max(20, nLive * 0.5)) {
        const e = new Error('Phát hiện xóa hàng loạt ở "' + name + '" (' + nLocalDel + '/' + nLive + ' bản ghi). Chưa đồng bộ mục này.');
        e.massDelete = true; throw e;
      }
      // có gì cần đẩy lên?
      for (const id in result) {
        if (stable(result[id]) !== stable(R[id] === undefined ? null : R[id])) { needPush = true; break; }
      }
      if (!needPush) for (const id in R) if (!(id in result)) { needPush = true; break; }
      let newEtag = rem ? rem.etag : null;
      if (needPush && (Object.keys(result).length || rem)) {
        try { newEtag = await remote.put(name, result, rem ? rem.etag : null); }
        catch (e) { if (e && (e.status === 412 || e.status === 409) && attempt < 3) { log('xung đột ghi ' + name + ', thử lại'); continue; } throw e; }
        rep.pushed += Object.keys(result).filter(id => stable(result[id]) !== stable(R[id] === undefined ? null : R[id])).length;
      }
      const nUp = Object.keys(up).length;
      if (nUp || rm.length) { await adapter.apply(name, up, rm); rep.applied.add(name); rep.pulled += nUp; rep.removed += rm.length; }
      const map = {};
      for (const id in result) map[id] = { h: result[id]._del ? null : hash(strip(result[id])), u: result[id]._u };
      await kv.set('base:' + name, { map, etag: newEtag, init: true });
      await kv.set('pend:' + name, {});
      rep.conflicts += conflicts; rep.buckets++;
      return;
    }
  }
  return { cycle, syncBucket };
}

/* ---------- Firestore (REST): mỗi bản ghi = 1 document trong collection "ptx" ---------- */
const LIMIT = 1500;
const normTs = t => { const m = /^(.*?)(\.(\d+))?Z$/.exec(t || ''); return m ? m[1] + '.' + (m[3] || '').padEnd(9, '0') : (t || ''); };
const docIdOf = (b, i) => btoa(unescape(encodeURIComponent(b + '|' + i))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function createFirestoreRemote(o) { // o: {fetch, token(), projectId, kv}
  const f = o.fetch;
  const root = 'projects/' + o.projectId + '/databases/(default)/documents';
  const base = 'https://firestore.googleapis.com/v1/' + root;
  let cache = null, stale = false;
  async function load() { if (!cache) cache = (await o.kv.get('rc')) || { u: '1970-01-01T00:00:00Z', docs: {} }; }
  async function save() { await o.kv.set('rc', cache); }
  async function post(url, body) {
    const tok = await o.token();
    const res = await f(url, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return res.json();
    let j = {}; try { j = await res.json(); } catch (e) {}
    const er = (Array.isArray(j) ? j[0] : j).error || {};
    const e = new Error(er.message || ('HTTP ' + res.status)); e.status = res.status; e.code = er.status || '';
    if (res.status === 401) { e.needLogin = true; e.message = 'Phiên đăng nhập Firebase hết hạn'; }
    else if (res.status === 403 || e.code === 'PERMISSION_DENIED') { e.permission = true; e.message = 'Không có quyền truy cập dữ liệu: kiểm tra Firestore Rules và email đồng bộ'; }
    else if (res.status === 404) e.message = 'Chưa tạo Firestore Database trong dự án Firebase (hoặc sai projectId)';
    else if (res.status === 400 || res.status === 409 || res.status === 412) { if (/FAILED_PRECONDITION|ABORTED|ALREADY_EXISTS|NOT_FOUND/.test(e.code)) e.status = 412; }
    else if (res.status === 429) e.message = 'Vượt hạn mức Firestore miễn phí hôm nay, thử lại sau';
    throw e;
  }
  async function refresh() {
    await load(); let changed = false;
    for (;;) {
      const arr = await post(base + ':runQuery', { structuredQuery: { from: [{ collectionId: 'ptx' }],
        where: { fieldFilter: { field: { fieldPath: 'u' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: cache.u } } },
        orderBy: [{ field: { fieldPath: 'u' }, direction: 'ASCENDING' }], limit: LIMIT } });
      let n = 0, last = cache.u;
      for (const r of arr) {
        if (!r.document) continue; n++;
        const d = r.document, fl = d.fields || {}, id = d.name.split('/').pop();
        const u = fl.u && fl.u.timestampValue; let e; try { e = JSON.parse(fl.d.stringValue); } catch (x) { continue; }
        const prev = cache.docs[id];
        if (!prev || prev.t !== d.updateTime) changed = true;
        cache.docs[id] = { b: fl.b.stringValue, i: fl.i.stringValue, t: d.updateTime, u, e };
        if (u && normTs(u) > normTs(last)) last = u;
      }
      const moved = last !== cache.u; cache.u = last;
      if (n < LIMIT || !moved) break;
    }
    if (changed) await save();
    stale = false;
  }
  // "phiên bản" của một bucket = dấu vân tay của (id, updateTime) mọi document, không phụ thuộc thứ tự
  const fp = (did, d) => { let h = 5381; const x = did + d.t; for (let i = 0; i < x.length; i++) h = (Math.imul(h, 33) + x.charCodeAt(i)) | 0; return h >>> 0; };
  function summary() {
    const out = {};
    for (const did in cache.docs) {
      const d = cache.docs[did], o = out[d.b] || (out[d.b] = { n: 0, sum: 0, max: '' });
      o.n++; o.sum = (o.sum + fp(did, d)) % 4294967296; const u = normTs(d.u); if (u > o.max) o.max = u;
    }
    for (const b in out) out[b] = out[b].max + '#' + out[b].n + '#' + out[b].sum;
    return out;
  }
  function bucket(name) {
    const map = {}; let any = false;
    for (const id in cache.docs) { const d = cache.docs[id]; if (d.b !== name) continue; any = true; map[d.i] = d.e; }
    return any ? { map, ver: summary()[name] } : null;
  }
  return {
    async list() {
      await refresh(); const out = {}, sm = summary();
      for (const b in sm) out[b] = { etag: sm[b] };
      return out;
    },
    async get(name) {
      await load(); if (stale) await refresh();
      const b = bucket(name); return b ? { map: b.map, etag: b.ver } : null;
    },
    async put(name, map, etag) {
      await load();
      const cur = bucket(name);
      if ((cur ? cur.ver : null) !== (etag || null)) { stale = true; const e = new Error('bucket đã đổi'); e.status = 412; throw e; }
      const writes = [], meta = [];
      for (const id in map) {
        const did = docIdOf(name, id), prev = cache.docs[did];
        if (prev && stable(prev.e) === stable(map[id])) continue;
        const json = JSON.stringify(map[id]);
        if (json.length > 900000) throw new Error('Bản ghi "' + id + '" quá lớn (>900KB), không đồng bộ được. Hãy giảm kích thước ảnh.');
        writes.push({ update: { name: root + '/ptx/' + did, fields: { b: { stringValue: name }, i: { stringValue: id }, d: { stringValue: json } } },
          updateTransforms: [{ fieldPath: 'u', setToServerValue: 'REQUEST_TIME' }], currentDocument: prev ? { updateTime: prev.t } : { exists: false } });
        meta.push({ did, b: name, i: id, e: map[id] });
      }
      for (const did in cache.docs) { const d = cache.docs[did]; if (d.b === name && !(d.i in map)) { writes.push({ delete: root + '/ptx/' + did, currentDocument: { updateTime: d.t } }); meta.push({ did, del: true }); } }
      for (let p = 0; p < writes.length; p += 200) {
        let r;
        try { r = await post(base + ':commit', { writes: writes.slice(p, p + 200) }); }
        catch (e) { if (e.status === 412) stale = true; throw e; }
        r.writeResults.forEach((w, k) => {
          const m = meta[p + k];
          if (m.del) delete cache.docs[m.did];
          else cache.docs[m.did] = { b: m.b, i: m.i, t: w.updateTime, u: w.transformResults && w.transformResults[0] && w.transformResults[0].timestampValue, e: m.e };
        });
      }
      await save();
      const nb = bucket(name); return nb ? nb.ver : null;
    }
  };
}

const api = { stable, hash, strip, createEngine, createFirestoreRemote, docIdOf };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.PTXSyncCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
