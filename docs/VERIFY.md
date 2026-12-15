# Evidências de verificação

Fundação: revisar caminhos, frontmatter e links internos; estado inicial sem runtime. Não declarar testes aprovados quando não executados.

Para cada ticket: data, commit, ambiente sintético/real autorizado, comandos, exit codes, resultado observado, artefatos sanitizados, riscos e próximos passos. Testes críticos: duplicate webhook 20x; concorrência 2 workers; crash entre DB/dispatch; rollback de sequência; reentrega fora de ordem; 100 fotos/20 vídeos; viewer fixo por ID; 3.000 itens; 300 clientes; 8h wall; grupo incorreto; remoção/tombstone; reação falha sem afetar publicação. Metas de latência e capacidade são propostas, medir p50/p95/p99 com workload e host registrados.
