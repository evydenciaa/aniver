# ANIVER — contrato permanente AI-first
Evento único: fotos/vídeos de um grupo WhatsApp autorizado ou upload manual autenticado → galeria mobile e telão. Preserve Royal Duo e engines existentes. Sem SaaS, pagamentos, reconhecimento facial ou chatbot.
## Execução
1. Abra a raiz; leia docs/START.md e STATUS.md, confira git status/HEAD. Siga docs/NEXT.md (ordem P0); PLAN.md contém gates; CODE-MAP.md localiza código e contratos. Leia somente skills pertinentes.
2. Separe código existente, proposta, evidência histórica e runtime verificado. Inspecione fonte antes de mudar contrato; ADR para decisão arquitetural. Não invente endpoints, versões ou resultados.
3. Fatia pequena, aceite e testes. Preserve interfaces, commits alheios e licenças; não duplique libs/skills. Sem force push.
4. Rode python3 scripts/verify-foundation.py (Windows py -3) e testes relevantes. Registre evidência/bloqueio em VERIFY, atualize STATUS/PLAN; gate só com prova. Commit não é deploy. Use scripts/verify-release.py --mode production antes de solicitar homologação; ausência de E2E real bloqueia.
## Invariantes
- Grupo/instância allowlisted no backend, fail closed. Texto privado ao operador, não mídia; ignore reações, próprias, outros grupos e efêmeras. Reação única pós-publicação; resposta citada manual autorizada; sem texto automático.
- ACK após persistência durável. Dedupe no banco, locks/CAS, outbox, idempotência; sem I/O externo sob lock. Filas foto/vídeo isoladas, backpressure e retries limitados. Originais privados, publicar somente mídia válida.
- Feed recente por sequência imutável e deltas/versionamento; exclusiva do telão (flag featured legada) fora da galeria e do loop normal, 1 slot em tela cheia a cada N normais (10 inicial), rodízio pseudoaleatório justo. Hide ambos destinos e interrompe reprodução conectada; preserve original exceto exclusão explícita com confirmação admin, revogação e purge idempotente. Viewer por ID, scroll estável; preload, cache autorizado e watchdog. Não interromper vídeo por chegada.
- / galeria, /admin autenticado, /tela público somente leitura após política aprovada. Auth/RBAC/CSRF; preview não é produção. Sem dados sintéticos/controles demo em produção.
- VPS compartilhada: Caddy/edge existentes, ANIVER isolado, DB/Redis próprios, limites CPU/RAM/FFmpeg. Preserve Evolution Go, VoIP, Meta, SMS, Telegram e webhooks. SSH read-only primeiro; deploy, alteração webhook, pairing e envio real exigem autorização operacional e gates. Sem restart vizinhos, substituição Caddyfile ou remoção volumes.
- Repo público: sem credenciais, IP privado, JID, dados privados, payloads, logs, tokens ou URLs assinadas; config local ignorada. Não imprimir env/inspect bruto nem desativar verificação TLS/SSH. Consentimento, retenção e acesso explícitos; revogação offline tem limites.
## Contexto
STATUS = estado; PLAN = gates; VERIFY = provas; CODE-MAP = localização. Skills em .agents/skills; regras Antigravity em .agents/rules. Codex lê os mesmos contratos via skills. Não incluir documentos inteiros no contexto permanente.
Stack candidata Laravel/PG/Redis/Horizon/Reverb, React/Vite e FFmpeg; confirmar F01/F02. Caddy TLS, gateway interno a validar. Backend integrado pendente.

