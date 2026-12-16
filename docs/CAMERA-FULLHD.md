# Perfil profissional Full HD — P0
Evidência 2026-12-16: teste offline de 20 JPEG reais autorizados, Canon EOS R6 Mark II, 6000×4000 (24 MP), 17 horizontais e 3 orientação EXIF 8. 145803084 bytes, média 7290154, faixa 6262474–8672845. Todos EXIF ColorSpace=1 (sRGB), sem ICC embutido, JPEG 4:2:2. Nenhum arquivo, nome de cliente, EXIF privado ou fotografia incluído no Git.
Pillow 12.3.0, Lanczos, orientação aplicada uma vez, sRGB ICC gerado, JPEG optimize, subsampling 0 (4:4:4). Comparação PSNR contra a imagem redimensionada antes da compressão:
| Q | bytes total | média bytes | PSNR médio dB |
|---|---:|---:|---:|
|85|6227958|311398|40.32|
|90|7869679|393484|41.84|
|92|8762654|438133|42.63|
|95|11666182|583309|44.38|
20 imagens, quatro encodes e métricas em ~15.3 s local, pico RSS ~472 MiB do benchmark Python/NumPy (não é benchmark de libvips, worker ou VPS). Q92 reduz 94.0% dos bytes. Validar visualmente no telão real; Q e PSNR entre encoders não são equivalentes.
## Contrato de geometria
Full HD é caixa 1920×1080, não lado longo 1920. contain preserva imagem inteira: 3:2 horizontal 1620×1080; vertical 720×1080; 16:9 1920×1080. cover horizontal recorta 15.625% da altura; vertical corta 62.5%. Nunca crop automático como padrão, nem esticar. Não upscale. Fundo Royal Duo no CSS, não incorporar barras na variante. Em fullscreen, usar área 100% do canvas e esconder rodapé de marca sobre fotos; idle e modo emoldurado preservam tema. Validar que destaque e controles não ocultam rostos.
## Variantes iniciais
thumb 320/640 lado longo (Q80–85), gallery até 1600 lado longo (Q90), wall caixa 1920×1080 (Q92 4:4:4), preservar original privado byte a byte; poster vídeo. Comparar Q90/92/95 e libvips contra referência; não prometer bytes fixos. EXIF auto-orient, ICC -> sRGB; se sem ICC e EXIF sRGB, atribuir sRGB. Perfil desconhecido/AdobeRGB sem ICC: política explícita ou quarentena, não assumir fidelidade. Strip EXIF/IPTC/XMP/GPS, conservar somente ICC sRGB público. JPEG 8-bit RGB. Limitar pixels e bytes antes de decode, processar um arquivo por worker, sem upscale, memória/tempo limitados. Publicar variante somente depois de validação, hash e rename/commit. CLI local de referência scripts/camera-profile.py não é worker de produção. Libvips permanece candidato de produção (thumbnail com shrink-on-load e autorotate); pin versão, medir RSS e comparar resultado.
## UX/integração
Uppy headless React + Tus, carregado apenas no admin; não usar compressor/thumbnail-generator no lote, não gerar Object URLs para todos os originais em produção. Mostrar nome/tamanho/estado, thumbnail gerada pelo servidor após processamento. Seleção -> envio automático apenas em modo operador autenticado com política confirmada e quota; ação de cancelar disponível. Ver UPPY-UPLOAD.md.

## Descoberta MPF e teste de referência
Os 20 arquivos .JPG são identificados pelo Pillow como MPO (JPEG com MPF): frame primário 6000×4000 e auxiliar 1620×1080. O encoder inicial rejeitava MPO; corrigido para aceitar JPEG/MPO e decodificar somente frame 0, não publicar auxiliar como outra foto. Preservar original completo; não reutilizar auxiliar sem comprovar cor, orientação e fidelidade. Libvips deve ser homologado com este caso real; gerar fixture sintética MPF sem cliente. CLI corrigido, blob b0235f96dc28a7975040eeba485dc7991ecae24f em cópia local: 20/20 outputs, 8760775 bytes, ~11.58 s incluindo I/O e verificação; dimensões corretas, ICC sRGB presente, EXIF ausente, originais idênticos. Diferença pequena de bytes do benchmark anterior (thumbnail vs contain). Não é teste da VPS.

## Mobile: benchmark de 16/12 (mesmos 20 JPEG autorizados)
Pillow, primary MPF, EXIF transpose, Lanczos, JPEG 4:4:4 sRGB, optimize. Lado longo/Q/total/média: 320/82/478972/23949 bytes; 640/84/1511612/75581; 960/88/3313653/165683; 1600/90/8202609/410130. 20/20 em cada tamanho, 20.22s quatro encodes incluindo leitura/decodificação em memória (não benchmark VPS/libvips). Variante feed960 reduz 97.7% do original médio. srcset usa largura REAL após orientação, não lado longo nominal. Sem dados privados no Git. Perfil camera-profile.py adiciona feed960. Validar libvips, DPR e fidelidade visual; não assumir peso fixo.
