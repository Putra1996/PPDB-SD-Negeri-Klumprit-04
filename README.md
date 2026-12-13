# PPDB SD Negeri Klumprit 04

Portal penerimaan peserta didik baru untuk SD Negeri Klumprit 04, Kecamatan Nusawungu. Dibangun dengan Express, SQLite (sql.js) dan halaman responsif vanilla JS.

## Menjalankan lokal

```sh
npm install
npm start
```

Buka `http://localhost:3000`. Basis data SQLite, kunci sesi, dan berkas unggahan dibuat otomatis pada `.data/` (folder tersebut dikecualikan dari Git).

### Akses panitia lokal

- URL: `/` lalu pilih **Admin panitia** di footer, atau buka `/#/admin`
- Kata sandi awal lokal: `Klumprit04!`
- Untuk deployment, wajib ubah sandi dengan environment variable `ADMIN_PASSWORD` dan atur `SESSION_SECRET` dengan nilai acak yang kuat. Jangan gunakan sandi awal pada server publik.

Contoh:

```sh
ADMIN_PASSWORD='gunakan-sandi-kuat' SESSION_SECRET='rahasia-acak-panjang' npm start
```

## Fitur

- Landing page dengan informasi sekolah, syarat, jadwal, jalur dan kuota PPDB.
- Formulir identitas calon siswa dan orang tua/wali; unggah akta dan KK wajib serta berkas pendukung PDF/JPG/PNG (maksimal 4 MB per berkas).
- Nomor pendaftaran berurutan otomatis, bukti pendaftaran siap cetak / Simpan sebagai PDF, serta pengecekan status memakai nomor pendaftaran dan nomor WhatsApp yang terdaftar.
- Dashboard admin dengan ringkasan, pencarian/filter, tinjau data/dokumen, status menunggu/diterima/perlu perbaikan, dan catatan panitia.
- Pengaturan informasi sekolah dan PPDB, jalur, persyaratan serta pengumuman hasil.
- Ekspor daftar sebagai lembar Excel (.xls kompatibel) dan cetak halaman dashboard untuk PDF.
- Data formulir tersimpan dalam SQLite lokal; berkas persyaratan berada di folder privat dan hanya dapat diunduh oleh sesi admin.

## Deployment Vercel dan keamanan data

Proyek Vercel bernama `ppdb-sd-negeri-klumprit-04` telah disiapkan. Sebelum deployment operasional, hubungkan database Neon/Postgres persisten pada proyek tersebut dan pastikan environment variable `POSTGRES_URL` tersedia untuk Production dan Preview. Dokumen disimpan privat sebagai `BYTEA` di database dan hanya dapat diunduh melalui sesi admin. Unggahan dilakukan satu per satu, maksimal 4 MB per dokumen, agar sesuai batas request function.

Tambahkan juga environment variables `ADMIN_PASSWORD` (sandi panitia kuat) dan `SESSION_SECRET` (secret acak minimal 32 byte). Jangan gunakan kata sandi awal lokal pada server publik. Aplikasi Vercel menggunakan serverless API di `api/[...path].js`; SQLite `.data/` hanya dipakai saat lokal. Aktifkan HTTPS (otomatis di Vercel), batasi akses panitia, dan cadangkan database secara berkala.

Informasi awal (tahun ajaran 2027/2028, jadwal, kuota, dan kontak) dapat disesuaikan dari **Admin panitia → Pengaturan PPDB**.
