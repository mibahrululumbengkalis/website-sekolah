# Prosedur Pencadangan & Pemulihan Data — MI Bahrul Ulum

Data utama tersimpan di Firebase Firestore (paket Spark). Cadangan dibuat dari panel admin: **Sistem → Pencadangan**.

## 1. Jadwal pencadangan
| Kapan | Siapa | Catatan |
|---|---|---|
| Setiap bulan (akhir bulan) | Admin | Semua grup kecuali Foto |
| Sebelum kenaikan kelas / tutup semester | Admin | Wajib; simpan dengan nama jelas |
| Sebelum impor massal atau perubahan besar | Admin/Operator | Cadangan Akademik cukup |
| Setelah rapor dipublikasikan | Admin | Akademik + Keuangan |

Dashboard menampilkan "Sejak cadangan data terakhir" dan peringatan bila belum ada cadangan atau sudah lebih dari 30 hari.

## 2. Menyimpan cadangan
1. Buka Sistem → Pencadangan, centang grup data, klik **Unduh cadangan (JSON)**.
2. Simpan di **minimal dua lokasi berbeda** (mis. Google Drive madrasah berakses terbatas + flashdisk/HDD milik madrasah).
3. Berkas memuat data pribadi siswa/pegawai: jangan dikirim lewat grup WhatsApp atau dibagikan publik.
4. Berkas berisi checksum; berkas yang diubah/rusak ditolak saat pemulihan.

## 3. Memulihkan data
1. Buka Sistem → Pencadangan → **Pulihkan**, pilih berkas JSON.
2. Periksa pratinjau (jumlah dokumen per koleksi).
3. Pilih mode:
   - **Aman (default):** hanya menambah dokumen yang belum ada. Gunakan untuk data terhapus tidak sengaja.
   - **Timpa:** dokumen ber-ID sama diganti isi cadangan (ketik `PULIHKAN` untuk konfirmasi). Gunakan hanya bila data saat ini rusak.
4. Klik Pulihkan; sistem menulis log ke `backup_log`.
5. Cek Dashboard: jumlah siswa, rombel, presensi hari ini, saldo kas sesuai harapan.

## 4. Yang tidak ikut dicadangkan
- **Akun login (Firebase Authentication)**. Bila akun terhapus, buat ulang akun dengan UID sama tidak mungkin; buat akun baru lalu perbarui dokumen pegawai/wali.
- Koleksi `admins` dan `backup_log` (sengaja dikecualikan demi keamanan).
- Foto (data URL) hanya jika grup Foto dicentang.

## 5. Uji berkala
Minimal satu kali per semester, uji pulihkan ke proyek Firebase terpisah (atau mode Aman) untuk memastikan berkas bisa dibaca.

## 6. Catatan
Batas harian Spark (baca/tulis) berlaku saat pemulihan besar; bila terhenti, ulangi dengan mode Aman besok — dokumen yang sudah ada dilewati.
