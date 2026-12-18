# Galeria mobile-first premium

Tema de festa configurável: nome, capa, paleta, tipografia, logotipo, fundo, motion; não hardcode homenageado. Começar em 320-430 px, testar 360/390/430, tablets e desktop. PWA manifest + icons + standalone, safe-area, viewport dynamic, navegação inferior fixa Ao vivo/Fotos/Vídeos. Hero compacto, contadores, indicador de conexão real (não falso live). Sem login de convidado complexo; acesso por link autorizado. Sem autoplay de vídeos na grade.

Grid responsiva com 2 colunas mobile, 3-5 maior; preservar proporção e ordem de leitura. Preferir grid virtualizada estável a masonry que remaneja tudo no prepend; se masonry, layout incremental e âncora por ID. Paginação 30, virtualizar janela + overscan, lazy decode, srcset/sizes, poster de vídeo, placeholder com dimensões. Não baixar alta resolução antes do viewer. Viewer fullscreen por media_id, swipe/zoom/pinch, teclado, foco, back, share/download autorizado, restaurar scroll. Preload só adjacentes, cancelar requests obsoletas. Reduzir motion quando solicitado; contraste e targets de toque >=44px, sem scroll horizontal.

Novidades entram em lote no topo quando usuário está no topo. Fora do topo, mostrar N novos momentos e manter posição; atualizar contadores por tipo. Não trocar a mídia do viewer se chegarem outras. Cache por filtro, uma requisição por cursor, merge idempotente. Offline: mostrar último conteúdo permitido e estado real de conexão, limpar caches revogados na reconexão. Service worker não cacheia credenciais nem API privada sem estratégia de autorização; atualização da aplicação não força reload durante visualização.

Metas propostas: LCP <=2,5s, INP <=200ms, CLS <=0,1 (p75), 3.000 mídias sem crescimento ilimitado de DOM, teste Safari iOS e Android Chrome em rede limitada. Nenhuma meta medida ainda.


## V2 — visual nativo e libs
ADR-002: TanStack Virtual + Yet Another React Lightbox Zoom/Video. Default V2 substitui duas colunas da V1 por três compactas tipo app Fotos, duas confortáveis opcional; miniatura 1:1, viewer sem crop. Ordem row-major e grupos por horário de publicação sem reordenar. Hero compacto de festa, conteúdo já no primeiro viewport, bottom tabs Ao vivo/Fotos/Vídeos, tema configurável. Pinch/double tap/swipe, vídeo inline controls, share nativo se suportado, fallback de download (não prometer salvar no rolo iOS). Não bloquear zoom de navegador. Viewer mediaId + snapshot estável, índice só no adapter; hide fecha/avança com aviso. Badge por filtro, buffer novidades fora do topo, scroll anchor e retorno do viewer. Lazy routes, srcset 320/640, poster. Gate F02-G antes de expandir, Safari/Android reais quando disponíveis.


## V4
EVENT-THEME.md e tema royal-duo definem hero compacto, azul-marinho/vinho/champagne, grade no primeiro viewport, nomes e idades do manifest autorizado. Destaques acima de Recentes conforme V3. Endereço fora da galeria por padrão. CSS inicial em apps/web/src/themes/royal-duo; integração e teste F07-T pendentes.

## V10 — Feed vertical nativo (precedência sobre grid default V2)
[ mobile feed contract ](MOBILE-FEED.md). Default uma mídia por card, proporção preservada; grade compacta opcional. Feed virtual com tamanho variável, 24 itens/página, cursor remoto pendente. Gallery.jsx é entrada de apresentação sem preview; preview/GalleryPreview.jsx injeta dados locais. Ver contrato e testes antes de implementar adapter real.
