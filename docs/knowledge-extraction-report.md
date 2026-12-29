# Automatic Knowledge Extraction & Persistence — Implementation Report

## 1. Root Cause
- **Trigger terlalu sempit**: Auto Learning sebelumnya hanya dipanggil pada `recordKanbanApprovalAction` (task Kanban yang selesai dengan formal PO approval), sehingga sesi/prompt biasa (seperti inspeksi struktur folder) tidak pernah memicu ekstraksi pengetahuan.
- **Single classification**: Satu task hanya menghasilkan satu klasifikasi; pengetahuan non-skill (seperti struktur direktori `PROJECT_KNOWLEDGE` atau ringkasan aktivitas `EPISODIC_MEMORY`) terlewat apabila tidak memenuhi kriteria skill.
- **Tidak ada upsert & freshness**: `memory-service.js` hanya menolak duplikat, belum mendukung upsert berversi atau penandaan `stale`.

## 2. Perubahan Pipeline & Storage Routing
Ditambahkan modul [knowledge-extractor.js](file:///C:/Users/man/it-command-center/mods/itcc/knowledge-extractor.js) yang bekerja bersama [autoskill-pipeline.js](file:///C:/Users/man/it-command-center/mods/itcc/autoskill-pipeline.js) dan [memory-service.js](file:///C:/Users/man/it-command-center/mods/itcc/memory-service.js):
- **Multi-Item Extraction (`extractMultiItemKnowledge`)**: Mengekstrak 0, 1, atau beberapa item dari observasi, tool results, user feedback, dan task results.
- **Routing**:
  - `PROCEDURAL_KNOWLEDGE` -> `Skill Registry` (`skills.v1.json`, via `runAutoSkillPipeline`)
  - `PROJECT_KNOWLEDGE` -> `Project Knowledge Base` (`memory.v1.json`, `scope: workspace/component`, `category: architecture`)
  - `SEMANTIC_KNOWLEDGE` -> `Knowledge Base` (`memory.v1.json`, `category: contract`)
  - `EPISODIC_MEMORY` -> `Episodic Memory` (`memory.v1.json`, `scope: task/workspace`, `category: summary/issue`)
  - `USER_PREFERENCE` -> `User Preferences` (`memory.v1.json`, `category: preference`)
  - `PROJECT_CONVENTION` -> `Project Rules` (`memory.v1.json`, `category: convention`)
  - `TRIVIAL_KNOWLEDGE` & `NOISE` -> `Discard`

## 3. Integration Points & Freshness
- **Lifecycle Triggers** ([controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js)): `triggerAutomaticLearningAction` dipanggil pada `agent_completed`, `error_occurred` (di `syncRuntimeTransitions`), serta `evaluateAcceptedTaskForLearning` di [learning-service.js](file:///C:/Users/man/it-command-center/mods/itcc/learning-service.js).
- **Upsert & Freshness** ([memory-service.js](file:///C:/Users/man/it-command-center/mods/itcc/memory-service.js)): `upsertMemoryRecord` (inkremen `version` saat konten berubah, skip jika identik), `markStaleMemoryRecords` (menandai `stale: true`), dan `retrieveRelevantProjectKnowledge` (memfilter record `stale` sebelum di-inject ke konteks agent).

## 4. Hasil Pengujian
`node --test tests/knowledge-extraction-persistence.test.mjs tests/autoskill-pipeline.test.mjs tests/mvp9-health-recovery.test.mjs`: **24 / 24 lulus** (termasuk 3 skenario di [knowledge-extraction-persistence.test.mjs](file:///C:/Users/man/it-command-center/tests/knowledge-extraction-persistence.test.mjs)):
- Skenario utama (*Periksa struktur folder project saat ini...*): menghasilkan `PROJECT_KNOWLEDGE` + `EPISODIC_MEMORY`, 0 skill tak perlu, tanpa duplikasi saat diulang, tetap tersedia setelah simulasi restart, dapat diakses agent lain di project yang sama, dan terisolasi dari workspace lain.
- Freshness: record `stale` dikecualikan dari retrieval hingga di-refresh lewat `upsertMemoryRecord` (`version: 2`).
- Security: mode `readOnly` / `manual` dihormati dan prompt injection diblokir.

## 5. Security Assessment & Known Limitations
- **Security**: Tidak ada kredensial/secret yang disimpan; input diperlakukan sebagai *untrusted*; `PROJECT_KNOWLEDGE` dan `PROJECT_CONVENTION` tidak pernah dipromosikan otomatis ke scope `global`; seluruh data tersimpan di `<appHome>/data/itcc/*.v1.json` (bukan di source code project).
- **Known Limitations**: Ekstraksi saat ini menggunakan aturan deterministik dan pengelompokan baris tanpa pemanggilan LLM eksternal tambahan; deteksi stale otomatis pada perubahan file Git belum dikaitkan ke file-watcher OS (dipanggil eksplisit via `markStaleMemoryRecords`).
