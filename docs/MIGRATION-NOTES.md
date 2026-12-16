# Catatan migrasi dan status perbaikan

- Login demo statis dihapus; login sekarang memakai Supabase Auth email/password.
- Role admin/warga dibaca dari `public.profiles`.
- Sesi Supabase dipulihkan saat aplikasi dibuka kembali; logout memanggil `auth.signOut()`.
- URL dan Publishable Key dibaca dari `.env.local` melalui Vite. Tidak ada kredensial yang ditanam di HTML.
- Sinkronisasi data hanya dikirim oleh akun dengan role `admin`; akses tulis juga dibatasi oleh RLS di database.
- Realtime untuk `kasrt_state` disiapkan oleh `supabase/schema.sql`.
- Penyimpanan lokal tetap dipakai sebagai cache dan data awal untuk migrasi.

## Hal yang wajib dilakukan pemilik project sebelum pemakaian nyata

1. Jalankan seluruh `supabase/schema.sql` di Supabase SQL Editor.
2. Buat akun melalui Supabase Authentication.
3. Masukkan setiap akun ke `public.profiles` dengan role yang benar. Contoh SQL ada di bagian akhir `schema.sql`.
4. Tambahkan Environment Variables di Vercel.
5. Uji login admin dan warga, pembatasan akses, tambah transaksi, refresh, dan sinkronisasi antarperangkat.

## Batasan keamanan/data

`kasrt_state` saat ini menyimpan seluruh ledger RT sebagai satu payload JSON. Semua akun yang berhasil login dapat membaca payload bersama itu, sedangkan hanya admin yang dapat menulis. Pastikan pengurus RT menyetujui model keterbukaan ini. Jika data tertentu harus dirahasiakan per warga, skema perlu dipecah menjadi tabel terpisah dan RLS per pemilik data.

Build belum dapat diverifikasi di lingkungan pemeriksaan ini karena ZIP awal berisi dependensi Windows yang tidak dapat dijalankan di Linux. Jalankan `npm.cmd install` dan `npm.cmd run build` di Windows untuk memasang dependensi sesuai sistem operasi dan menguji build lokal.
