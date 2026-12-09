#!/usr/bin/env node
// zoi-multi.js — zoi.network (ZOI LABS) multi-akun.
//
// Pendekatan: satu proses `zoi.js` per akun, dengan ZOI_ENV_FILE menunjuk file env
// masing-masing. zoi.js membaca env itu saat modul dimuat, jadi tidak perlu fork
// atau patch CLI aslinya — sumber kebenaran tetap satu file zoi.js.
//
// Perintah wrapper: list, add, login, status, auto, help.
// Perintah lain (me, balance, tx, ref, state, sync, env, logout, get, post, about)
// diteruskan apa adanya ke zoi.js untuk setiap akun.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = '1.0.0';

/* ─────────────────────────── argumen ─────────────────────────── */
const argv = process.argv.slice(2);
const cmd = argv[0] || 'help';
const rest = argv.slice(1);
const arg = (k, d = null) => {
  const i = argv.indexOf(k);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const has = (k) => argv.includes(k);
const QUIET = has('--quiet') || has('-q');
const JSONOUT = has('--json');
const DRY = has('--dry-run');
const COLOR = !QUIET && !process.env.NO_COLOR && !!process.stdout.isTTY;

const ESC = (c) => (s) => (COLOR ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const dim = ESC('2'), bold = ESC('1'), cyan = ESC('36'), green = ESC('32'), yellow = ESC('33'), red = ESC('31');

/* ─────────────────────────── banner ─────────────────────────── */
function banner() {
  if (QUIET || !process.stdout.isTTY) return;
  const rows = [
    ['Z O I', 'multi-account'],
    ['project', 'zoi.network · ZOI LABS'],
    ['author', '19Seniman'],
    ['build', `v${VERSION}`],
  ];
  const A = 7;                                   // lebar label
  const B = Math.max(...rows.map((r) => r[1].length)) + 1; // lebar nilai + napas
  const inner = 1 + A + 1 + B;                   // 1 spasi kiri + label + spasi + nilai
  const line = (l, r) => dim(l + '─'.repeat(inner) + r);

  // padding dilakukan SEBELUM diberi warna, supaya lebar ANSI tidak merusak hitungan
  const cells = (a, b) => dim('│') + ' ' + bold(a.padEnd(A)) + ' ' + b.padEnd(B) + dim('│');
  const head = `${rows[0][0]}  ${rows[0][1]}`.padEnd(A + 1 + B);

  console.log('');
  console.log(line('┌', '┐'));
  console.log(dim('│') + ' ' + cyan(bold(head)) + dim('│'));
  for (const [a, b] of rows.slice(1)) console.log(cells(a, b));
  console.log(line('└', '┘'));
  console.log('');
}

/* ─────────────────────────── util ─────────────────────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const jitter = (ms, spread = 0.25) => Math.round(ms * rnd(1 - spread, 1 + spread));
const stamp = () => new Date().toLocaleTimeString('id-ID', { hour12: false });

function die(msg) {
  console.error(red('error: ') + msg);
  process.exit(1);
}

/* ─────────────────────────── config ─────────────────────────── */
const ENV = { ...process.env };
const CONFIG_FILE = path.join(HERE, ENV.ACCOUNTS_FILE || 'accounts.json');
const STATE_DIR = path.join(HERE, ENV.STATE_DIR || 'state');
const STAGGER = Number(arg('--stagger', ENV.ZOI_STAGGER_SECONDS || 10));
const POLL = Math.max(30, Number(ENV.ZOI_POLL_SECONDS || 300));
const MAX_ROUNDS = Number(ENV.ZOI_MAX_ROUNDS || 0);
const FORCE = has('--reset');

function readKv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (v !== '') out[m[1]] = v;
  }
  return out;
}

const ORDER = ['ZOI_EMAIL', 'ZOI_PASSWORD', 'ZOI_TOKEN', 'ZOI_REFRESH_TOKEN', 'ZOI_DEVICE_ID', 'ZOI_API_BASE'];

