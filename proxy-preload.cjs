// proxy-preload.cjs — dipasang via NODE_OPTIONS --require hanya kalau akun punya proxy.
// Menambal global fetch agar melewati HTTP(S)_PROXY. Tanpa proxy, file ini tidak dipakai.
//
// Butuh paket undici: npm i undici
// Kalau tidak ada, proses keluar dengan pesan jelas — bukan diam-diam lewat langsung.

const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
if (proxy) {
  let ProxyAgent;
  try {
    ({ ProxyAgent } = require('undici'));
  } catch {
    console.error('[proxy-preload] paket undici belum ada — jalankan: npm i undici');
    process.exit(1);
  }
  const agent = new ProxyAgent(proxy);
  const original = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => original(input, { ...init, dispatcher: init.dispatcher || agent });
}
