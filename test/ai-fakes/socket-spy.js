// Socket spy (K-NET-*): install first, assert after. Logs every attempted host:port through net.Socket.connect, http(s).request/get, dns.*, fetch
// and (via wrapElectronNet) Electron `net`. The wrapped connect/lookup calls and Electron's initial URL are refused off loopback.
// spy.external() is the list a test asserts empty. These hooks are test instrumentation, not an OS network sandbox.
const net = require('net'), http = require('http'), https = require('https'), dns = require('dns');

const LOOP = h => /^(localhost|127(\.\d+){3}|::1|\[::1\])$/i.test(String(h || ''));
const blocked = (host, port) => Object.assign(new Error(`socket-spy: ${host}:${port} refused (not loopback)`), { code: 'ESPYBLOCKED' });
const urlTarget = input => { const u = new URL(input); return [u.hostname, u.port || (u.protocol === 'https:' ? 443 : 80)]; };

function install() {
  const log = [], undo = [];
  const note = (api, host, port) => { log.push({ api, host: String(host), port: port == null ? null : Number(port), loopback: LOOP(host) }); };
  const patch = (obj, key, make) => { const orig = obj[key]; if (typeof orig !== 'function') return; obj[key] = make(orig); undo.push(() => { obj[key] = orig; }); };

  patch(net.Socket.prototype, 'connect', orig => function (...a) {
    let o = Array.isArray(a[0]) ? a[0][0] : a[0];                              // net.connect normalises to [options, cb]
    if (o && typeof o === 'object' && o.path) return orig.apply(this, a);       // unix socket: not the network
    const host = o && typeof o === 'object' ? (o.host || 'localhost') : (typeof a[1] === 'string' ? a[1] : 'localhost'), port = o && typeof o === 'object' ? o.port : o;
    note('net.connect', host, port);
    if (!LOOP(host)) { const e = blocked(host, port); process.nextTick(() => this.destroy(e)); return this; }
    return orig.apply(this, a);
  });
  const target = a => { const o = typeof a[0] === 'string' ? new URL(a[0]) : a[0] instanceof URL ? a[0] : typeof a[1] === 'object' && a[1] ? { ...a[0], ...a[1] } : a[0] || {};
    const host = o.host || 'localhost';
    return [o.hostname || (net.isIPv6(host) ? host : host.replace(/:\d+$/, '')), o.port || (o.protocol === 'https:' ? 443 : 80)]; };
  for (const [mod, name] of [[http, 'http'], [https, 'https']]) for (const m of ['request', 'get']) patch(mod, m, orig => function (...a) { try { const [h, p] = target(a); note(`${name}.${m}`, h, p || (name === 'https' ? 443 : 80)); } catch { note(`${name}.${m}`, '?', null); } return orig.apply(this, a); });
  for (const m of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveTxt', 'resolveMx', 'resolveSrv', 'reverse']) {
    patch(dns, m, orig => function (host, ...a) { note('dns.' + m, host); const cb = a[a.length - 1]; if (LOOP(host) || typeof cb !== 'function') return orig.call(this, host, ...a); return process.nextTick(cb, blocked(host, null)); });
    patch(dns.promises, m, orig => async function (host, ...a) { note('dns.promises.' + m, host); if (LOOP(host)) return orig.call(this, host, ...a); throw blocked(host, null); });
  }
  patch(globalThis, 'fetch', orig => function (input, ...a) { try { const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url); note('fetch', u.hostname, u.port || (u.protocol === 'https:' ? 443 : 80)); } catch { note('fetch', '?', null); } return orig.call(this, input, ...a); });

  return {
    log, external: () => log.filter(e => !e.loopback), hosts: () => [...new Set(log.map(e => e.port == null ? e.host : `${e.host}:${e.port}`))],
    clear: () => { log.length = 0; }, uninstall: () => { while (undo.length) undo.pop()(); },
    wrapElectronNet: enet => {
      const check = (m, arg) => {
        let host = '?', port = null;
        try {
          [host, port] = m === 'fetch' || typeof arg === 'string' || arg instanceof URL || arg?.url
            ? urlTarget(arg?.url ?? arg) : target([arg]);
        } catch { /* An unknown target is not loopback. */ }
        note('electron.net.' + m, host, port);
        if (!LOOP(host)) throw blocked(host, port);
      };
      patch(enet, 'request', orig => function (arg, ...a) { check('request', arg); return orig.call(this, arg, ...a); });
      patch(enet, 'fetch', orig => async function (arg, ...a) { check('fetch', arg); return orig.call(this, arg, ...a); });
    },
  };
}
module.exports = { install, isLoopback: LOOP };
