# AdMute para Paramount+

Extensão Chrome Manifest V3 que observa indicadores de anúncios, silencia o vídeo e cobre o anúncio com uma imagem. Inclui pausa protegida para transmissões ao vivo. O anúncio continua sendo baixado e reproduzido. Sem bloqueio de rede, aceleração, SDKs externos ou servidores. A posição da mídia só é alterada pelo controle de retomada, fora dos anúncios.

## Instalação — sem loja e sem compilação

1. Abra `chrome://extensions` no Chrome para computador.
2. Ative **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação**.
4. Selecione esta pasta, **AdMute**, onde está o `manifest.json` (não selecione `src` ou `popup`).
5. Fixe a extensão pelo ícone de quebra-cabeça e **atualize a página do Paramount+**.

Se usar o pacote em `release`, extraia o ZIP e selecione a pasta extraída que contém o manifesto. Não mova a pasta depois da instalação. Node.js e npm são necessários apenas para desenvolvimento/testes; não para usar a extensão.

## Atualizar para 1.1.0

Se a extensão foi carregada desta pasta `AdMute`, os arquivos já estarão atualizados ao aplicar esta versão. Abra `chrome://extensions`, clique em **Recarregar** no cartão do AdMute e **atualize também a página do Paramount+**. Confira a versão **1.1.0** no cartão da extensão. Suas configurações são mantidas e a proteção de pausa da live vem ativada.

Se instalou a partir de um ZIP, extraia o pacote 1.1.0 e substitua os arquivos **na mesma pasta que o Chrome já usa** antes de recarregar. A detecção do indicador descrito abaixo funciona com o campo **Indicador personalizado** vazio e **Somente observar** desligado.

## Pausa da live — UFC

Abra **Pausa da live · UFC** no popup. **Retomar do ponto pausado** habilita a proteção exclusivamente em transmissões identificadas como ao vivo: duração indefinida ou rótulo visível `AO VIVO`/`LIVE` na área do player. Filmes e séries sem esses sinais não recebem esse controle. A detecção indica uma live, não identifica a modalidade esportiva: o recurso também pode funcionar em outras transmissões ao vivo.

Use **Pausar e salvar** ou a pausa normal do player; o AdMute registra a posição da mídia. **Continuar do ponto** e o play nativo tentam retomar desse instante. O popup mostra o ponto salvo, a posição atual e os intervalos que o próprio player permite acessar. Esses números são posições da mídia, não o cronômetro do round do UFC; não são necessariamente iguais entre sessões diferentes.

A proteção acompanha os primeiros 3 segundos da retomada e corrige até 3 saltos inesperados para o início ou o momento atual, somente dentro dos trechos disponíveis em `video.seekable`. Se o player continua recusando, a reprodução é pausada e o motivo aparece no popup. **Liberar ponto salvo** descarta o marcador sem iniciar a reprodução; depois use play para continuar de onde o site permitir. Um marcador é perdido ao recarregar, trocar a fonte ou o vídeo, navegar para outro conteúdo, desligar o recurso ou entrar em um anúncio. Não há armazenamento permanente nem busca através de anúncios.

**Limite do ao vivo:** esta versão não cria DVR, não grava o stream e não amplia o histórico oferecido pelo Paramount+. Se o trecho pausado expirar ou o player não disponibilizar retorno, não há como prometer retomada exata. Os testes cobrem uma mídia com busca real e uma interface simulada de live; a transmissão autenticada do UFC precisa de validação.

Para assistir com amigos, combinem manualmente um momento visual da transmissão e a hora de dar play. Não há sala, servidor, convite nem sincronização automática entre computadores nesta versão. Use as mesmas contas/assinaturas autorizadas para cada participante. Buscas manuais na linha do tempo ou teclas de avanço/retrocesso liberam o marcador; cliques no player durante a janela de retomada também cedem o controle ao usuário.

