# Aniver Live

Galeria mobile-first e telão ao vivo para uma festa única: fotos e vídeos de um grupo autorizado de WhatsApp, publicação automática, reação na mensagem original e reprodução contínua.

## Começar

1. Leia [AGENTS.md](AGENTS.md) e [docs/START.md](docs/START.md) quando a fundação estiver disponível.
2. Trabalhe em uma fase por vez, com testes e evidências.
3. Não conecte WhatsApp real nem faça deploy sem autorização e homologação.

Status: fundação documental; aplicação e integração ainda não implementadas. Nenhuma credencial ou mídia real pertence a este repositório público.


## V2
[Auditoria](docs/REFERENCE-AUDIT.md) · [ADR mobile](docs/decisions/ADR-002-mobile-gallery.md) · [Painel](docs/WALL-ADMIN.md) · [Concorrência](docs/CONCURRENCY-TESTS.md) · [Workflow AI-first](docs/AGENT-WORKFLOW.md). Verificação estrutural: `python3 scripts/verify-foundation.py`.


## V3
[Modelagem](docs/DATABASE-MODEL.md) · [Moderação mobile](docs/MODERATION-MOBILE.md) · [Scheduler de destaques](docs/FEATURED-SCHEDULER.md).


## V4
[Tema e templates Royal Duo](docs/EVENT-THEME.md) · [Configuração de exemplo](config/event.example.json). Dados reais somente em config/local/event.json (ignorado), não no Git.

## V5 — prévia visual executável
Em `apps/web`: `npm install`, `npm test`, `npm run dev`. [Guia de prévia](docs/UI-PREVIEW.md). Dados sintéticos por padrão, config real local ignorada; não deploy.


## V8 — VPS e rotas
Galeria /, painel /admin, telão /tela. Domínio planejado foto.etijucas.com.br. [Runbook VPS](docs/VPS-DEPLOY-V8.md); prévia local apenas, produção pendente.

## V9 — AI-first
[STATUS](docs/STATUS.md) · [CODE-MAP](docs/CODE-MAP.md) · [VPS-AUDIT](docs/ops/VPS-AUDIT.md). Não implantar preview.
