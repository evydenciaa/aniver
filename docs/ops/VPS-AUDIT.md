# Auditoria VPS V9 — procedimento operacional
Fonte estática autorizada: SmartDialer revisão aa3e7c07f0b4521fdb1ed29eee15250bf0d86260, scripts/stackctl, scripts/audit_vps_runtime.sh, stacks/caddy, evolution-go e manifestos SmartDialer/SMS/Telegram. Auditoria capacidade de agosto é histórica. Sem SSH nesta conversa.
| Achado | Tratamento |
| --- | --- |
| stackctl capacity imprime specs fixas | Medir host atual free/nproc/df/PSI/stats |
| deploy tenta pull/build e tolera falha de backup | Build fora da VPS, digest fixo, backup restaurável obrigatório |
| rollback genérico reinicia imagem atual | Pin digest anterior e manifest; reversão só ANIVER |
| backup genérico pg_dumpall não cobre necessariamente mídia/spool/Redis | Backup próprio + checksum + restore isolado |
| Caddyfile bind-mounted | Confirmar inode/config carregada, validate completo e reload gracioso |
| audit_vps_runtime.sh grava no checkout /srv/platform/docs e chama sudo | Não executar cegamente; coletor V9 stdout sem sudo |
| edge compartilhada | Só gateway na edge, rede dados exclusiva, egress controlado |
## F01-VPS
1. SSH autorizado e fingerprint verificada; não desabilitar StrictHostKeyChecking. Execute bash deploy/vps/preflight-readonly.sh; --docker só com permissão existente. Salve saída privada em .agents/local/ ignorado. UNKNOWN não é healthy.
2. Inventarie stackctl instalado, versões/digests, Compose projects, redes, mounts, aliases, limites e saúde com campos filtrados; sem env/inspect bruto. Identifique Caddy, Evolution, Asterisk nativo, Meta, SMS, Telegram, cloudflared e outros. Confirme DNS A/AAAA/CAA, TLS, config ativa e conflitos. Sem mudar firewall/SSH.
3. Baseline em janela representativa (>=3 amostras com uso normal VoIP): CPU, RAM disponível/swap/PSI, disco/inodes, I/O, latência e health vizinhos. Sem stress/campanhas em produção. Medir margem; 2 GiB/1,5 vCPU são proposta, não capacidade confirmada. Definir limites de abort com baseline, espaço spool/variantes/backup. Se insuficiente, reduzir carga ou separar host.
4. Validar Evolution instalada, grupo permitido e coexistência webhook, sem sobrescrever. Preencher evidence.example.md em pasta ignorada. Gate bloqueado se dados críticos UNKNOWN.
## F10 release
Registro: SHA, digest por imagem, manifest redigido/hash, migration, backup/checksum/restore, baseline e responsável. Build fora VPS; compose config --quiet; lock exclusivo ANIVER e coordenação Caddy. Autorização operacional explícita antes de escrita. Gateway healthy interno, backup Caddy, diff apenas bloco novo, validate completo e reload gracioso. HTTPS sem -k; health vizinhos antes/depois; canário autorizado. Regressão: suspender intake/outbound ANIVER, retornar digest/release e bloco ANIVER, preservar volumes/fila; nunca down -v/prune/restart geral. Restore DB só plano/consentimento (não apagar dados novos). Registrar prova sanitizada.
