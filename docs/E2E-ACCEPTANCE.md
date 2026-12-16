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

## Harness inicial publicado
Preview: npm run test:e2e:preview (Chromium desktop + WebKit mobile emulado; não substitui dispositivos). Production: npm run test:e2e:production, E01/E05 inicial com ANIVER_E2E_URL loopback, ANIVER_E2E_DISPOSABLE=1, ANIVER_E2E_JPEG sintético, ANIVER_E2E_USER/PASSWORD locais. Health {mode:'production',environment:'e2e'}, login-user/password/submit e data-state/data-media-id no contrato; política auto-publicação previamente configurada na fixture. Não usar credenciais reais. Fixture com apenas uma mídia inicial para teste determinístico. Não usar trace com credenciais; E02–E12 ainda pendentes. verify-release mantém bloqueio explícito até suite completa e evidências. CI unit/browser não publica nem executa na VPS; npm ci falha até lockfile revisado.
