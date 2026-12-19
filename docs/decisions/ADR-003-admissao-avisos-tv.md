# ADR-003 — Admissão de avisos antes da exibição

O `abd6014` da PR #8 aplicava Web Locks depois de promover o slide. A operação impedia a maioria das disputas entre abas do mesmo navegador, mas a decisão do PostgreSQL ainda podia chegar depois da pintura. O snapshot público também carregava a fila de avisos para navegadores que só reproduzem mídia.

O pareamento existente do painel identifica a TV oficial por `wall_id=main` e `player_id=tv-main`. O backend limita a essa sessão a leitura da fila e os eventos de reprodução. O snapshot público entrega mídias e configurações, e o endpoint existente da fila responde com itens somente para a TV oficial. A fila autenticada mantém ETag e controle de cache privado.

O motor prepara o aviso e consulta `POST /started` antes de promover o slide. A TV inicia o relógio monotônico na promoção após receber `accepted: true` e `state: displaying`. Cada retentativa da mesma requisição usa o mesmo `playback_id`. Uma conclusão exige a mesma sessão e o mesmo playback admitidos no PostgreSQL. A perda de energia ou da confirmação deixa a reconciliação encerrar a tentativa como `interrupted`. Um aviso admitido que perde a vaga também termina como interrompido, com zero milissegundos se o slide ainda não entrou em tela. O operador pode usar **Reexibir** para uma nova tentativa com outro ID de aviso.

Homologar API e gateway juntos. Uma versão antiga do gateway consulta a fila sem a credencial da TV. O rollback precisa considerar o par de imagens e a presença de linhas `interrupted` antes de decidir sobre migrações.
