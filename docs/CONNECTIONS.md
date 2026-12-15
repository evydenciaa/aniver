# Conexões e ambiente

O arquivo .env.example documenta nomes, não credenciais. Copiar para .env.local ou .env conforme runtime escolhido; ambos ignorados. Injetar segredo por ambiente/cofre. Nada sensível no cliente VITE_*, em fixtures ou MCP versionado.

Evolution Go: URL base, credencial de instância, ID de instância, JID exato do grupo, auth webhook; validar formato na F01. Conexão real desligada até gate. DB PostgreSQL, Redis para filas, Reverb para live, storage privado/variants, FFmpeg/FFprobe. Propor compose local isolado na F02, portas e volumes locais; não utilizar DB/Redis existentes do serviço WhatsApp. Caddy existente termina TLS; gateway interno e autorização de mídia a homologar. Health /api/health/live e /api/health/ready; readiness verifica dependências sem enviar WhatsApp.

MCP GitHub pode ler fontes autorizadas; não gravar credenciais em .mcp.json. Codex/Antigravity usam configuração pessoal para conectores; sem MCP de runtime necessário. Evitar duplicar API oficial ou conectar segundo WhatsApp. Produção só com aprovação e backup.