Referências consultadas: [Teleparty — suporte e reprodução sincronizada](https://ww1.teleparty.com/support), [MDN — intervalos disponíveis para busca](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/seekable).

## Imagem durante os anúncios

A versão 1.0.2 mostra a imagem do gato em `ad-break.png` sobre a área do vídeo durante os intervalos detectados, inclusive quando o vídeo já estava mudo. A imagem mantém sua proporção, com fundo preto nas laterais quando necessário, acompanha rolagem e tela cheia e desaparece ao encerrar o intervalo. O anúncio continua reproduzindo por baixo.

O volume e o estado de mute são preservados: se o vídeo estava com som, o som volta; se já estava mudo, permanece mudo. Mudanças manuais durante o intervalo continuam sendo respeitadas. **Somente observar** não exibe a imagem; **Ouvir este intervalo** libera o áudio e também remove a cobertura. Desligar o AdMute ou sair da página limpa a imagem e restaura o mute aplicado pela extensão. A saída usa a mesma tolerância de 1,2 s da detecção.

Para trocar a imagem, substitua `ad-break.png` por outro PNG e recarregue a extensão e a página. Se o arquivo estiver ausente ou inválido, a imagem não cobre a tela e o mute continua funcionando; o diagnóstico informa a falha. Em Picture-in-Picture e transmissão para TV a cobertura não acompanha o vídeo.

## Controles

- **AdMute ativado:** liga/desliga a automação. Ao desligar, libera o mute aplicado pela extensão.
- **Somente observar:** detecta os intervalos sem modificar o áudio.
- **Ouvir este intervalo:** libera o áudio e suspende o mute até o próximo intervalo.
- **Diagnóstico e ajustes:** mostra o sinal identificado e copia um JSON local com estados, pequenos textos de indicadores e eventos recentes. Não inclui cookies, credenciais, histórico ou URLs de mídia. Revise os textos antes de compartilhar.
- **Indicador personalizado:** seletor CSS opcional de um indicador que fica visível somente nos anúncios, dentro do contêiner do player. Campo vazio mantém a detecção padrão. Não use um contêiner que fica visível durante o conteúdo.

## Detecção e áudio

A versão 1.0.1 reconhece o componente `.ad-info-manager` a partir do HTML e dos diagnósticos fornecidos pelo usuário. Exige o estado externo `show`, ausência de `remove` e o rótulo de anúncio renderizado. Lê `.ad-info-manager-copy` e `.ad-info-manager-circular-loader-copy` separadamente, reconhecendo contadores inteiros como `164`, `53` e `20` apenas dentro desse componente. O contador não é obrigatório para um rótulo válido e não controla o término do intervalo; o estado do componente controla a detecção.

`aria-hidden` indica exposição a tecnologias assistivas e não é tratado como invisibilidade visual. O detector verifica `hidden`, estilos e dimensões renderizadas, incluindo ancestrais. Indicadores internos que conservam `show` após o componente externo ficar inativo não acionam o mute. O diagnóstico conserva `visible` para visibilidade visual e acrescenta `ariaHidden` (valor do atributo no próprio elemento, ou `null`) e `hiddenReason` (motivo visual de ocultação, inclusive por um ancestral, ou `null`).

A associação ao vídeo é feita na área do player. Quando o componente específico do Paramount+ fica fora do contêiner interno, o detector só usa a alternativa global se houver **um único vídeo elegível no mesmo documento**. Não associa um indicador a um vídeo de outro frame nem escolhe entre vários vídeos ambíguos.

Os demais padrões combinam estados explícitos de players, indicadores semânticos e rótulos curtos em português/inglês acompanhados de contador. Legendas, elementos realmente ocultos, texto publicitário solto fora do player e duração do vídeo não devem acionar o mute. Números isolados fora do componente específico continuam sem ser evidência de anúncio.

O script observa alterações no DOM e também reavalia a cada 750 ms como recuperação. Quando o indicador some, tolera 1,2 s antes de encerrar o intervalo, para evitar oscilações entre anúncios. Isso pode silenciar brevemente o começo do conteúdo e não garante eliminar o primeiro instante de áudio do anúncio. Abas em segundo plano podem sofrer limitação de temporizadores pelo navegador.

O controlador guarda o estado `muted` de cada vídeo e não modifica `volume`. Ao terminar, restaura somente o mute que aplicou. Se o usuário ou o próprio player desmutar durante um anúncio, a extensão respeita a mudança e cede até o próximo intervalo. Não é possível distinguir com segurança essas duas origens pelo evento de áudio. Vídeos substituídos e alterações de página são reavaliados. As contagens exibidas são locais à página e reiniciam ao recarregar.

## Validação no Paramount+

**O mute da versão 1.0.1 foi confirmado pelo usuário no Paramount+. A cobertura da versão 1.0.2 é testada em Chromium com a imagem fornecida e o HTML real do indicador, e ainda precisa de confirmação na sessão autenticada.** A marcação pode mudar por região, idioma, título e atualização do serviço. Não há acesso à sua sessão de streaming durante os testes automatizados.

1. Desative outros bloqueadores nesse site e confirme que a reprodução funciona normalmente sem o AdMute.
2. Use **Somente observar** durante anúncios antes e no meio de um episódio; confira o estado e o sinal no popup.
3. Desative esse modo e verifique a imagem, mute, anúncios consecutivos, tela cheia, retirada da imagem e restauração do áudio.
4. Teste com o vídeo previamente mudo e com mudanças manuais de volume/mute.
5. Se não detectar, copie o diagnóstico **enquanto o anúncio estiver na tela**. Use o indicador personalizado apenas se conhecer o elemento correto.

O site pode observar `video.muted` e o evento `volumechange`. Não há garantia de que a plataforma nunca apresentará um erro ou reagirá ao mute. O AdMute não corrige erros provocados por outros bloqueadores.

## Limites

- Chrome 120+ para computador, no domínio HTTPS `paramountplus.com` e seus subdomínios.
- Frames compatíveis e shadow DOM **aberto** são examinados. Frames de outro domínio, shadow DOM fechado e indicadores embutidos na imagem do vídeo não são suportados.
- Sem integração com Prime Video, aplicativo nativo, transmissão para TV ou reconhecimento visual/IA.
- Na dúvida, a extensão deixa o áudio livre. Não usa duração, volume, URL de mídia ou conteúdo da rede para adivinhar anúncios.
- Ao atualizar/recarregar/remover a extensão, atualize a página do Paramount+ se houver qualquer estado residual do player.

## Desenvolvimento

JavaScript, HTML e CSS nativos. Nenhuma dependência de produção e nenhuma etapa de build. A única permissão de API é `storage`; o manifesto restringe os content scripts ao Paramount+. O service worker mantém o badge e consulta os frames, enquanto a detecção e o controle de áudio ficam no content script isolado.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run check
npx.cmd playwright install chromium --no-shell
npm.cmd run test:browser
npm.cmd run package
```

Os testes de navegador usam um perfil temporário independente e páginas simuladas. Não abrem sua conta, não acessam seu perfil do Chrome e não precisam de assinatura. O pacote de distribuição inclui somente os arquivos da extensão e a documentação, sem `node_modules`, testes ou artefatos.

Arquivos principais: `src/detector.js` identifica sinais; `src/core.js` controla o estado de áudio; `src/content.js` acompanha o player; `background.js` conecta os frames ao popup. Os ícones podem ser regenerados com `node scripts/icons.mjs`.

Projeto independente, sem vínculo com o Paramount+.
