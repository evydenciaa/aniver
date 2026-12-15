# Web (scaffold reservado)

F02 cria React/TS/Vite PWA com lockfile e checks. src/features/gallery, wall, admin; src/design-system, themes, shared. Referências docs/MOBILE.md e WALL.md. Não misturar lógica de ingestão ou segredos no frontend. Tema configurável; fixtures somente em dev/test.


V2: gallery/{feed,viewer,realtime,components}, wall/{engine,components}, admin/{wall,media,diagnostics}. Chunks independentes. ADR-002 e WALL-ADMIN. Não duplicar renderer entre preview e player.

## V5 — frontend de demonstração
`npm install && npm test`, depois `npm run dev`. Consulte [UI-PREVIEW](../../docs/UI-PREVIEW.md). Rotas hash de galeria, moderação e telão; não é runtime integrado. Dependências diretas fixadas, lockfile e validação de build pendentes.
