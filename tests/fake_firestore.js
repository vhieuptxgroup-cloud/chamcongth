// Firestore giả (REST) dùng cho kiểm thử: runQuery, commit với precondition + REQUEST_TIME
module.exports = function fakeFirestore() {
  const docs = {}; let clock = Date.parse('2026-12-15T00:00:00Z'); const stats = { reads: 0, commits: 0 };
  const iso = ms => new Date(ms).toISOString().replace('Z', '123Z');
  const fetch = async (url, init = {}) => {
    const R = (st, body) => ({ status: st, ok: st < 300, headers: { get: () => null }, json: async () => body });
    if (init.headers.Authorization !== 'Bearer GOOD') return R(401, { error: { message: 'bad token' } });
    const body = JSON.parse(init.body);
    if (url.endsWith(':runQuery')) {
      const since = body.structuredQuery.where.fieldFilter.value.timestampValue, lim = body.structuredQuery.limit;
      const norm = t => t.replace(/Z$/, '').padEnd(30, '0');
      let list = Object.values(docs).filter(d => norm(d.fields.u.timestampValue) >= norm(since)).sort((a, b) => norm(a.fields.u.timestampValue) < norm(b.fields.u.timestampValue) ? -1 : 1).slice(0, lim);
      stats.reads += Math.max(1, list.length);
      return R(200, list.length ? list.map(d => ({ document: d })) : [{ readTime: 'x' }]);
    }
    if (url.endsWith(':commit')) {
      stats.commits++; clock += 1000;
      for (const w of body.writes) {                          // kiểm tra precondition cả lô trước
        const name = (w.update || {}).name || w.delete, d = docs[name], c = w.currentDocument || {};
        if (c.exists === false && d) return R(409, { error: { status: 'ALREADY_EXISTS', message: 'exists' } });
        if (c.updateTime && (!d || d.updateTime !== c.updateTime)) return R(400, { error: { status: 'FAILED_PRECONDITION', message: 'stale' } });
      }
      const results = body.writes.map(w => {
        if (w.delete) { delete docs[w.delete]; return {}; }
        const ut = iso(clock + Object.keys(docs).length);
        docs[w.update.name] = { name: w.update.name, fields: Object.assign({}, w.update.fields, { u: { timestampValue: iso(clock) } }), updateTime: ut };
        return { updateTime: ut, transformResults: [{ timestampValue: iso(clock) }] };
      });
      return R(200, { writeResults: results });
    }
    return R(404, { error: { message: 'nf' } });
  };
  return { fetch, docs, stats };
};
