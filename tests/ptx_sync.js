/* ===== PTX · Đồng bộ OneDrive (Microsoft Graph) =====
 * Mỗi "bucket" là 1 file JSON trong thư mục OneDrive (employees, config, departments, projects, engineers, teams,
 * tasks, records/YYYY-MM). Trong file: { id: doc | {_del:true,_u} }. Gộp 3 chiều theo từng bản ghi
 * (local ↔ lần đồng bộ trước ↔ OneDrive), bản mới hơn (_u) thắng khi cùng sửa một bản ghi.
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

/* ---------- Graph: đọc/ghi file trong thư mục OneDrive ---------- */
const GRAPH = 'https://graph.microsoft.com/v1.0';
function enc(path) { return path.split('/').map(encodeURIComponent).join('/'); }

function createGraphRemote(o) { // o: {fetch, token(), driveId, itemId}
  const f = o.fetch;
  const base = () => GRAPH + '/drives/' + o.driveId + '/items/' + o.itemId;
  async function call(url, init) {
    const tok = await o.token();
    const h = Object.assign({ Authorization: 'Bearer ' + tok }, (init && init.headers) || {});
    const res = await f(url, Object.assign({}, init, { headers: h }));
    if (res.status === 401) { const e = new Error('Hết phiên đăng nhập Microsoft'); e.needLogin = true; e.status = 401; throw e; }
    return res;
  }
  async function fail(res, what) {
    let msg = ''; try { const j = await res.json(); msg = (j.error && (j.error.message || j.error.code)) || ''; } catch (e) {}
    const e = new Error(what + ' (' + res.status + ')' + (msg ? ': ' + msg : '')); e.status = res.status;
    const ra = res.headers && res.headers.get && res.headers.get('Retry-After'); if (ra) e.retryAfter = +ra;
    return e;
  }
  async function children(itemUrl) {
    const out = []; let url = itemUrl + '/children?$select=id,name,eTag,folder&$top=500';
    while (url) {
      const res = await call(url);
      if (!res.ok) throw await fail(res, 'Không đọc được danh sách OneDrive');
      const j = await res.json(); out.push(...(j.value || [])); url = j['@odata.nextLink'] || null;
    }
    return out;
  }
  return {
    async list() {
      const out = {};
      const top = await children(base());
      for (const it of top) {
        if (it.folder && it.name === 'records') {
          for (const c of await children(GRAPH + '/drives/' + o.driveId + '/items/' + it.id))
            if (/\.json$/.test(c.name)) out['records/' + c.name.replace(/\.json$/, '')] = { etag: c.eTag };
        } else if (!it.folder && /\.json$/.test(it.name)) out[it.name.replace(/\.json$/, '')] = { etag: it.eTag };
      }
      return out;
    },
    async get(name) {
      const meta = await call(base() + ':/' + enc(name) + '.json?$select=id,eTag');
      if (meta.status === 404) return null;
      if (!meta.ok) throw await fail(meta, 'Không đọc được ' + name);
      const m = await meta.json();
      const res = await call(base() + ':/' + enc(name) + '.json:/content');
      if (res.status === 404) return null;
      if (!res.ok) throw await fail(res, 'Không tải được ' + name);
      let map = {}; try { map = JSON.parse(await res.text() || '{}'); } catch (e) { map = {}; }
      return { map, etag: m.eTag };
    },
    async put(name, map, etag) {
      const body = JSON.stringify(map);
      const path = base() + ':/' + enc(name) + '.json';
      if (body.length > 3.5 * 1024 * 1024) {
        const s = await call(path + ':/createUploadSession', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) });
        if (!s.ok) throw await fail(s, 'Không tạo được phiên tải lên');
        const { uploadUrl } = await s.json();
        const bytes = new TextEncoder().encode(body); const CH = 320 * 1024 * 10; let last = null;
        for (let p = 0; p < bytes.length; p += CH) {
          const part = bytes.slice(p, Math.min(p + CH, bytes.length));
          const r = await f(uploadUrl, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + p + '-' + (p + part.length - 1) + '/' + bytes.length }, body: part });
          if (!r.ok && r.status !== 202) throw await fail(r, 'Lỗi tải lên ' + name);
          if (r.status !== 202) last = await r.json();
        }
        return last && last.eTag;
      }
      const headers = { 'Content-Type': 'application/json' };
      let url = path + ':/content';
      if (etag) headers['If-Match'] = etag; else url += '?@microsoft.graph.conflictBehavior=fail';
      const res = await call(url, { method: 'PUT', headers, body });
      if (!res.ok) throw await fail(res, 'Không ghi được ' + name);
      return (await res.json()).eTag;
    }
  };
}

const api = { stable, hash, strip, createEngine, createGraphRemote, GRAPH };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.PTXSyncCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
