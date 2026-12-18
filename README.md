# ANIVER — Galeria Mobile ao Vivo & Telão Full HD

Aplicação de galeria mobile-first estilo app nativo, central administrativa de moderação/upload massivo e telão ao vivo Full HD (`1920×1080`) para evento único, recebendo fotografias e vídeos pelo WhatsApp (Evolution Go `0.7.3`) e por upload profissional retomável da câmera (Uppy + Tus).

> **Estado atual (`V16` — em produção)**: publicado em `https://foto.etijucas.com.br/` (`/` galeria mobile, `/admin` central de moderação e upload, `/tela` telão ao vivo Full HD) com CI Linux **5/5 verde** e `11/11` containers saudáveis. Ver [docs/STATUS.md](docs/STATUS.md) e [docs/VERIFY.md](docs/VERIFY.md).

## Arquitetura & Superfícies

| Rota | Função | Destaques |
| --- | --- | --- |
| `/` | Galeria mobile-first (`Royal Duo`) | Feed vertical virtualizado (`TanStack Virtual`), cards limpos sem rodapé, cabeçalho em arco, barra sticky translúcida, dock inferior flutuante, viewer com zoom/swipe/compartilhamento, keyset 24, tempo real via Reverb WSS + HTTP delta |
| `/admin` | Central de moderação e operação (100% PT-BR) | Autenticação + RBAC + CSRF, moderação em 1 clique nas miniaturas (`Ocultar`/`Desfazer`/`Destacar`), upload massivo retomável Uppy + Tus (até 500 arquivos/lote), identidade visual dinâmica da festa, controle remoto do telão, inbox privado do WhatsApp + reações/respostas com emojis, diagnósticos e logs de auditoria |
| `/tela` | Telão ao vivo Full HD (`1920×1080`) | Somente leitura (zero controles admin/demo), palco seguro sem cortar a moldura externa, contorno ajustado às bordas reais da mídia (retrato ou paisagem), coroa superior `★ Momento especial`, assinatura simétrica, cache autorizado, preload, watchdog, heartbeat da TV pareada e QR Code SVG offline |

### Stack de Produção
- **Backend**: Laravel 12 (PHP 8.3 FPM + OPcache JIT + `config:cache`/`route:cache`/`event:cache`), PostgreSQL 16, Redis 7, Laravel Reverb (WSS), `tusd v2.8.0`, `libvips` (pirâmide single-decode 24 MP/MPF/EXIF/sRGB), `FFmpeg` (MP4 faststart + Range `206` + posters).
- **Workers isolados**: `worker-core` (`realtime,reaction,publish,inbound,reconcile`), `worker-photo-manual` (`0.60 vCPU`), `worker-photo-whatsapp` (`0.30 vCPU`), `worker-video` (`0.25 vCPU`) e `scheduler` (reconciliador automático 1/min).
- **Gateway**: Nginx (`nginx:1.27.4-alpine`) servindo SPA versionada, `X-Accel-Redirect` para variantes públicas, proxy unbuffered para Tus/Reverb e rate-limit em C para `/api/public/`.
- **WhatsApp**: Evolution Go `0.7.3` (webhook autenticado, allowlist fail-closed, deduplicação, suporte controlado a `IsFromMe` com anti-loop em 5 camadas, reações em dois estágios `🕒 → 📸`).

## Política Estrita de Privacidade & Segurança

Nenhuma fotografia real, nome pessoal de homenageado, endereço do local do evento, senha, token, chave privada, IP interno ou JID real pertence a este repositório público. Todos os dados da celebração são configurados exclusivamente no banco privado da VPS via `/api/admin/event/branding` e variáveis em `/srv/secrets/aniver/` (`chmod 600`).

## Desenvolvimento & Verificação Local

```bash
# Verificação estrutural (30 arquivos obrigatórios, 10 skills, 3 regras, imports)
python3 scripts/verify-foundation.py

# Frontend: testes unitários (39/39), build produção e Playwright preview
cd apps/web
npm ci
npm test
npm run build
npm run test:e2e:preview

# Backend: testes puros do contrato Evolution Go (21/21)
php apps/api/tests/Unit/EvolutionGo/contract-test.php

# Gate completo de prévia (raiz do repositório)
python3 scripts/verify-release.py --mode preview
```

## Mapa de Documentação

- [AGENTS.md](AGENTS.md) — invariantes de engenharia, privacidade e segurança.
- [docs/START.md](docs/START.md) — ponto de entrada enxuto para desenvolvimento e agentes.
- [docs/STATUS.md](docs/STATUS.md) — estado atual de produção, digests imutáveis e métricas.
- [docs/CODE-MAP.md](docs/CODE-MAP.md) — mapa de arquivos, módulos, contratos e skills.
- [docs/PLAN.md](docs/PLAN.md) — checklist incremental de gates `F01–F11` e `V2–V16`.
- [docs/VERIFY.md](docs/VERIFY.md) — histórico completo de evidências de verificação.
- [docs/NEXT.md](docs/NEXT.md) — checklist final pré-evento e manutenção.
- [docs/ops/OPERATOR-RUNBOOK.md](docs/ops/OPERATOR-RUNBOOK.md) — manual prático do operador para o dia do evento.
