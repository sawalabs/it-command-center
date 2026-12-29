# AutoSkill Intelligence & Quality Improvement Report

## 1. Root Cause Permasalahan AutoSkill Sebelumnya
- **Tidak ada klasifikasi pengetahuan**: `evaluateAcceptedTaskForLearning` di `learning-service.js` hanya mengandalkan 2 regex (`TRIVIAL_TASK_RX` dan `HIGH_VALUE_SKILL_RX`), sehingga aktivitas/bug trivial tetap lolos menjadi skill.
- **Tidak ada generalisasi**: Judul task, path absolut (`D:\project\...`), session ID, dan hasil eksekusi disalin mentah ke `name` (`Procedure: ...`) dan `instructions`.
- **Tidak ada Quality Gate**: Tidak ada penilaian berbobot maupun *hard rejection rules* untuk activity log, klaim tak terverifikasi, atau duplikat tanpa peningkatan.
- **Deduplikasi dangkal**: Hanya mengecek `slug`/`name` persis sama, tidak mendeteksi overlap semantik atau konflik instruksi.

## 2. Analisis Arsitektur Existing
- Pipeline sebelumnya berjalan dari `decideCentralApprovalAction` (`controller.js`) -> `evaluateAcceptedTaskForLearning` (`learning-service.js`) -> `createSkillRecord` (`skill-service.js`) & `createMemoryRecord` (`memory-service.js`) -> `resolveExecutionContextWithSkills` (konteks eksekusi agent).
- Gate eligibilitas (`checkLearningEligibility`) sudah kuat (wajib `done`, QA `passed`, PO `approved`, dan idempoten per `(task_id, revision)`), sehingga dipertahankan sepenuhnya.

## 3. Perubahan Arsitektur & Learning Pipeline
Menambahkan [autoskill-pipeline.js](file:///C:/Users/man/it-command-center/mods/itcc/autoskill-pipeline.js) dengan tahapan modular:
`Experience Extraction` -> `Knowledge Classification` (7 kelas) -> `Security Validation` (untrusted input) -> `Knowledge Generalization` (hapus path/session/timestamp) -> `Existing Skill Discovery` (exact + overlap semantik + konflik) -> `Skill Synthesis` (`SKILL.md`) -> `Quality Gate` (6 metrik berbobot + hard rejection rules + bounded revision max 2x) -> `Skill Decision` (`CREATE_SKILL`, `UPDATE_SKILL`, `CREATE_MEMORY`, `REVIEW`, `REJECT`, `QUARANTINE`, `DISCARD`).

## 4. File & Modul yang Dimodifikasi
- **Baru**: [autoskill-pipeline.js](file:///C:/Users/man/it-command-center/mods/itcc/autoskill-pipeline.js)
- **Diperbarui**: [learning-service.js](file:///C:/Users/man/it-command-center/mods/itcc/learning-service.js), [skill-service.js](file:///C:/Users/man/it-command-center/mods/itcc/skill-service.js), [knowledge-view.js](file:///C:/Users/man/it-command-center/mods/itcc/knowledge-view.js)
- **Test**: [autoskill-pipeline.test.mjs](file:///C:/Users/man/it-command-center/tests/autoskill-pipeline.test.mjs)

## 5. Perubahan Prompt / Sintesis Skill
Sintesis tidak lagi menyalin judul & log mentah. Format `SKILL.md` (`synthesizeSkillMarkdown`) kini menghasilkan struktur ringkas: `Objective`, `Prerequisites`, `Workflow` (langkah actionable bernomor), `Constraints`, `Expected Output`, `Validation Criteria`, dan `Failure Handling` tanpa metadata internal.

## 6. Contoh Skill Sebelum vs Sesudah
- **Sebelum**:
  - Input: *"Pada D:\project\project-a, agent melakukan pengurangan dengan cara 2-1."* -> berpotensi masuk sebagai log/skill mentah.
  - Task bug: `Procedure: Fix bug X` dengan path `D:\project\api\auth.js` dan session `t1s` disalin mentah.
- **Sesudah**:
  - Input *"2-1"* -> diklasifikasikan `TRIVIAL_KNOWLEDGE` -> **`DISCARD`**.
  - Task bug terverifikasi -> path & session dihapus (`stripSpecificArtifacts`), diklasifikasikan `PROCEDURAL_KNOWLEDGE`, dinilai Quality Gate (`>= 85`), dan dibuat sebagai `candidate` dengan workflow profesional & terstruktur.

## 7. Hasil Pengujian Acceptance Criteria
`node --test tests/autoskill-pipeline.test.mjs tests/mvp9-health-recovery.test.mjs`: **21 / 21 lulus** (13 test AutoSkill + 8 test MVP 9):
- `2-1` -> `DISCARD`
- Membuka directory -> `EPISODIC_MEMORY` -> `DISCARD`
- Preferensi coding -> `USER_PREFERENCE` -> `CREATE_MEMORY`
- Aturan folder -> `PROJECT_CONVENTION` -> `CREATE_MEMORY`
- Fakta teknis -> `SEMANTIC_KNOWLEDGE` -> `CREATE_MEMORY`
- Solusi bug terverifikasi & reusable -> `CREATE_SKILL` (`candidate`, path/session dibersihkan)
- Peningkatan skill existing -> `UPDATE_SKILL`
- Pengalaman duplikat -> diblokir idempotency
- Solusi belum terverifikasi -> `REJECT`
- Prompt injection -> `QUARANTINE`
- Credentials -> `REJECT` + redacted
- Konflik dengan skill existing -> `REVIEW`
- E2E: `candidate` -> `active` -> di-resolve oleh `resolveExecutionContextWithSkills` untuk task baru.

## 8. Security Assessment
Seluruh input diperlakukan sebagai *untrusted*: prompt injection dikarantina (`QUARANTINE`), kredensial di-redact dan ditolak (`REJECT`), learning tetap terpisah dari authorization, dan skill baru selalu berstatus `candidate` (tidak pernah langsung `active`).

## 9. Resource Consumption Assessment
Pipeline berjalan secara deterministik tanpa memanggil LLM tambahan per tahap, dibatasi maksimal 2 kali revisi (`maxRevisions: 2`), dan menyimpan metrics observability terbatas (`qualityScores` max 50, `rejectionReasons` max 30).

## 10. Known Limitations
- Klasifikasi & kemiripan semantik saat ini menggunakan aturan deterministik + token overlap (tanpa embedding model lokal).
- Promosi dari `candidate` -> `validated` -> `experimental` -> `active` dilakukan melalui review di UI Knowledge & Skills.

## 11. Rekomendasi Pengembangan
- Menambahkan UI ringkas untuk menampilkan `learningStore.metrics` (observability dashboard) di tab **Learning History** apabila diperlukan.
