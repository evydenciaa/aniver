# Critério de aceite operacional
Nenhum teste simulado prova produção. Preview, integração, homologação e produção são ambientes distintos. Suite de produção deve usar PostgreSQL/Redis reais, workers, spool, HTTP e dois contextos de browser independentes. Não mockar API ou realtime. Teste local isolado, dados sintéticos; sem uso de produção ou credenciais no Git.
## Contrato de testes a implementar em F02 (rotas propostas; reconciliar com API real)
Fornecer comando npm run test:e2e:production que inicia/usa stack descartável local, sem depender de VPS. Falhar se serviço ausente, nenhum skip P0. Identificar modo runtime e rejeitar preview. Fixture de evento isolado, login real de operador; sem bypass de auth na aplicação publicada. Selectors estáveis data-testid em admin-upload, upload-file-state, gallery-media, wall-current-media; IDs públicos, não nomes privados. O teste deve usar upload real, observar estado durável via API e confirmar ambos browsers por ID; timeout explícito e trace sanitizado.
| ID | Cenário | Assert |
|---|---|---|
| E01 | JPEG 24MP EXIF 8, MPF, arrastar | variantes corretas, original privado, ambos clientes veem mesmo ID |
| E02 | 20 reentregas do webhook + 2 workers | 1 mídia, 1 sequência, ACK após persistência |
| E03 | 500 fotos + vídeos, concorrência WhatsApp | cada item estado terminal, zero perda silenciosa, fotos não bloqueadas |
| E04 | Tus interrompido >100 MB; refresh/reseleção | offset real retomado, checksum igual, 1 finalize |
| E05 | hide de mídia atualmente exibida | removida da galeria/telão conectado, restore mesmo ID |
| E06 | delta fora de ordem, gap, reconexão | replay correto, tombstone não ressuscita, scroll/viewer estáveis |
| E07 | falha worker após commit e antes de dispatch | reconciliação, sem duplicata ou arquivo parcial |
| E08 | admin anônimo, upload alheio, grupo errado | 401/403, nenhuma publicação, nenhum vazamento |
| E09 | TV offline/online, vídeo inválido, refresh | continuidade autorizada, watchdog e recuperação |
| E10 | disco/quota, 429, 413, lote parcial | backpressure explícito, outros itens continuam |
| E11 | 300 clientes, 3000 itens, 8h | p95/p99, RSS, CPU, IO, contadores e relatório; metas calibradas |
| E12 | backup e restore em ambiente descartável | original, variantes e estados restaurados, rollback digest |
E01–E10 devem virar testes automatizados no harness de integração; E11/E12 em perf/ops. Não declarar cobertura 100% sem execução. Evidência: comando, exit code, commit, ambiente, duração, números, falhas, sem dados privados. Playwright: https://playwright.dev/docs/test-projects e https://playwright.dev/docs/best-practices. Uppy/Tus: https://uppy.io/docs/tus/.

## Suíte automatizada atual (V14–V19)
- **Preview**: `npm run test:e2e:preview` (Chromium desktop + WebKit mobile emulado; 8/8 PASS).
- **Production stack (`compose.integration.yaml`)**: `npm run test:e2e:production` executa `production.spec.mjs`, `admin-moderation.spec.mjs` (`ADM01–ADM13`, upload direto `Só telão`, exclusão permanente multi-admin) e `wall-presentations.spec.mjs` (V19 apresentações texto/imagem+legenda, XSS literal, isolamento da galeria, `ETag/304`, TV pareada vs anônimo `401`, cancelamento e hide-durante-exibição).
- **Backend PostgreSQL/Redis real**: `apps/api/tests/Feature/PostgreSqlIntegrationTest.php` cobre `F02`, `E02`, `E05`, `E07`, `E08`, `E10`, `ADM05–ADM15`, V18 purge/upload `wall_only` e V19 segurança PN/LID, anti-race outbound, `image_caption`, `>500` mídias e confirmações idempotentes da TV pareada.
- **Carga, soak e backup/restore**: `scripts/e2e-load-soak.mjs` (`E11` Burst + Soak com SLO) e `scripts/e2e-backup-restore.sh` (`E12` fail-closed descartável), consolidados em `scripts/verify-release.py --mode production`. Ver evidências em [STATUS.md](STATUS.md) e [WALL-PRESENTATIONS-V19.md](WALL-PRESENTATIONS-V19.md).
