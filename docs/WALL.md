# Telão ao vivo

Player 16:9, fullscreen, cursor oculto, identidade da festa, QR autorizado opcional, fotos contain com fundo elegante/blur sem recortar rostos. 5-6s por foto e fade curto configurável; vídeo até fim ou cap configurado (default a confirmar), muted por padrão para autoplay. Não interromper reprodução normal com chegada nova; ocultação/segurança interrompe imediatamente quando online.

## Scheduler
Acervo elegível é persistente, paginado e reconciliável; não capar permanentemente por sender/replay/queue_limit. Fila fresh FIFO por published_sequence (mais antigas ainda não exibidas primeiro, para não causar starvation) e fila replay round-robin por ciclo. Exibir até 3 fresh seguidos e 1 replay quando ambos disponíveis; ajustar por backlog. Sem fresh, repetir acervo inteiro; sem acervo, arte idle. Registrar confirmação de exibição, não considerar prefetch como play. Novo conteúdo não reinicia ciclo; remove item oculto de ambas filas. Política explícita para vídeo longo; não prometer que todas as mídias serão exibidas durante festa curta se backlog maior que duração.

Engine pura testável, estado current ID, queue, played/cycle, asset readiness, retry/cooldown, snapshot version. Preload 1-2 próximas, cache LRU com limite de bytes e armazenamento disponível, fallback offline último acervo permitido. Watchdog startup/stall de vídeo, pular mídia com erro sem tela preta, retry limitado, ressincronizar ao voltar. Heartbeat 20s, polling degradado e diagnóstico; player deve sobreviver 8h. Operador pause/skip/hide/retry, proteção contra comandos repetidos. Não recarregar página por chegada de mídia.


## V2 — painel
WALL-ADMIN.md separa preview, previsão e estado reportado. CAS settings, commandId/ACK, heartbeat session/seq; snapshot stale explicitamente marcado. Simulador e player usam regras iguais/golden fixtures. ETA com duração real e backlog, nunca prometer exibição integral em festa curta. Hide exceção imediata. Testes CONCURRENCY-TESTS.


## V4
EVENT-THEME.md define idle, reprodução, destaque e encerramento em 16:9. Nomes/idades no layout; data, hora e endereço fora do telão por default. Contain sem crop, ornamentos laterais discretos, QR autorizado, fallback offline. F08-T. Scheduler V3 permanece independente.


V7: [WALL-CACHE-V7](WALL-CACHE-V7.md) define cache e slideshow executável de prévia. Separar readiness de exibição real, preload e fade com nós reaproveitados, watchdog e cooldown; manter gates de backend.

## V18–V19 — Exclusivas do telão e apresentações interativas
- **V18 (`Só telão`)**: `featured=true` substitui os destaques antigos por mídias exclusivas do telão (fora da galeria pública), exibidas em tela cheia sem sobreposições a cada `N` mídias normais (padrão `10`, configurável no `/admin`).
- **V19 (Apresentações interativas)**: renderização nativa HTML/CSS Full HD (`textContent`-only, imune a XSS) para `text_notice` e `image_caption` (tema Royal Duo), seguindo prioridade `show_now > next_transition > exclusiva > normal`, limite anti-starvation (`3` consecutivas), não interrupção de vídeo em `next_transition` e confirmação idempotente pela TV pareada. Ver [WALL-PRESENTATIONS-V19](WALL-PRESENTATIONS-V19.md).
