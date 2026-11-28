# CP1-B2B-07A Activity Management

## Decision register

**APPROVED BY USER CONFIRMATION — 17 November 2026.** Catatan ini merekam konfirmasi ketua tim pada instruksi 07A untuk arah yang direkomendasikan di 06C/06D. Status ini tidak menyatakan adanya tanda tangan atau persetujuan tertulis PIC. Arah F5 aggregate-only dan demo mobile disetujui untuk tahap berikutnya. Eksekusi migration/fixture QA, provider eksternal, perubahan Finance RBAC dan deployment belum diotorisasi dalam 07A.

| Topik | Keputusan sprint |
| --- | --- |
| Scope dan peran | Implementasi histori, koreksi, audit aktivitas, dan dashboard dengan role eksplisit sesuai 06D. Petugas input ADMIN_STAFF tidak otomatis dapat mengoreksi. |
| Data dan taxonomy | Data kerja untuk tes hanya sintetis; empat label F4 final dipakai. Unit STORE, SHUTTLE, CATERING, FUNDING, FINANCING merupakan kategori filter, bukan bukti otorisasi unit. |
| Finance | Guard yang lulus Shuttle dipertahankan. D05-05 dan perubahan delegasi tetap memerlukan keputusan terpisah. |
| Dashboard | Distribusi aktivitas menurut kategori akhir dan jumlah aktivitas per hari WIB, dari catatan persisten. |

## Implementation scope

- A — API create, history keyset dan detail. Session menentukan tenant/actor. Create dan audit metadata berbagi transaksi Prisma. Tidak ada retry create otomatis karena contract tidak meminta idempotency key. UI histori memuat ulang dari API dan memakai saran F4 melalui proxy lama bila role mengizinkan.
- B — Koreksi kategori memakai tenant/id/expectedRevision pada update, dengan `409 ACTIVITY_REVISION_CONFLICT` dan feedback UI. Audit menyimpan unit, kategori serta revisi sebelum/sesudah. No-op pada revisi yang benar tidak menulis audit.
- C — Allowlist per aksi mengevaluasi role aktual. Read audit aktivitas memiliki guard khusus, dan audit umum mengecualikan event OperationalActivity. Query dan cache histori/agregat terikat tenant/principal. Kewenangan antar-unit di dalam satu tenant tetap di luar slice demo yang disetujui.
- D — Satu query PostgreSQL berparameter menghitung kategori akhir dan bucket WIB pada interval [from,to) dengan unit opsional. UI menampilkan total, distribusi, dan volume harian. Tidak memakai angka dummy di UI. Tes mock membandingkan keluaran dengan nilai yang dihitung terpisah dari fixture hasil SQL mock; rekonsiliasi terhadap baris PostgreSQL masih pending.

## Verification

| Pemeriksaan | Observasi |
| --- | --- |
| API Vitest `src/activity.test.ts src/e2e-fixture.test.ts` | 30/30 PASS (7 activity HTTP mock, 23 fixture mock). Sandbox awal membatasi loopback; rerun loopback di luar sandbox PASS dengan Prisma dimock. |
| Web Vitest | 22/22 PASS, termasuk client, F4 UI helper, dan pergantian cache sesi. |
| Contracts Vitest | 3/3 PASS. |
| TypeScript | API, Web dan Contracts PASS. |
| Prisma | Schema validate dengan URL placeholder loopback port 1 PASS. Client generation PASS. Diff schema dari HEAD ke kandidat menghasilkan enums, tabel, index, dan FK yang direview, tanpa membuka DB. SQL menggunakan transaksi dan menambah CHECK revision positif. |
| Git | Branch codex/continue-04l-from-backup, HEAD dan backup ref cocok pada `7120b5180a9aa1992676b84b87acdfeb7b12a39b`. 11/12 hash lama cocok setelah patch. |
| Pending | Migration 012, QA integration, browser histori, dua tenant nyata pada QA, rekonsiliasi DB dan performa, demo mobile, serta F5. Shuttle dan F4 tidak diulang. |

## Migration and QA approval

