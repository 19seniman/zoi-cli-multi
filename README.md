# zoi-cli-multi — zoi.network multi-akun

Wrapper untuk `zoi.js` (repo [zoi-cli](https://github.com/19seniman/zoi-cli)) yang menjalankan banyak akun
sekaligus: satu file env per akun, dijalankan berurutan dengan jeda, proxy opsional.

```
┌──────────────────────────────────────────────┐
│  Z O I   multi-account                       │
│  project  zoi.network · ZOI LABS             │
│  author   19Seniman                          │
│  build    v1.0.0                             │
└──────────────────────────────────────────────┘
```

Wrapper ini **tidak menyalin kode zoi.js**. Setiap akun dijalankan sebagai proses `zoi.js` sendiri dengan
`ZOI_ENV_FILE` menunjuk file env akun itu — karena `zoi.js` membaca variabel tersebut saat modul dimuat.
Jadi CLI aslinya tetap satu sumber kebenaran.

## 1) Siapkan zoi.js

Repo ini hanya berisi wrapper — `zoi.js` sengaja **tidak** disalin ke sini (`.gitignore`), supaya tidak ada
dua salinan kode yang bisa berbeda. Clone `zoi-cli` di sebelah folder ini, atau taruh `zoi.js` di sini
secara lokal, lalu cek:

```bash
node zoi-multi.js list --cli ./zoi.js
```

Bisa juga lewat env: `ZOI_CLI=D:\zoi-cli\zoi.js` (PowerShell: `$env:ZOI_CLI="D:\zoi-cli\zoi.js"`).

## 2) Buat accounts.json

```bash
cp accounts.example.json accounts.json     # PowerShell: Copy-Item accounts.example.json accounts.json
notepad accounts.json
```

```json
{
  "accounts": [
    { "name": "utama", "email": "you@mail.com", "password": "secret" },
    { "name": "kedua", "email": "kedua@mail.com", "password": "secret2" }
  ]
}
```

Atau tanpa edit JSON:

```bash
node zoi-multi.js add --name utama --email you@mail.com --password 'secret'
```

Field opsional per akun: `proxy`, `deviceId`, `apiBase`, `token`, `refreshToken`, `note`.

## 3) Login

```bash
node zoi-multi.js login
```

Dijalankan satu akun per satu akun dan OTP diminta interaktif, jadi tidak ada kode yang tertukar.
Kalau OTP sama untuk semua akun, bisa langsung: `node zoi-multi.js login --otp 123456`.

Token hasil login ditulis `zoi.js` ke `state/<nama>.env` akun itu sendiri (mode 600), bukan ke `.env` global.

## 4) Pakai sehari-hari

```bash
node zoi-multi.js status
node zoi-multi.js sync
node zoi-multi.js auto
node zoi-multi.js balance
node zoi-multi.js tx
```

Perintah yang tidak dikenal wrapper akan diteruskan ke `zoi.js` untuk setiap akun — termasuk `state`,
`ref`, `env`, `logout`, `get`, dan `post`.

## Opsi global

| Opsi | Arti |
|---|---|
| `--only acc1,acc2` | batasi ke akun tertentu |
| `--stagger 10` | jeda antar akun dalam detik (default 10) |
| `--dry-run` | diteruskan ke `sync` / `auto` |
| `--reset` | timpa token tersimpan dengan isi `accounts.json` |
| `--cli <path>` | lokasi `zoi.js` |
| `--json` | keluaran JSON untuk `list` |
| `--quiet`, `-q` | sembunyikan banner dan baris jeda |

## Proxy per akun

Butuh paket `undici`:

```bash
npm i undici
```

Lalu isi `"proxy": "http://user:pass@host:port"` pada akun. Wrapper memasang `proxy-preload.cjs` lewat
`NODE_OPTIONS` dan menambal `fetch` agar memakai `ProxyAgent`. Tanpa `undici`, proses akun itu berhenti
dengan pesan jelas, bukan diam-diam lewat IP langsung.

## Catatan

- `accounts.json`, `state/`, dan `.env` sudah di `.gitignore` — password dan token tidak ikut ter-commit.
- `zoi.js` punya jeda internal 3 detik antar request tulis; stagger 10 detik membuat akun tidak saling
  menimpa ritme.
- IP publik tetap sama bila semua akun jalan dari satu jaringan. Proxy hanya mengubah lapisan itu.
- MIT License.
