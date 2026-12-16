# Estado atual V9 — 2026-12-15
Próximo: F01-VPS + F01-E (SSH autorizado read-only, capacidade, versão real Evolution e coexistência webhook), depois F02 e fatia vertical F03–F05.
Código: prévia React/Vite Royal Duo, rotas / /admin /tela, moderação simulada, scheduler/cache/watchdog demonstrativos, adaptador PHP puro. Não é produção; admin demo sem auth.
Evidência histórica: 5 scheduler, 5 políticas cache, 4 rotas em VERIFY. PHP/burst, build/lockfile/browser/carga pendentes.
VPS: auditoria documental SmartDialer/Caddy/stackctl; sem SSH nesta conversa; DNS/TLS e capacidade atual não comprovados.
Bloqueios: acesso protegido, grupo/instância, política de publicação/retenção, gates F02–F11.
Histórico preservado em [history/STATUS-V1-V8.md](history/STATUS-V1-V8.md).

V9: AGENTS compacto, 9 skills e 3 regras; estado histórico separado, auditoria VPS e fonte demo movida para src/preview. Integração real ainda pendente.

Upload manual P0: branch de implementação adiciona seleção/drop até 500 arquivos, recibo local e validação preliminar; não é upload remoto. U02–U04 e build/browser pendentes. Priorizar fatia manual junto de F02–F05, independente do acesso Evolution. Ver BULK-UPLOAD.md.

Perfil Full HD: benchmark offline real agregado em CAMERA-FULLHD.md. Uppy headless + Tus escolhido como candidato de transporte (UPPY-UPLOAD.md); dependências/lockfile e backend ainda pendentes. Referência CLI offline adicionada; CSS fullscreen contain e admin desktop ajustados, validação visual/browser pendente.

Teste offline: 20/20 fotos Canon com MPF (frame primário), 4/4 testes seleção. Registry npm inacessível (EAI_AGAIN), Uppy ainda não instalado. Reproduzir gates no checkout. Nenhuma foto privada versionada.

Refatoração: NEXT centraliza ordem P0, gate release fail-closed e novos testes viewer/scheduler escala. Backend, integração, lockfile e suite E2E real continuam pendentes; ver E2E-ACCEPTANCE.md.

Playwright 1.66.0 pin de manifesto, smoke preview e primeira fatia E01/E05 real adicionados; sem instalação/build/browser. CI unit/browser sem deploy. Gate production bloqueado até E02–E12 e evidências completas.
