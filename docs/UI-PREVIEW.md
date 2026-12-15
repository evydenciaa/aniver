# Royal Duo V5 — prévia executável
Interface React/Vite local, não produto em produção. Em apps/web: npm install, npm test, npm run dev. Abrir URL exibida pelo terminal. Rotas hash #/galeria, #/admin e #/telao. npm run build e npm run preview para verificar bundle. Node >=22.12. Versões diretas fixadas; gerar e revisar package-lock.json antes de homologar. Nenhum serviço externo necessário depois de instalar. Sem autenticação, webhook, PWA, DB, WebSocket ou CDN nesta prévia; jamais expor publicamente. Vite escuta localhost. Não usar este store como backend. 
## Fluxos
Galeria: hero compacto, bottom tabs, grade TanStack Virtual, seção destaques, buffer de novidades fora do topo, viewer YARL com zoom/vídeo/compartilhamento/download. Moderação: filtros, sheet, destaque/ocultação/restauração, frequência, simular foto, importar arquivo local. Telão: 16:9, boas-vindas/live/encerramento, fullscreen, pause/skip, rodízio normal/extra. Assets sintéticos em SVG. Vídeos reais só se selecionados localmente, sem upload. Importados valem na aba atual; flags e amostras sintéticas sincronizam entre abas via localStorage, não concorrência real. O store é descartável; integrar API/versões/outbox conforme docs. Scheduler é prova visual parcial, não substitui gates V3 (completion persistente, checkpoint, fallback e testes de falha).
## Personalização
Colocar JSON real em config/local/event.json (ignorado). Dev middleware local projeta somente title, honorees, startsAt, sem endereço, e não inclui arquivo no build. Não usar --host 0.0.0.0 com dados reais. Dist usa nomes de exemplo; runtime definitivo deve servir manifest autorizado. Nenhuma foto real no repo. No mobile, testar 320/360/390/430px, iOS/Android, safe-area, zoom, scroll, importação e vídeo, dois tabs demo. Telão testar 1920x1080 e 1280x720, vídeo, esconder durante reprodução e N=5. Sem QR fictício; QR real depois da URL autorizada.
## Próximos passos
npm install/test/build, revisar lockfile/licenças, testes de browser e dispositivos. F01 permanece obrigatório; não confundir preview com F02/F07/F08 concluídos. Refatorar componentes conforme contratos, manter adapters e CSS. Não expor dev server nem publicar dados reais.

## Verificação e segurança
Vite 6.4.6 fixado após revisão do aviso GHSA-p4f5-76q4-ffq7; rodar npm audit e revisar lockfile antes de usar. Manter dev em loopback. Para teste em celular, servir apenas o build sintético (`npm run build`, `npm run preview -- --host 0.0.0.0`) em rede privada confiável e com firewall, sem arquivo real/credenciais; não usar como produção. O middleware de dados reais só atende loopback/Host local e não existe no build. O arquivo real não está no Git. Importação local não é compartilhada entre abas. Não há SW/PWA instalável nesta etapa.


V7: telão com preload, Cache Storage de amostras sintéticas, fade e watchdog; dados importados ficam na aba e não persistem. Diagnóstico local e botão de limpeza. Ver WALL-CACHE-V7.md.


V8: rotas canônicas /, /admin, /tela (aliases antigos migrados); navegação History API e Vite base '/'. Ainda é demo local, não expor na VPS. /admin da prévia NÃO tem auth; produção requer gate F02-R.

V9: main.jsx aponta a src/preview/entry.jsx; demo-data/preview-store movidos para src/preview. Sem mudança funcional pretendida; F02-P substitui dependência demo antes de produção.
