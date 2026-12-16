# Evidências de verificação

Fundação: revisar caminhos, frontmatter e links internos; estado inicial sem runtime. Não declarar testes aprovados quando não executados.

Para cada ticket: data, commit, ambiente sintético/real autorizado, comandos, exit codes, resultado observado, artefatos sanitizados, riscos e próximos passos. Testes críticos: duplicate webhook 20x; concorrência 2 workers; crash entre DB/dispatch; rollback de sequência; reentrega fora de ordem; 100 fotos/20 vídeos; viewer fixo por ID; 3.000 itens; 300 clientes; 8h wall; grupo incorreto; remoção/tombstone; reação falha sem afetar publicação. Metas de latência e capacidade são propostas, medir p50/p95/p99 com workload e host registrados.


## V2 — 2026-12-14
Revisões observadas em REFERENCE-AUDIT; fontes oficiais em ADR-002 e AGENT-WORKFLOW. Verificador estrutural Python sem dependências adicionado; executar local/CI. Não confundir verificação documental com teste de runtime. F01/F02-G e gates restantes pendentes.


## V3 — 2026-12-14
Leitura estática e contratos V3 publicados. Schema/scheduler não executados. Verificação estrutural por leitura do GitHub; script Python a executar no checkout. Gates V3 pendentes.


## V4
Paleta adaptada de inspeção visual da referência; config de exemplo e CSS adicionados. Sem dados pessoais no commit. Verificar schema, contraste, render e integração nos gates; nenhum teste de interface executado nesta fase.

## V5
Manifesto, código de prévia e testes Node adicionados. Verificar npm install/test/build e dispositivos no checkout; não houve instalação de dependências ou homologação de browser nesta publicação.

V5 — testes unitários: Node v22.16.0 `node --test tests/*.test.mjs`, 5/5 aprovados em cópia local dos três blobs, hashes Git conferidos com commit 471b4da. Casos: intervalo 5, ocultação, skip, item único e RR 3 destaques. Sem acesso DNS ao registry.npmjs.org no ambiente de auditoria, portanto npm install/build e browser não executados; lockfile pendente. Vite atualizado a 6.4.6 conforme aviso GHSA-p4f5-76q4-ffq7, audit completo pendente.

## V6
Leitura de OpenAPI histórico, rotas, middleware, serviços de mensagem, webhook producer e Whatsmeow. Adapter e fixtures PHP, modelo de rajada JS e teste adicionados. Testes devem ser executados no checkout; não afirmar resultados sem execução. Sem conexão, chamada real, deploy ou teste de carga. Gate F01-E pendente.


V7 — auditoria estática das fontes de cache/preload/player do Evento Vivo. Testes puros adicionados; executar no checkout. Sem browser, carga ou teste real de offline nesta publicação.

V7 — Node v22.16.0: `node --test tests/wall-cache.test.mjs` em cópia local dos três blobs; Git hashes conferidos com main 4d28fb7: cache-policy cc6d16725082c42fd170d26c3af714e23f1410de, playback-policy 1820b2bd5d532835c40634d0f9857f2dc808ea22, testes fab6d0405645b49da53ccfede8c228261889bfac. Resultado 5/5 PASS (eviction, version/hide, autorização de cache remoto, pausa, stall/cooldown). Não testa DOM, Cache API real, vídeo/codec, rede, integração ou soak. Nenhum build/browser/deploy nesta etapa. F08-C/F08-CP continuam pendentes.


## V8 — 2026-12-15
Fontes e revisão em VPS-DEPLOY-V8.md. DNS público não pôde ser consultado neste ambiente. Rotas e testes adicionados; sem SSH, Docker, TLS, deploy ou alteração de webhooks. Testes de navegador e infraestrutura pendentes.

V8 — Node v22.16.0: node --test tests/routes.test.mjs 4/4 PASS em cópia local, hashes Git idênticos à main d86c699: routes.js 9ede71ba2a43d57d39ef4c9866a91bb46987add2, routes.test.mjs f2520b1a5ab16fe4b68d6d2f78485460ab0d09bb. Teste puro do resolvedor, não HTTP/refresh de navegador, auth, DNS, TLS ou deploy.

## V9 — 2026-12-15
Auditoria estática das fontes oficiais Antigravity/Codex, stackctl e audit_vps_runtime.sh. Organização de contexto, coleta VPS e mapa revisados. Sem SSH, deploy, teste de descoberta cliente ou runtime nesta etapa. Verificação estrutural a executar no checkout.

## Upload manual P0
Adicionados testes puros de seleção (formatos, tamanho, limite e bytes), ainda não executados nesta publicação. Revisão estática; sem build, browser, backend, teste de carga ou deploy. U01–U04 permanecem abertos.

## Perfil Full HD — 2026-12-16
Benchmark offline Pillow 12.3.0/NumPy, 20 JPEG de câmera autorizados, 4 qualidades, orientação corrigida; resultados agregados em CAMERA-FULLHD.md. Q92 8.76 MB de 145.80 MB; PSNR médio 42.63 dB. Sem dados pessoais publicados no Git. Não constitui teste de libvips, FFmpeg, browser, servidor ou upload. CSS fullscreen/admin e integração Uppy ainda exigem build/browser e gates U01–U04.

2026-12-16: Node v22.16.0 `node --test tests/upload-selection.test.mjs` 4/4 PASS, cópias locais com hashes Git 13dab95c36831eeeedd5bc90d3e0b1f4f81db35e (selection) e 95610046c4f9284baa5ea4092dc5114970ab917e (tests). CLI câmera: primeiro teste revelou MPO em todos os JPEGs; correção primário frame 0, 20/20 PASS em cópia local, hash b0235f96dc28a7975040eeba485dc7991ecae24f. npm view @uppy/core falhou EAI_AGAIN registry.npmjs.org; instalação/lockfile/build não executados. Sem libvips, deploy ou upload real. Gates permanecem abertos.

## AI-first / performance — 2026-12-16
Node v22.16.0 em cópias locais de blobs verificadas via git hash-object: scheduler 52ec3ee0b9847499c96f1d96c5895171a747ad81, reconcile 07a027ef12c780413299443f4774814d049b1b27, scheduler-scale 72be6c3b14409152d2108e724d99be4188dd5de8, viewer-reconcile 09cc2fff745491b60498e5ec661609d081b890e9. `node --test tests/*.test.mjs` nesse subconjunto: 4/4 PASS (~1.35s), escala 3000 itens, ausência de repetição imediata, ocultação, atualização URL/version e ordem viewer. Não testa DOM. Benchmark local 100 chamadas choose, 3000 itens/2500 já vistos, 10 warmups: anterior 72d4c0b98ec8b87cac94781efd15fdbfbf395cbd 2108.73ms; atual 39.84ms (52.9x nesta microoperação; não extrapolar para player completo). Playwright/CI adicionados, não executados; lockfile/build/stack real e E02–E12 pendentes. E01/E05 é contrato executável inicial, não teste aprovado. SmartDialer stackctl blob f0520dccacc9d49db778544f367a1b43a4aec723 e Caddy compose 30c7d40a806f920ed8de5df3017123bd9b0729dc revisados estaticamente; sem alteração externa.
