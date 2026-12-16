KASRT DIGITAL — QUICK ACCESS & SUPABASE ENV

PERBAIKAN:
- Tombol Admin mengisi admin@gmail.com saja.
- Tombol Warga mengisi warga@gmail.com saja.
- Password tidak diisi otomatis; masukkan password akun Supabase masing-masing.
- Pesan konfigurasi kini menyebut variabel mana yang tidak terbaca.

PENTING: Buka folder proyek yang berisi package.json, bukan folder pembungkus di luarnya.

STRUKTUR:
kasrt-digital-project/
  package.json
  index.html
  .env.local       <-- buat file ini sendiri
  src/js/supabase-client.js

LANGKAH:
1. Ekstrak ZIP.
2. Di VS Code pilih File > Open Folder, lalu pilih folder kasrt-digital-project yang LANGSUNG berisi package.json.
3. Buat file bernama .env.local (pastikan bukan .env.local.txt) sejajar dengan package.json.
4. Isi persis:
   VITE_SUPABASE_URL=https://PROJECT_ID.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_KEY_KAMU
   Ganti placeholder dengan URL dan Publishable Key project Supabase.
5. Simpan file.
6. Hentikan server lama dengan Ctrl+C di terminal.
7. Jalankan:
   npm.cmd install
   npm.cmd run dev
8. Jika pesan masih muncul, buka terminal tempat Vite berjalan. Pastikan folder kerja terminal adalah folder yang berisi package.json.

JANGAN:
- Jangan gunakan Supabase Secret Key atau service_role.
- Jangan menambahkan tanda kutip pada nilai env.
- Jangan menaruh .env.local di dalam src.
- Jangan mengunggah .env.local ke Git atau membagikan isinya.

Catatan: Tombol akses cepat hanya mengisi email, bukan membuat akun atau melewati autentikasi. admin@gmail.com dan warga@gmail.com harus sudah dibuat di Supabase Authentication, dan masing-masing harus memiliki role yang benar di tabel public.profiles.
