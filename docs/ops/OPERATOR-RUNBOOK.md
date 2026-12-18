# Manual do Operador — ANIVER (Dia do Evento)

Guia prático e direto para operar a galeria mobile (`/`), o painel administrativo (`/admin`) e o telão Full HD (`/tela`) com segurança. Nenhum segredo ou dado pessoal fica neste arquivo.

## 1. Acesso e Segurança (`/admin`)
- Acesse `/admin` sempre via HTTPS e entre com sua credencial de `admin` ou `operator`.
- Antes do início do evento, **altere a senha inicial** do administrador na VPS e encerre sessões de dispositivos que não ficarão em uso.
- O painel é 100% autenticado: nunca compartilhe sua sessão ou cookies em dispositivos públicos (a TV oficial deve usar apenas `/tela`, nunca `/admin`).

## 2. Upload Profissional da Câmera (Canon / Cartão SD)
1. Na aba **Moderação e Upload**, arraste as fotos JPEG ou vídeos MP4/MOV diretamente para a barra **Enviar fotos ou vídeos** (até **500 arquivos por lote**).
2. A publicação é **100% automática**: cada foto aparece no celular dos convidados e no telão assim que termina seu processamento individual (não espera o lote inteiro acabar).
3. Se a internet oscilar, o upload retomável (Tus) continua de onde parou automaticamente; arquivos com erro individual podem ser reenviados sem perder o restante do lote.
4. Lotes concluídos sem falhas (`>= 5` arquivos) compactam automaticamente, ou podem ser recolhidos/limpos pelos botões **Compactar** e **Limpar lote**.
5. Fotos de convidados no WhatsApp passam por um worker isolado (`worker-photo-whatsapp`), portanto subir centenas de fotos da câmera não atrasa o WhatsApp.

## 3. Moderação Rápida em 1 Clique
Na grade de miniaturas em **Moderação e Upload**:
- **Olho (`Ocultar` / `Restaurar`)**: oculta imediatamente a mídia da galeria mobile e do telão sem abrir modal; o aviso no topo oferece **Desfazer** por 6 segundos. Restaurar recoloca a mídia mantendo o mesmo ID.
- **Estrela (`Destacar`)**: destaca a mídia na barra **Momentos especiais** do celular e ativa o visual **★ Momento especial** (coroa superior e moldura dourada) no telão.
- **Exibir agora (`Tv` / Telão)**: envia comando imediato (`show_now`) para mostrar uma mídia publicada no telão oficial na hora (rejeita automaticamente mídias ocultas ou não publicadas).
- **Ampliar (`Maximize`)**: abre detalhes completos (papel e nome do remetente/operador, contexto de grupo, arquivo original, horários de captura/envio/recebimento/publicação em Brasília e versão confirmada `✓ vN`) e opção de reprocessamento.
- **Seleção em lote (`Selecionar`)**: botão opcional no topo da grade para selecionar várias mídias (até 50) e aplicar **Ocultar**, **Restaurar**, **Destacar** ou **Remover destaque** em uma operação auditada.
- **WhatsApp (`Mensagem`)**: permite reagir com emojis ou enviar resposta citada diretamente para a mensagem original no grupo autorizado.
- Cada card mostra o selo de versão confirmada pelo servidor (`✓ vN`) após cada ação editorial e identifica claramente `Participante`, `Conta própria` ou `Operador`.
- Use os filtros de estado, origem (`WhatsApp` / `Upload`), tipo (`Fotos` / `Vídeos`) e a busca por remetente/arquivo para localizar rapidamente qualquer registro.

## 4. Identidade da Festa (Galeria e Telão)
- Na aba **WhatsApp e Filas**, seção **Identidade da Festa** (exclusiva para perfil `admin`), é possível ajustar nomes, idades, data/horário, frases e marcar/desmarcar:
  - Exibir data, horário ou nome do local na galeria e no telão.
  - Exibir/ocultar o **QR Code SVG offline** na tela de boas-vindas/encerramento do telão.
- O endereço físico nunca é exposto nas APIs públicas.

## 5. Operação do Telão Full HD (`/tela`)
1. Abra `/tela` no navegador da TV/notebook conectado ao telão e ative tela cheia (`F11` ou clique no botão discreto no canto inferior direito).
2. Para controle remoto completo, pareie a TV oficial pela aba **Telão** no `/admin` (acompanhe o heartbeat de saúde da TV ao vivo).
3. Na aba **Telão** do `/admin`, alterne entre **Boas-vindas** (nomes + QR Code), **Ao vivo** (reprodução contínua) e **Encerramento**, ajuste o tempo por foto, pause/continue ou avance o slide atual.
4. Se a rede cair temporariamente, o telão continua exibindo itens autorizados em cache e reconecta automaticamente ao voltar.

## 6. Contingência, Backup e Rollback na VPS
- **Diagnóstico rápido**: aba **WhatsApp e Filas** mostra o status da Evolution Go (`Conectado`), o tamanho das **8 filas** (normalmente `0`), jobs com falha (`0`) e logs de auditoria com latências. Na arquitetura V17 (`12` containers), `worker-realtime` (`realtime,publish,reconcile`, sem acesso externo) fica isolado de `worker-whatsapp` (`reaction,inbound`, com egress Evolution Go).
- **Backup pré-evento**: antes de abrir a festa, garanta um backup datado em `/srv/backups/aniver-prod/` com `pg_dump -Fc` e `SHA256SUMS`.
- **Rollback de release (somente ANIVER)**: restaurar `prod.env` e `compose.prod.yaml` do último diretório `/srv/backups/aniver-prod/pre-*` (ex.: `pre-v16-20261217-223850` ou `pre-v17-*`) e executar `ANIVER_ENV_FILE=/srv/secrets/aniver/prod.env docker compose -p aniver-prod --env-file /srv/secrets/aniver/prod.env -f /srv/apps/aniver/prod/compose.prod.yaml up -d --no-build --remove-orphans` (recriando automaticamente `worker-core` em caso de volta para V16). Nunca executar `docker compose down -v`, `docker system prune`, `scripts/e2e-backup-restore.sh` ou reiniciar serviços vizinhos da VPS.