function writeKv(file, obj) {
  const keys = [...ORDER.filter((k) => obj[k] !== undefined), ...Object.keys(obj).filter((k) => !ORDER.includes(k) && obj[k] !== undefined)];
  const quote = (v) => (/[\s#'"`$]/.test(v) || v === '' ? `"${String(v).replace(/"/g, '\\"')}"` : String(v));
  const body = keys.map((k) => `${k}=${quote(obj[k])}`).join('\n') + '\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch {}
}

function loadAccounts() {
  let raw = null;
  try {
    const text = fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '');
    raw = JSON.parse(text);
  } catch (e) {
    if (e.code !== 'ENOENT') die(`accounts.json tidak bisa dibaca: ${e.message}`);
  }
  let list = [];
  if (raw) {
    const arr = Array.isArray(raw) ? raw : raw.accounts || [];
    list = arr.map((a, i) => ({
      name: String(a.name || `acc${i + 1}`).replace(/[^A-Za-z0-9._-]/g, '_'),
      email: a.email || '',
      password: a.password || '',
      token: a.token || '',
      refreshToken: a.refreshToken || a.refresh_token || '',
      deviceId: a.deviceId || a.device_id || '',
      apiBase: a.apiBase || a.api_base || '',
      proxy: a.proxy || '',
      note: a.note || '',
    }));
  }
  const only = arg('--only');
  if (only) {
    const pick = new Set(only.split(',').map((s) => s.trim()).filter(Boolean));
    list = list.filter((a) => pick.has(a.name));
  }
  return list;
}

/* ─────────────────────────── state per akun ─────────────────────────── */
const envPath = (name) => path.join(STATE_DIR, `${name}.env`);

function materialize(def) {
  const file = envPath(def.name);
  const existing = readKv(file);
  const next = { ...existing };
  const set = (k, v) => { if (v) next[k] = v; };

  set('ZOI_EMAIL', def.email);
  set('ZOI_PASSWORD', def.password);
  set('ZOI_DEVICE_ID', def.deviceId);
  set('ZOI_API_BASE', def.apiBase);

  // token: hanya ditimpa kalau diminta eksplisit, atau file belum punya token
  if (def.token || !existing.ZOI_TOKEN || FORCE) set('ZOI_TOKEN', def.token);
  if (def.refreshToken || !existing.ZOI_REFRESH_TOKEN || FORCE) set('ZOI_REFRESH_TOKEN', def.refreshToken);

  writeKv(file, next);
  return file;
}

/* ─────────────────────────── CLI resolution ─────────────────────────── */
function resolveCli(explicit) {
  const cands = [
    explicit,
    process.env.ZOI_CLI,
    path.join(HERE, 'zoi.js'),
    path.join(HERE, '..', 'zoi-cli', 'zoi.js'),
    path.join(HERE, '..', 'zoi', 'zoi.js'),
  ].filter(Boolean);
  for (const c of cands) {
    const p = path.resolve(c);
    if (fs.existsSync(p)) return p;
  }
  die(
    'zoi.js tidak ditemukan.\n' +
      '  Taruh zoi.js di folder ini, atau:\n' +
      '    set ZOI_CLI=C:\\path\\ke\\zoi.js      (PowerShell: $env:ZOI_CLI="C:\\path\\zoi.js")\n' +
      '    node zoi-multi.js list --cli C:\\path\\zoi.js'
  );
}
const CLI_PATH = resolveCli(arg('--cli'));

// Flag milik wrapper tidak boleh ikut ke zoi.js (kalau ikut, zoi.js salah membaca perintah).
const WRAPPER_VALUED = new Set(['--cli', '--only', '--stagger']);
const WRAPPER_BOOL = new Set(['--quiet', '-q', '--json', '--reset']);
function sanitize(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (WRAPPER_VALUED.has(a)) { i++; continue; }
    if (WRAPPER_BOOL.has(a)) continue;
    out.push(a);
  }
  return out;
}
const PRELOAD = path.join(HERE, 'proxy-preload.cjs');
const NAME_W = 12;