Migration `202611170012_operational_activities` siap direview, belum dijalankan. DDL aditif membuat dua enum, tabel baru, unique index pada User(tenantId,id) untuk composite creator FK, dan index pagination/filter. Foreign key creator menguatkan tenant ownership. Penghapusan tenant/creator dibatasi selama catatan ada; cleanup run harus menghapus aktivitas miliknya sebelum user/tenant. Nilai efek lock pada User dan bukti backup/restore sebelum deployment.

Setelah izin eksplisit, verifikasi database disposable, identitas Prisma, checksum 001–011, dan diff 012. Terapkan hanya migration yang disetujui. Test plan:

1. Dua tenant sintetis dengan run ID dan marker pemilik. Gunakan role OWNER, ADMIN_STAFF, ANALYST, AUDITOR dan VIEWER sesuai matrix. Verifikasi spoof tenant dan role, session/Origin/CSRF, cross-tenant detail/cursor/write/audit/aggregate, serta composite creator FK yang salah harus ditolak.
2. Simulasikan kegagalan audit di QA dan buktikan rollback create/koreksi. Jalankan dua PATCH kategori berbeda dengan revision sama dan pastikan satu 200, satu 409, satu audit koreksi. Pastikan Payment, Invoice, Settlement dan StockMovement tidak berubah.
3. Buat kasus data pada awal, akhir eksklusif, dan batas WIB 17:00Z, dua unit, dua tenant, satu koreksi, serta cek hari kosong. Hitung hitungan secara independen dari fixture mentah. Cocokkan kategori akhir, seri hari, total, filter dan respons UI.
4. Playwright aktivitas terpisah: login, create, pilih F4 opsional, refresh, koreksi, konflik dua tab, tenant swap, akses audit sesuai role, lalu cek UI error/empty/loading dan agregat. Jangan menjalankan lagi suite Shuttle/F4 tanpa izin. Teardown hanya run-owned, membuktikan proses berhenti, residu nol dan port bebas.
5. Review exact diff app.ts dan hash kandidat sebelum mereview ulang acceptance manifest. Jangan refresh hash hardcoded di 07A.

## Quest traceability

| Perubahan | Quest / PRD | Status evidence |
| --- | --- | --- |
| Histori, koreksi, feedback | FU-02/03/04; AS-001/009; NFR-004/005 | Source + mock. Histori/koreksi browser dan reload QA pending. |
| Isolation dan validation | SQ-06/10/11; FR-002; NFR-003/004 | Scope query dan denial dibuktikan mock. DB constraints, RBAC penuh dan unit scope production tetap terbuka. |
| F4 suggestion → kategori akhir | SQ-08/42; AS-009 | Proxy F4 lama digunakan. Persistensi integrasi kandidat baru pending browser; model tetap beku. |
| Dua pertanyaan dashboard | DA-02/03/04/05/06/07; SQ-29/30/33/36; AS-002/003; slice FR-013 | Kontrak dan hitungan mock tersedia. Rekonsiliasi DB, insight PIC, dashboard Streamlit terintegrasi dan reporting lintas unit belum ditutup. |

Target tetap 20 Main Quest dan 42 Side Quest. Sprint ini tidak menaikkan status kriteria yang membutuhkan penerimaan QA/PIC.

## Protected checkpoint

app.ts SHA-256 kandidat `57A79968 D1FA9AA3 6D97AD8D 0D4BD70A 5FC4A5CB BEDFC415 D570FB0C 2A32F8F4`. Delta terdiri dari import router, mount setelah auth/CSRF, serta pengecualian metadata OperationalActivity dari audit umum. Menghapus hanya tiga perubahan ini dari kandidat menghasilkan tepat hash pra-sprint. Dua protected file lain, seluruh launcher, dan fingerprint acceptance lain dipertahankan. Nilai yang dipatok di manifest sebelumnya tidak diganti.

**READY FOR QA INTEGRATION setelah persetujuan target, DDL/fixture dan review fingerprint.** Audit sebelumnya tetap merupakan bukti historis. Shell yang teramati PowerShell 7.6.9. Konfirmasi lingkungan operator 7.7.0 yang diminta sebelum run terkontrol.
