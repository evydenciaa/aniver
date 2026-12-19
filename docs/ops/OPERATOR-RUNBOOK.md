# Manual do Operador — ANIVER (Dia do Evento)

Guia prático e direto para operar a galeria mobile (`/`), o painel administrativo (`/admin`) e o telão Full HD (`/tela`) com segurança. Nenhum segredo ou dado pessoal fica neste arquivo.

## 1. Acesso e Segurança (`/admin`)
- Acesse `/admin` sempre via HTTPS e entre com sua credencial de `admin` ou `operator`.
- Antes do início do evento, **altere a senha inicial** do administrador na VPS e encerre sessões de dispositivos que não ficarão em uso.
- O painel é 100% autenticado: nunca compartilhe sua sessão ou cookies em dispositivos públicos (a TV oficial deve usar apenas `/tela`, nunca `/admin`).

## 2. Upload Profissional da Câmera (Canon / Cartão SD)
1. Na aba **Moderação e Envio**, escolha o destino do lote na barra superior:
   - **Galeria e telão** (padrão): publicação normal na galeria mobile e no rodízio principal do telão.
   - **Só telão**: mídia exclusiva do telão (ex.: vídeos/artes institucionais ou homenagens) — já nasce classificada antes da publicação, **nunca aparece na galeria mobile** e entra nas inserções programadas em tela cheia.
2. Arraste as fotos JPEG ou vídeos MP4/MOV diretamente para a barra **Enviar fotos ou vídeos** (até **500 arquivos por lote**).
3. A publicação é **100% automática**: cada foto aparece no destino selecionado assim que termina seu processamento individual (não espera o lote inteiro acabar).
4. Se a internet oscilar, o upload retomável (Tus) continua de onde parou automaticamente; arquivos com erro individual podem ser reenviados sem perder o restante do lote.
5. Lotes concluídos sem falhas (`>= 5` arquivos) compactam automaticamente, ou podem ser recolhidos/limpos pelos botões **Compactar** e **Limpar lote**.
6. Fotos de convidados no WhatsApp passam por um worker isolado (`worker-photo-whatsapp`), portanto subir centenas de fotos da câmera não atrasa o WhatsApp.

## 3. Moderação Rápida em 1 Clique
Na grade de miniaturas em **Moderação e Envio**:
- **Olho (`Ocultar` / `Restaurar`)**: oculta imediatamente a mídia da galeria mobile e do telão sem abrir modal; o aviso no topo oferece **Desfazer** por 6 segundos. Restaurar recoloca a mídia mantendo o mesmo ID.
- **Tela (`Só telão` / `Voltar à galeria`)**: move a mídia para a fila exclusiva do telão (remove da galeria mobile e da contagem pública; exibe em tela cheia limpa sem molduras/legendas a cada `N` mídias normais). Clicar novamente devolve a mídia à galeria.
- **Exibir agora (`Tv` / Telão)**: envia comando imediato (`show_now`) para mostrar uma mídia publicada (normal ou `Só telão`) no telão oficial na hora, sem perder os créditos de rodízio das mídias normais.
- **Ampliar (`Maximize`)**: abre detalhes completos (papel e nome do remetente/operador, contexto de grupo, arquivo original, horários de captura/envio/recebimento/publicação em Brasília e versão confirmada `✓ vN`), reprocessamento e (para `admin`) exclusão permanente.
- **Lixeira (`Excluir permanentemente`, apenas `admin`)**: localizada separadamente na extremidade direita do card para evitar cliques acidentais. Abre modal com prévia, identificação e checkbox obrigatório de confirmação. Remove imediatamente da galeria, do telão, de outros painéis conectados e bloqueia URLs (`404`), excluindo o arquivo original e todas as variantes do disco e liberando a cota de armazenamento. **Ação irreversível.**
- **Seleção em lote (`Selecionar`)**: botão opcional no topo da grade para selecionar várias mídias (até 50) e aplicar **Ocultar**, **Restaurar**, **Só telão** ou **Voltar à galeria** em uma operação auditada (exclusão permanente é sempre individual com confirmação).
- **WhatsApp (`Mensagem`)**: permite reagir com emojis ou enviar resposta citada diretamente para a mensagem original no grupo autorizado.
- Cada card mostra o selo de versão confirmada pelo servidor (`✓ vN`) após cada ação editorial e identifica claramente `Participante`, `Conta própria` ou `Operador`.
- Use os filtros de estado (`Todas`, `Publicadas`, `Só telão`, `Ocultadas`, `Processando`, `Falhas`), origem (`WhatsApp` / `Câmera`), tipo (`Fotos` / `Vídeos`) e a busca por remetente/arquivo para localizar rapidamente qualquer registro.

## 4. Identidade da Festa (Galeria e Telão)
- Na aba **Telão e Festa**, seção **Identidade da Festa** (exclusiva para perfil `admin`), é possível ajustar nomes, idades, data/horário, frases e marcar/desmarcar:
  - Exibir data, horário ou nome do local na galeria e no telão.
  - Exibir/ocultar o **QR Code SVG offline** na tela de boas-vindas/encerramento do telão.
- O endereço físico nunca é exposto nas APIs públicas.

## 5. Apresentações Interativas no Telão (Exibição Única — Painel e WhatsApp)
Permite exibir avisos de texto e fotos com legenda no padrão Royal Duo diretamente na **TV oficial pareada** (`/tela`), **apenas uma única vez** (nunca entram no rodízio permanente nem vazam na galeria mobile `/`).

