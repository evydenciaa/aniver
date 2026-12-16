# Execução imediata — fonte única de ordem P0
Leia STATUS, depois somente a linha pertinente do CODE-MAP e skill. PLAN contém gates completos, não é ordem de execução. Não reler histórico. Trabalhar na branch feat/bulk-camera-ingest / PR #1, verificar HEAD e conflitos antes de editar. Nenhum deploy implícito.
| Ordem | Fatia | Prova de conclusão |
|---|---|---|
| 1 | F02 scaffold e entrada produção + banco/Redis isolados; F01 VPS/Evolution read-only em paralelo | health real, migrations PG, lockfiles, build e testes |
| 2 | U02/U03 upload manual + F04/F05 publicação | JPEG sintético enviado pelo operador aparece em outro browser e telão; sem preview |
| 3 | F03 WhatsApp autenticado + mesma fila | webhook sintético autorizado e repetido não duplica; teste real autorizado separado |
| 4 | U04/F07/F08/F09 | progresso real, hide/restore nos dois dispositivos, cache e recuperação |
| 5 | F10/F11 | carga, soak, backup/restore, dispositivo real, consentimento/retencão, autorização |
Reações/respostas avançadas só após P0. Se SSH bloqueado, continuar local com fixture sintética; não inventar versão Evolution. Se npm indisponível, registrar e não falsificar lockfile. Um responsável por migrations e deploy. Não mover gate para verde por teste de prévia.
Comandos: python scripts/verify-foundation.py; node --test apps/web/tests/*.test.mjs; python scripts/verify-release.py --mode preview (após npm install e lockfile). Produção exige --mode production e suite E2E real conforme docs/E2E-ACCEPTANCE.md.