/* ─────────────────────────── runner ─────────────────────────── */
function runAccount(def, args, { inherit = false } = {}) {
  const file = materialize(def);
  const env = { ...process.env, ZOI_ENV_FILE: file };
  if (def.proxy) {
    env.HTTP_PROXY = def.proxy;
    env.HTTPS_PROXY = def.proxy;
    env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(PRELOAD)}`.trim();
  }
  const child = spawn(process.execPath, [CLI_PATH, ...args], {
    cwd: HERE,
    env,
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });

  if (inherit) return new Promise((res) => child.on('close', (code) => res({ code, out: '' })));

  const label = dim(`[${def.name.padEnd(NAME_W)}]`);
  const stripAnsi = (t) => (!process.stdout.isTTY || process.env.NO_COLOR ? t.replace(/\x1b\[[0-9;]*m/g, '') : t);
  const out = [];
  let buf = '';
  const feed = (stream, sink) => {
    stream.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) {
        const clean = stripAnsi(l);
        out.push(clean);
        if (!QUIET) sink(`${label} ${clean}`);
      }
    });
  };
  feed(child.stdout, (s) => console.log(s));
  feed(child.stderr, (s) => console.error(s));

  return new Promise((res) => {
    child.on('close', (code) => {
      if (buf.trim()) { out.push(buf); if (!QUIET) console.log(`${label} ${buf}`); }
      res({ code, out: out.join('\n') });
    });
  });
}

async function forEachAccount(fn, { inherit = false, argsFor = () => [] } = {}) {
  const list = loadAccounts();
  if (!list.length) die('belum ada akun — salin accounts.example.json → accounts.json lalu isi email/password');
  const results = [];
  for (let i = 0; i < list.length; i++) {
    const def = list[i];
    if (!QUIET && !JSONOUT) console.log(`\n${dim('──')} ${bold(def.name)} ${def.proxy ? dim('via proxy') : ''}`);
    try {
      results.push({ name: def.name, ...(await fn(def)) });
    } catch (e) {
      results.push({ name: def.name, code: 1, out: '', error: e.message });
      if (!QUIET) console.error(`${dim(`[${def.name}]`)} ${red(e.message)}`);
    }
    if (i < list.length - 1 && STAGGER > 0) {
      const wait = jitter(STAGGER * 1000, 0.3);
      if (!QUIET && !JSONOUT) console.log(dim(`   … jeda ${Math.round(wait / 1000)}s`));
      await sleep(wait);
    }
  }
  return results;
}

/* ─────────────────────────── perintah lokal ─────────────────────────── */
function cmdList() {
  const list = loadAccounts();
  if (!list.length) {
    console.log('belum ada akun di accounts.json');
    return;
  }
  const rows = list.map((d) => {
    const kv = readKv(envPath(d.name));
    const hasToken = !!kv.ZOI_TOKEN;
    return {
      name: d.name,
      akun: kv.ZOI_EMAIL || d.email || '-',
      token: hasToken ? 'ada' : 'belum',
      device: kv.ZOI_DEVICE_ID ? kv.ZOI_DEVICE_ID.slice(0, 8) + '…' : '-',
      proxy: d.proxy ? 'ya' : '-',
      env: fs.existsSync(envPath(d.name)) ? 'ada' : '-',
      note: d.note || '',
    };
  });
  if (JSONOUT) return console.log(JSON.stringify(rows, null, 2));

  const widths = { name: Math.max(4, ...rows.map((r) => r.name.length)), akun: Math.max(4, ...rows.map((r) => r.akun.length)) };
  const pad = (s, w) => s + ' '.repeat(Math.max(0, w - s.length));
  const head = `${pad('AKUN', widths.name)}  ${pad('EMAIL', widths.akun)}  TOKEN  DEVICE     PROXY  ENV  CATATAN`;
  const line = '─'.repeat(head.length);
  console.log(dim(line));
  console.log(bold(head));
  console.log(dim(line));
  for (const r of rows) {
    console.log(
      `${pad(r.name, widths.name)}  ${pad(r.akun, widths.akun)}  ${pad(r.token, 5)}  ${pad(r.device, 10)} ${pad(r.proxy, 5)}  ${pad(r.env, 3)}  ${r.note}`
    );
  }
  console.log(dim(line));
  console.log(dim(`${rows.length} akun · CLI ${path.basename(CLI_PATH)} · state di ${path.basename(STATE_DIR)}/`));
}

function cmdAdd() {
  const name = arg('--name');
  if (!name) die('pemakaian: node zoi-multi.js add --name akun1 --email a@b.c [--password ...] [--proxy ...]');
  const clean = String(name).replace(/[^A-Za-z0-9._-]/g, '_');
  let cfg = { accounts: [] };
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  if (!Array.isArray(cfg.accounts)) cfg.accounts = [];

  const patch = {
    name: clean,
    email: arg('--email', ''),
    password: arg('--password', ''),
    token: arg('--token', ''),
    refreshToken: arg('--refresh-token', ''),
    deviceId: arg('--device-id', ''),
    proxy: arg('--proxy', ''),
    note: arg('--note', ''),
  };

  const found = cfg.accounts.find((a) => a.name === clean);
  if (found) {
    for (const [k, v] of Object.entries(patch)) if (v) found[k] = v;
    console.log(`akun ${clean} diperbarui`);
  } else {
    cfg.accounts.push(Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== '')));
    console.log(`akun ${clean} ditambahkan (${cfg.accounts.length} total)`);
  }
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  try { fs.chmodSync(CONFIG_FILE, 0o600); } catch {}
}

async function cmdLogin() {
  const otp = arg('--otp');
  const forward = ['login'];
  if (otp) forward.push('--otp', otp);
  if (has('--debug')) forward.push('--debug');
  await forEachAccount((def) => runAccount(def, forward, { inherit: true }));
  console.log(dim('\nselesai. cek dengan: node zoi-multi.js status'));
}

async function cmdStatus() {
  const res = await forEachAccount((def) => runAccount(def, ['me', ...(has('--debug') ? ['--debug'] : [])]));
  const ok = res.filter((r) => r.code === 0).length;
  if (!JSONOUT) console.log(dim(`\n${ok}/${res.length} akun berhasil`));
  if (res.some((r) => r.code !== 0)) process.exitCode = 1;
}

async function cmdAuto() {
  const list = loadAccounts();
  if (!list.length) die('belum ada akun');
  const passArgs = ['auto', '--once'];
  if (DRY) passArgs.push('--dry-run');
  if (has('--debug')) passArgs.push('--debug');

  console.log(dim(`auto · poll ${POLL}s · stagger ${STAGGER}s · ${MAX_ROUNDS ? MAX_ROUNDS + ' putaran' : 'tanpa batas'} · Ctrl+C stop`));
  let round = 0;
  for (;;) {
    round += 1;
    if (MAX_ROUNDS && round > MAX_ROUNDS) { console.log(dim(`batas ${MAX_ROUNDS} putaran — selesai`)); break; }
    if (!QUIET) console.log(dim(`\n— putaran ${round} · ${stamp()} —`));
    for (let i = 0; i < list.length; i++) {
      const def = list[i];
      if (!QUIET) console.log(dim(`[${def.name}]`));
      try { await runAccount(def, passArgs); }
      catch (e) { console.error(`${dim(`[${def.name}]`)} ${red(e.message)}`); }
      if (i < list.length - 1 && STAGGER > 0) await sleep(jitter(STAGGER * 1000, 0.3));
    }
    if (MAX_ROUNDS && round >= MAX_ROUNDS) break;
    const wait = jitter(POLL * 1000, 0.2);
    if (!QUIET) console.log(dim(`   … putaran berikutnya dalam ${Math.round(wait / 1000)}s`));
    await sleep(wait);
  }
}

function help() {
  console.log(`zoi-multi.js — zoi.network multi-akun (wrapper untuk zoi.js)

  node zoi-multi.js list                    daftar akun, token, device, proxy
  node zoi-multi.js add --name a --email x@y.z [--password ...] [--proxy ...]
  node zoi-multi.js login [--otp 123456]    login tiap akun (OTP interaktif bila kosong)
  node zoi-multi.js status                  profil semua akun
  node zoi-multi.js auto [--dry-run]        sync otomatis tiap akun, sesuai jadwal

Perintah lain diteruskan ke zoi.js untuk setiap akun:
  me, balance, tx, ref, state, sync, env, logout, get, post, about

Opsi global
  --only a,b        batasi ke akun tertentu
  --stagger 10      jeda antar akun (detik, default 10)
  --dry-run         diteruskan ke sync/auto
  --reset           timpa token yang tersimpan dengan isi accounts.json
  --cli <path>      lokasi zoi.js (atau env ZOI_CLI)
  --json            keluaran JSON untuk list
  --quiet, -q       sembunyikan banner dan jeda

File
  accounts.json     daftar akun: [{ name, email, password, proxy? }]
  state/<nama>.env  env per akun (mode 600) — token disimpan di sini oleh zoi.js
  zoi.js            CLI asli; taruh di folder ini atau set ZOI_CLI`);
}

/* ─────────────────────────── main ─────────────────────────── */
banner();
const LOCAL = ['list', 'add', 'login', 'status', 'auto'];
try {
  if (LOCAL.includes(cmd)) {
    if (cmd === 'list') cmdList();
    else if (cmd === 'add') cmdAdd();
    else if (cmd === 'login') await cmdLogin();
    else if (cmd === 'status') await cmdStatus();
    else if (cmd === 'auto') await cmdAuto();
  } else if (cmd === 'help' || has('--help')) {
    help();
  } else {
    // teruskan ke zoi.js untuk semua akun
    const fwd = sanitize([cmd, ...rest]);
    if (has('--debug')) fwd.push('--debug');
    if (DRY) fwd.push('--dry-run');
    const res = await forEachAccount((def) => runAccount(def, fwd));
    if (res.some((r) => r.code !== 0)) process.exitCode = 1;
  }
} catch (e) {
  console.error(red('error: '), e.message);
  process.exit(1);
}
