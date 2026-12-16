# KasRT Digital — RT.04 RW.09 Cepu

## Menjalankan di Windows

1. Ekstrak ZIP ke folder kerja.
2. Buka folder `kasrt-digital-project` di VS Code.
3. Pastikan Node.js LTS terpasang.
4. Buat file `.env.local` dari `.env.example`, lalu isi URL project Supabase dan **Publishable Key**.
5. Buka Terminal VS Code dan jalankan:

   ```powershell
   npm.cmd install
   npm.cmd run dev
   ```

6. Buka alamat lokal yang ditampilkan Vite.

## Supabase

1. Buka Supabase SQL Editor.
2. Jalankan seluruh isi `supabase/schema.sql`.
3. Buat akun admin dan warga di Authentication → Users.
4. Jalankan perintah SQL komentar di bagian akhir `schema.sql` untuk memasukkan masing-masing akun ke `public.profiles` dengan role `admin` atau `warga`.
5. Pastikan Realtime aktif untuk tabel `kasrt_state`.

## Vercel

1. Import repository proyek ke Vercel.
2. Tambahkan Environment Variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
3. Deploy dengan build command `npm run build` dan output `dist`.

## Keamanan

- Jangan pernah menaruh `service_role` / Secret Key di frontend.
- Jangan commit `.env.local`; file ini sudah dikecualikan oleh `.gitignore`.
- Data kas disimpan dalam satu payload bersama. Semua akun yang berhasil login dapat membaca seluruh payload kas RT; gunakan hanya jika kebijakan keterbukaan data ini memang disetujui pengelola RT.
- Role admin harus diberikan secara manual melalui SQL oleh pemilik project Supabase.
- Pengelola Supabase/Vercel harus memberi akses collaborator jika orang lain yang akan mengelola project.

## Catatan

Aplikasi ini masih memakai penyimpanan lokal sebagai cache/backup dan Supabase sebagai sinkronisasi cloud. Lakukan uji coba login admin/warga, tambah transaksi, refresh halaman, dan buka dari perangkat kedua sebelum dipakai untuk pencatatan resmi.
