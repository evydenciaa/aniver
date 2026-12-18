---
name: media-pipeline
description: "Implementa download, filas foto/vídeo, variantes FFmpeg, spool e backpressure."
---
# media-pipeline
Defina orçamento/idempotência por etapa; valide MIME, bytes e storage privado. Teste crash spool/commit, 100 fotos/20 vídeos, duplicatas e isolamento, PG/Redis real. Sem carga na VPS sem gate.

Referências sob demanda: [PIPELINE.md](../../../docs/PIPELINE.md) · [DATABASE-MODEL.md](../../../docs/DATABASE-MODEL.md) · [EVOGO-BURSTS.md](../../../docs/EVOGO-BURSTS.md) · [CONCURRENCY-TESTS.md](../../../docs/CONCURRENCY-TESTS.md).
Registre evidência/bloqueio em VERIFY/STATUS; gate só com prova. Respeite AGENTS.md.

Para origem manual, leia [BULK-UPLOAD.md](../../../docs/BULK-UPLOAD.md) e skill bulk-upload; pipeline único, sem dependência obrigatória de inbox WhatsApp.

Perfil JPEG atual: [CAMERA-FULLHD](../../../docs/CAMERA-FULLHD.md); parede contain 1920×1080 Q92 4:4:4 candidato, gallery 1600; validar libvips contra referência offline. Não versionar fotos privadas.