- **Pré-requisito essencial**: pareie o navegador da TV física clicando em **Parear este navegador como TV oficial** na aba `Telão e Festa` (o status **TV oficial: Conectada** aparece diretamente no topo da seção `Apresentações`). Telas `/tela` abertas sem pareamento continuam exibindo fotos, vídeos e mídias `Só telão` normalmente, mas não consomem avisos únicos.
- **Pelo Painel Administrativo (`/admin` → `Telão e Festa` → `Apresentações`)** — funciona mesmo sem Evolution Go:
  1. Escolha **Aviso de texto** ou **Foto publicada + legenda** (selecione uma foto já publicada no acervo).
  2. Digite a mensagem (suporta acentuação, emojis e quebras de linha; o telão ajusta automaticamente o maior tamanho de fonte que caiba na área segura de 5% sem cortar).
  3. Defina a duração pelos atalhos (`5s`, `10s`, `15s`, `30s`, `60s`) ou campo livre (`1` a `120` segundos, padrão `30 s`), escolha o visual Royal Duo e confira a prévia 16:9 sincronizada.
  4. Clique em **Apresentar na próxima transição** (aguarda o slide/vídeo atual terminar) ou **Exibir agora** (entra imediatamente — inclusive se o telão estiver pausado, retornando pausado ao terminar).
  5. Acompanhe o histórico (horário em Brasília, duração solicitada vs visível, status `Concluída`, `Interrompida`, `Expirada` ou `Cancelada`) e use **Cancelar** ou **Reexibir** (cria um novo aviso único com novo ID). Se a TV recarregar ou perder energia no meio de um aviso, ele fica marcado como **Interrompida** e não volta sozinho para a fila.
- **Pelo WhatsApp (somente conta própria autorizada no grupo da festa)**:
  - Prefixo numérico define o tempo: `5-Atenção convidados!` (`5 s`), `10-O jantar está servido!` (`10 s`); sem prefixo exibe por **`30 s`**.
  - Foto enviada com legenda pela conta própria autorizada recebe apresentação informativa única após publicação e depois permanece normalmente no rodízio sem repetir a legenda.
  - Mensagens de convidados no grupo continuam estritamente privadas ao operador.
- **Contador e barra no telão**: ficam desativados por padrão no `/tela` para manter o visual limpo; administradores podem habilitá-los opcionalmente em `Apresentações` → opções de exibição.

## 6. Operação do Telão Full HD (`/tela`)
1. Abra `/tela` no navegador da TV/notebook conectado ao telão e ative tela cheia (`F11` ou clique no botão discreto no canto inferior direito).
2. Para controle remoto completo e confirmação oficial das apresentações, pareie a TV oficial pela aba **Telão e Festa** → **Parear este dispositivo como TV oficial** no `/admin` (acompanhe o heartbeat de saúde da TV ao vivo).
3. Na aba **Telão e Festa** do `/admin`, alterne entre **Boas-vindas** (nomes + QR Code), **Reproduzir** (ao vivo) e **Encerramento**, ajuste o tempo por foto, ative/pause as **Mídias exclusivas do telão** e defina o intervalo `N` (padrão **10** mídias normais entre cada inserção exclusiva em tela cheia).
4. Se a rede cair temporariamente, o telão continua exibindo itens autorizados em cache e reconecta automaticamente ao voltar.

## 7. Contingência, Backup e Rollback na VPS
- **Diagnóstico rápido**: aba **WhatsApp e Filas** mostra o status da Evolution Go (`Conectado`), o tamanho das **8 filas** (normalmente `0`), jobs com falha (`0`), limpeza física pendente (`Exclusão em andamento`, se houver) e logs de auditoria com latências. Na arquitetura (`12` containers), `worker-realtime` (`realtime,publish,reconcile`, sem acesso externo) fica isolado de `worker-whatsapp` (`reaction,inbound`, com egress Evolution Go).
- **Backup pré-evento**: antes de abrir a festa, garanta um backup datado em `/srv/backups/aniver-prod/` com `pg_dump -Fc` e `SHA256SUMS`.
- **Rollback / Forward-Fix de release (somente ANIVER)**:
  - **Ajustes exclusivos de frontend/gateway (como `V19.1`)**: rollback instantâneo (`< 30 s`, zero migration) restaurando apenas `ANIVER_GATEWAY_IMAGE` e `cpus` de `/srv/backups/aniver-prod/pre-v19.1-*` e executando `docker compose up -d --no-build --no-deps gateway`.
  - **Antes de ocorrer qualquer exclusão permanente em V18+**: rollback direto para digests anteriores compatíveis é seguro (migrations `000009`–`000011` são aditivas).
  - **Após ocorrer qualquer exclusão permanente em V18+**: prefira sempre **forward-fix** sobre o backend atual (os tombstones marcam `deleted_at`, `purged_at`, `safety_status='rejected'`, `hidden=true` e removem os arquivos físicos do disco). Caso um retorno emergencial a binários V17 seja inevitável, os tombstones já impedem exibição pública — **não** execute `Aprovar`/`Restaurar` sobre itens excluídos até aplicar a correção forward.
  - Nunca executar `docker compose down -v`, `docker system prune`, `scripts/e2e-backup-restore.sh` ou reiniciar serviços vizinhos da VPS.
