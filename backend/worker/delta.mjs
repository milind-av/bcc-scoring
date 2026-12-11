// Generated from backend/web/sync.js. Do not edit.
const module = { exports: {} };
/* Sending only what the other side doesn't have. Shared by the server, the app and the public score page.
 *
 * A copy of a match is described by its "shape": for each innings, how many balls it has, and fingerprints of its
 * first n, n-1, n-2 … balls (one by one for the last few, then in growing steps further back). Every fingerprint
 * covers all the balls before it, so a match means the two copies agree up to that ball.
 *
 * Given the other side's shape, a delta carries the match's fields without the balls and, for each innings, only the
 * balls after the last point both copies agree on:
 *  - new balls: everything after the other side's last ball;
 *  - an undo of a few balls: nothing, just the point to cut back to (and any balls bowled since);
 *  - a corrected ball further back: the balls from the nearest fingerprint before it. */
const BCCSync = (() => {
  // cyrb53: a fast 53-bit string hash. It checks that two lists of balls are the same (not for security).
  function hash(text) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) { const ch = text.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  // chain[k] is the fingerprint of the first k balls.
  function chain(events) { const out = ['0']; let h = '0'; for (const e of events) { h = hash(h + JSON.stringify(e)); out.push(h); } return out; }
  // How far back from the last ball a shape has fingerprints.
  const BACK = [0, 1, 2, 3, 4, 5, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512];
  const MAX_INNINGS = 4;
  // A short text, safe in a link: "balls.fingerprint.fingerprint…" for each innings, joined by "~".
  function shape(m) {
    return ((m && m.innings) || []).map(inn => {
      const c = chain(inn.events), n = inn.events.length;
      return [n].concat(BACK.filter(b => n - b >= 1).map(b => c[n - b])).join('.');
    }).join('~');
  }
  function parse(s) {
    if (typeof s !== 'string' || !s || s.length > 2000) return [];
    return s.split('~').slice(0, MAX_INNINGS).map(part => {
      const x = part.split('.'), n = Number(x[0]);
      return Number.isInteger(n) && n >= 0 && n <= 100000 ? { n, h: x.slice(1, 1 + BACK.length) } : null;
    });
  }
  // How many of these balls (by their chain) the other copy has too: its latest fingerprint that matches ours.
  function common(c, have) {
    if (!have) return 0;
    for (let j = 0; j < have.h.length; j++) { const k = have.n - BACK[j]; if (k >= 1 && k < c.length && c[k] === have.h[j]) return k; }
    return 0;
  }
  // m as changes on top of a copy with shape `have`. Field order is kept, so the rebuilt match is identical.
  function delta(m, have) {
    const h = typeof have === 'string' ? parse(have) : [];
    return {
      f: Object.assign({}, m, { innings: null }),
      i: m.innings.map((inn, k) => { const from = common(chain(inn.events), h[k]); return { f: Object.assign({}, inn, { events: null }), from, e: inn.events.slice(from) }; })
    };
  }
  // The match rebuilt from a copy and a delta, or null if the copy doesn't have the balls the delta builds on.
  function apply(base, d) {
    if (!d || typeof d.f !== 'object' || !d.f || !Array.isArray(d.i) || d.i.length > MAX_INNINGS) return null;
    const innings = [];
    for (let k = 0; k < d.i.length; k++) {
      const x = d.i[k], had = base && Array.isArray(base.innings) && base.innings[k] ? base.innings[k].events : [];
      if (!x || typeof x.f !== 'object' || !x.f || !Array.isArray(x.e) || !Number.isInteger(x.from) || x.from < 0 || x.from > had.length) return null;
      innings.push(Object.assign({}, x.f, { events: had.slice(0, x.from).concat(x.e) }));
    }
    return Object.assign({}, d.f, { innings });
  }
  return { hash, chain, shape, parse, delta, apply };
})();
if (typeof module !== 'undefined') module.exports = BCCSync;

export default module.exports;
