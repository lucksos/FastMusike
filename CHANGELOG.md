# FastMusike — histórico de mudanças

O FastMusike é um fork do [Musike](https://github.com/Ernani1234/musike) (MIT) focado no **Android em aparelhos
fracos**. O ponto de partida foi um Realme C21 (Helio G35, 4 GB de RAM), em que o Musike 1.5.1 ficava lento e picotava.
Depois vieram as versões para Windows (fast.18) e iPhone (fast.28), publicadas juntas em cada release.

Cada push na `main` gera um APK assinado em [Releases](https://github.com/lucksos/FastMusike/releases) com a versão
`1.5.1-fast.N`. O próprio app avisa e instala as atualizações (Ajustes › Atualizações).

Resumo por tema, depois o detalhe versão por versão:

| Tema | Onde está |
|---|---|
| Desempenho em aparelhos fracos | fast.2, fast.5, fast.9 |
| Picotes e paradas na reprodução | fast.4, fast.6, fast.13 |
| App separado com atualização automática | fast.2 |
| Músicas offline, backup no Google Drive, "Salvar como" | fast.3, fast.8 |
| "Salvar em" várias playlists, busca dentro da playlist | fast.7, fast.8 |
| Identificar música (Shazam) com bloco nos Ajustes rápidos | fast.10 |
| Importar playlists (YouTube, Spotify, Google Takeout, CSV/M3U/TXT) | fast.11, fast.12 |
| Sincronização entre aparelhos (Firebase, entrada por código) | fast.17, fast.30 |
| Atualizações rápidas sem APK novo (Android) | fast.39 |
| "Tocando de": de qual playlist a música vem | fast.54 |
| Controle remoto entre os aparelhos | fast.55 |
| Rádio automático com a tela apagada | fast.56 |
| Modo festa: amigos põem músicas por QR Code | fast.57 |

---

## fast.57 — Modo festa: amigos põem músicas por QR Code

**Novidades**
- **Modo festa** (no topo da fila e em Ajustes): mostra um QR Code. Quem lê, no Android ou no iPhone, abre uma página
  no navegador, põe o nome e já busca e adiciona músicas. Sem instalar nada, sem conta e em qualquer rede.
- **O que os convidados podem fazer**: "Só adicionar" (de fábrica) ou "Controle total" (também tocar, pausar, pular,
  escolher e remover da fila). Dá para trocar no meio da festa.
- **Os pedidos tocam logo depois da música atual**, na ordem em que chegam, antes do resto da fila, e mostram quem
  pediu. Dois convidados pulando a mesma música pulam uma vez só.
- **Encerrar a festa** faz o QR Code parar de valer. Sem isso, ele vale por 12 horas. Fechar e abrir o app no meio
  continua a mesma festa.
- **Tela apagada (Android)**: durante a festa o app inteiro fica acordado, não só a música, mesmo pausada. O app pede
  para sair da economia de bateria e mostra onde fica a chave de alguns fabricantes. Gasta mais bateria.

**Para saber**
- As buscas dos convidados são feitas pelo app de quem dá a festa: ele precisa estar aberto. No iPhone, na tela.
- Os convidados não veem nem mudam a biblioteca: só a festa (a música atual e as 30 próximas).
- Controlando outro aparelho, os pedidos vão para o fim da fila dele.

Esta versão precisa do APK novo no Android: a atualização rápida não basta.

---

## fast.56 — Rádio automático com a tela apagada

**Correções**
- **A rádio não começava quando a playlist acabava com a tela apagada.** O app só buscava a rádio depois da última
  música, e nessa hora o Android já o tinha adormecido: a música parava até o app ser aberto. Agora ele busca a rádio
  antes, quando faltam menos de 10 músicas para o fim da fila, e deixa as músicas prontas no player nativo, que segue
  sozinho. Vale também para uma música avulsa.

**Para saber**
- As músicas da rádio só aparecem na fila quando ela chega nelas. O que você adicionar à fila antes disso toca primeiro.
- Uma música da rádio que o YouTube bloqueia é pulada.
- O player nativo recebe até 10 músicas por vez. Se o app ficar adormecido o tempo todo, a música ainda para depois
  delas; abrir o app completa a lista de novo.
- Com o Rádio automático desligado (na fila) ou com repetir ligado, nada muda.

Chega como atualização rápida para quem tem a fast.39 ou mais nova.

---

## fast.55 — Controle remoto entre os aparelhos

**Novidades**
- **Controlar outro aparelho**: qualquer aparelho da biblioteca (Android, iPhone, Windows) comanda a música de qualquer
  outro. O botão com dois aparelhos fica na barra do player, na tela cheia da música e em Ajustes › Aparelhos e
  sincronização. Ele só aparece quando há mais de um aparelho na biblioteca.
- **Controlar**: o player deste app passa a mostrar e comandar o outro aparelho: tocar, pausar, trocar de música,
  posição, volume, aleatório, repetir e fila. Escolher uma playlist ou uma música aqui toca lá.
- **Passar a música para lá**: a música e a fila deste aparelho continuam no outro, do mesmo ponto.
- **Trazer a música para cá**: o caminho de volta.
- Uma faixa "Controlando: [aparelho]" fica no player o tempo todo. O X para de controlar: este app volta ao que tinha
  antes, e o outro aparelho segue tocando.
- **Deixar que outros aparelhos controlem este**: chave em Ajustes › Aparelhos e sincronização, ligada de fábrica.

**Para saber**
- O aparelho controlado precisa estar com o FastMusike aberto e nesta versão. No Android com a tela apagada, ele
  depende de o sistema manter o app acordado: o normal é atender enquanto toca. No iPhone, só com o app na tela.
- Sem resposta em 12 segundos, o app avisa e solta o controle. Um comando que chega com mais de 2 minutos de atraso é
  ignorado, para a música não começar do nada.
- Uma lista enviada ao outro aparelho leva até 1.000 músicas.
- O volume é o do FastMusike, não o do sistema.

Chega como atualização rápida para quem tem a fast.39 ou mais nova.

---

## fast.54 — "Tocando de": de qual playlist a música vem

**Novidades**
- **Linha "Tocando de: [playlist]"** acima da capa, na tela cheia da música e no painel lateral do Windows, e no topo
  da fila. Tocar nela abre a playlist.
- Também mostra quando a música vem das favoritas, tocadas recentemente, baixadas, de um álbum, artista, gênero ou
  busca ("Tocando de: busca por "mpb"").
- Quando a fila acaba e o rádio automático continua, muda para **"Rádio de [última música]"**. Voltando para uma
  música da playlist, volta o nome dela.
- Adicionar músicas de outro lugar à fila não muda o nome: a base ainda é a playlist. Se a origem não é conhecida (uma
  música solta, por exemplo), a linha não aparece.
- "Continuar de onde parou" leva a origem junto para o outro aparelho, quando os dois têm esta versão.
- Uma fila que já estava montada antes de atualizar fica sem a linha, até você tocar uma playlist de novo.

---

## fast.53 — Identidade que estraga no meio do uso

**Correções** (do registro de 28/12, 11:33–11:38: uma música levou 403 no player com o teste do link dizendo 200/200)
- **O teste do link agora inclui o pedido que o player faz** (o arquivo inteiro), além do começo e do trecho depois
  de 1 MB. Era esse pedido que o YouTube recusava sem os outros dois acusarem.
- **Quando o player leva 403 num link da página, a identidade é descartada** e a nova tentativa já sai com outra.
- **Uma música por vez.** O player pede as 10 próximas de uma vez; a página atendia todas juntas, numa rajada de
  pedidos (foi quando os testes voltaram sem resposta, "E/E"). Agora atende em fila: 10 músicas em uns 5 segundos.
- Um teste sem resposta é repetido uma vez, e só conta como recusa se nem o começo vier.
- O registro mostra o resultado de cada música pedida pela página (antes só mostrava quando mudava, e escondia por
  qual caminho um link tinha vindo). O registro guarda o dobro de linhas.
- Depois de aplicar, feche o app por completo uma vez.

---

## fast.52 — A causa de verdade do 403: a identidade de visitante sorteada

**Correções**
- Medido no PC em 28/12, com 24 identidades de visitante novas, na mesma rede e no mesmo minuto: o YouTube
  entregou só o primeiro megabyte de cada música a 7 delas e músicas inteiras às outras 17. Com ou sem token
  antirrobô, o resultado de cada identidade foi o mesmo. Ou seja: é um sorteio por identidade, não a rede, o
  aparelho ou o token.
- A página do YouTube agora testa cada link e, se o teste falhar, **descarta a identidade e pede outra** (até 4 por
  música). A identidade que funciona é reaproveitada por 1 hora. Testado no PC forçando uma identidade ruim: a
  música saiu com a "identidade nº 2".
- Retirado o modo TV_SIMPLY da fast.51: pedido direto, sem a biblioteca, o YouTube não entrega link utilizável.
- Depois de aplicar, feche o app por completo uma vez.

---

## fast.51 — Modo reserva de pedir a música (TV_SIMPLY)

**Novidades**
- A página do YouTube agora tem dois modos de pedir cada música: VISIONOS e, se ele não servir, TV_SIMPLY. Um modo
  só é usado se o link dele passar no teste (o começo e um trecho depois do primeiro megabyte respondem 200); um
  modo que o YouTube fechar é pulado sozinho. O registro do player diz qual modo serviu e por que o outro não.
- Depois de aplicar, feche o app por completo uma vez (o navegador invisível só pega o código novo assim).

---

## fast.50 — Música pedida pela página do próprio YouTube (Android)

**Correções**
- Com o token de verdade gerado (fast.49) o celular continuou levando 403, enquanto no PC, na mesma rede, o mesmo
  pedido feito por um navegador tocava. A diferença que sobra é quem faz o pedido: no celular era a parte nativa do
  app, com identidade de outro aparelho. Agora o pedido da música sai de dentro do navegador invisível aberto em
  youtube.com (mesma origem, mesma identidade, com os dois tokens), e o player baixa o áudio com essa identidade.
- O registro do player mostra o teste de cada link: o começo e um trecho depois do primeiro megabyte.
- Se a página recusar ou falhar, o app usa o pedido antigo. Precisa do APK da fast.49 ou mais novo; depois de
  aplicar esta atualização, feche o app por completo uma vez.

---

## fast.47 — Token antirrobô gerado na página do próprio YouTube (precisa do APK)

**Correções**
- O token reserva da fast.46 não liberou as músicas (403 continuou). A verificação do YouTube só dá o token de
  verdade quando roda numa página do próprio YouTube, num navegador comum; dentro da página do app ela só dá o
  reserva. O app agora abre um segundo navegador interno, invisível, em youtube.com, apresentando-se como Chrome
  comum, e gera o token lá. No PC, esse mesmo código gerou o token de verdade.
- **Precisa instalar o APK** (a parte nova é nativa). Quem ficar no APK antigo continua como na fast.46.

---

## fast.46 — Token reserva do YouTube

**Correções**
- No celular o YouTube responde à verificação sem o token de integridade, só com o "token reserva" que ele dá
  quando não confia no aparelho. O player do próprio YouTube usa esse reserva direto como token, e o app passa a
  fazer o mesmo. O registro do player avisa quando isso acontece.

---

## fast.45 — Token antirrobô: pedido com a identidade do celular

**Correções**
- No celular o YouTube rodava a verificação mas não devolvia o token de integridade ("no integrity token"). O pedido
  do token saía dizendo ser um Chrome de Windows, enquanto a verificação tinha rodado no navegador do Android: agora
  ele sai com a identidade do próprio navegador do app. Se o endereço do YouTube não der o token, o app tenta o
  endereço do Google para o mesmo serviço.
- Quando falha, o registro do player mostra a resposta do YouTube, para dar para ver o motivo.
- Depois de uma falha, nova tentativa em 3 minutos (eram 10).

---

## fast.44 — Token antirrobô do YouTube no celular

**Correções**
- **403 em todas as músicas (27/12 à tarde).** Nessas horas o YouTube só entrega o primeiro megabyte de cada
  música a quem não apresenta o token antirrobô (o "PO token"). O app passa a gerar esse token como o player web
  do próprio YouTube gera: a verificação do YouTube (BotGuard) roda no navegador interno do app, o YouTube devolve
  um token de integridade (vale umas 12 horas) e dele sai o token de cada sessão, anexado aos links das músicas.
  Testado no PC antes: com o token, a música inteira vem; sem ele, só o primeiro megabyte.
  - A primeira música depois de abrir o app pode demorar uns segundos a mais (é quando o token é gerado).
  - Se a geração falhar, os links seguem sem token, como antes, e o app tenta de novo só depois de 10 minutos.
  - O registro do player mostra quando o token foi gerado ou por que falhou.
- Desfeita a mudança da fast.43 (a identidade de visitante da página inicial), que não ajudava e baixava a página
  inteira do YouTube a cada sessão.

Chega como atualização rápida para quem tem a fast.39 ou mais nova.

---

## fast.43 — Identidade de visitante da página inicial (não resolveu o 403)

**Mudanças**
- O app passa a pegar a identidade de visitante na página inicial do YouTube. O primeiro teste no PC indicava que
  ela resolvia o 403, mas testes seguintes mostraram que não: desde 27/12 o YouTube só entrega o primeiro megabyte
  de cada música aos clientes que o app usa sem token (VISIONOS, TV_SIMPLY, IOS, ANDROID_VR), seja qual for a
  identidade.

---

## fast.42 — "O YouTube parou de entregar esta faixa" (403) de novo

**Correções**
- **Músicas recusadas pelo YouTube (403) em sequência.** Desde o fim de dezembro o YouTube recusa de vez em quando
  os links do cliente que o app usa (VISIONOS), e outros projetos viram o mesmo. O app tratava a primeira recusa
  como "esse cliente parou" e passava 30 minutos pedindo a outro cliente, que também era recusado: várias músicas
  falhavam e ele parava.
  - Agora a primeira recusa renova a sessão com o YouTube (uma identidade de visitante nova) e pede um link novo.
    A sessão também se renova sozinha a cada 3 horas: o app fica aberto dias no Android e ela envelhecia.
  - Cada música ganha duas novas tentativas em vez de uma. Só um cliente recusado duas vezes em 10 minutos vai para
    o fim da fila, e por 10 minutos.
  - As tentativas aparecem no registro do player.

Chega como atualização rápida para quem tem a fast.39 ou mais nova.

---

## fast.41 — Primeira atualização rápida

**Correções**
- Ajustes › Atualizações: quando uma atualização rápida falha, a mensagem diz o motivo uma vez só (antes repetia
  "Não foi possível baixar a atualização" dentro de "A atualização rápida falhou").

- GitHub Actions: um build esperando um Mac livre (versão do iPhone) não segura mais os builds seguintes.

Esta versão chega como atualização rápida para quem já tem a fast.39: sem instalar APK. (A fast.40 ficou presa na
fila atrás do iPhone e sai depois, sem virar a versão mais recente.)

---

## fast.39 — Atualizações rápidas, fila maior com a tela apagada, registro do player

**Novidades**
- **Atualizações rápidas** (Android, Ajustes › Atualizações). As telas do app e o código que pega os áudios do
  YouTube são arquivos web. Daqui para a frente, cada versão traz esses arquivos num pacote à parte, e o app baixa
  sozinho, em segundo plano, e usa a partir da próxima vez que você abrir. Correções do YouTube chegam sem
  reinstalar.
  - O pacote é assinado com a mesma chave do APK, e o celular confere com o certificado do próprio app antes de usar.
  - Se a versão nova não abrir direito (não avisa que abriu em 25 segundos na tela), o app volta sozinho para a
    anterior e não tenta mais aquela versão.
  - Quando a versão nova mexe na parte nativa (o que só um APK troca), o app avisa da atualização normal, como antes.
  - Na tela: chave para desligar, "Aplicar agora" (recarrega na hora; só é oferecido sem música tocando) e
    "Voltar para a versão do APK".
  - Esta é a última versão que precisa ser instalada pelo APK para ter isso.
- **Registro do player** (Ajustes, Android): o que o player fez nas últimas horas, junto com o que o player nativo
  fez enquanto o app dormia. Serve para achar onde a música parou quando ela para sozinha. Botão para copiar.

**Correções**
- **Música parando depois de muitas faixas com a tela apagada.** O player nativo recebia só as 3 próximas músicas;
  para continuar, a parte web do app precisava acordar, e o Android às vezes a deixa dormindo. Agora ele recebe as
  10 próximas.

---

## fast.38 — iPhone e Android: identidade do player, aviso no modo WebView

**Correções**
- **iPhone**: a mesma correção da fast.37. O player toca cada música com a identidade do cliente que pediu o link
  (antes, sempre como o app do YouTube para iPhone, mesmo quando o link vinha do VISIONOS).
- **Android, motor WebView** (Ajustes › Desempenho › Reprodução): o YouTube passou a recusar as músicas tocadas por
  ele, e a WebView não deixa escolher a identidade. Quando isso acontece, a mensagem agora diz para trocar para
  "Nativa", e a explicação da opção avisa sobre isso.
- Na tela cheia, a mensagem de erro aparece inteira, sem cortar o final.

## fast.37 — Android: "O YouTube parou de entregar esta faixa" (identidade do player)

**Correções**
- O player do Android passa a tocar cada música com a mesma identidade do cliente que pediu o link ao YouTube (o
  VISIONOS se apresenta como Safari de Mac; o ANDROID_VR, como o app do Quest), como o PC já fazia. Antes, o link era
  pedido como "Safari de Mac" e tocado como "navegador interno do Android"; o YouTube passou a recusar essa mistura.
  Os downloads para ouvir offline usam a mesma identidade.
- A mensagem "O YouTube parou de entregar esta faixa" mostra entre parênteses o motivo curto (por exemplo, "403"),
  para diagnosticar mais rápido se voltar a acontecer.

## fast.35 — Android e iPhone: "O YouTube parou de entregar esta faixa"

**Correções**
- Quando o YouTube entrega o link do áudio mas recusa na hora de tocar, a nova tentativa agora pede um link novo por
  **outro cliente** (ANDROID_VR). Antes, ela reaproveitava o mesmo link recusado, guardado na memória, e a música
  falhava de novo. O cliente cujos links foram recusados vai para o fim da fila por 30 minutos.
- ANDROID_VR entra logo depois do cliente principal, antes de procurar outro envio da mesma música.

## fast.34 — Android e iPhone: troca de cliente do YouTube pelo próprio repositório

**Mudanças**
- A lista de "clientes do YouTube" que o app usa para pedir o áudio (`mobile/streaming.json`) passou a ser lida do
  repositório do FastMusike, não mais do Musike original. Quando o YouTube fechar uma porta, a troca é feita
  editando esse arquivo no GitHub: os aparelhos pegam a lista nova ao abrir o app, sem versão nova.
- Diagnóstico: `tools/yt-probe` testa no GitHub quais clientes ainda entregam áudio tocável.

## fast.33 — mesma versão da fast.32

Nova tentativa de compilar o iPhone, agora num Mac Apple Silicon do GitHub (os Intel estavam sem vaga). O conteúdo é o
da fast.32 e da fast.30, abaixo.

## fast.32 — Android, iPhone e Windows: salvar em playlist durante a música

**Novidades**
- **Botão "Salvar em playlist"** ao lado do coração, na tela cheia da música, na barra do player (Windows) e no
  vídeo em tela cheia. Abre o "Salvar em", com todas as playlists para marcar ou desmarcar (e criar uma nova). O
  ícone fica preenchido quando a música já está em alguma playlist.
- **Botão ⋮ em cada música da fila**: abre o mesmo menu das listas (salvar em playlists, favoritas, tocar a seguir,
  rádio, abrir no YouTube). Serve para salvar uma música que veio de uma busca ou do rádio automático.

## fast.31 — mesma versão da fast.30

Nova tentativa de compilar o iPhone: o GitHub não tinha nenhum Mac livre nas duas vezes, então a fast.30 e a fast.31
saíram só com Android e Windows. O conteúdo é o da fast.30, abaixo.

## fast.30 — Android, iPhone e Windows: sincronização pelo Firebase

**Novidades**
- **Aparelhos e sincronização** (Ajustes): os aparelhos se juntam numa biblioteca no Firebase, sem conta. No
  primeiro, "Criar minha biblioteca"; nele, "Adicionar aparelho" mostra um código de 6 letras e números (vale 10
  minutos); no outro, digita-se o código; o primeiro confirma com "Aceitar". Cada pessoa tem a própria biblioteca.
- **Sincronização na hora**: o que muda num aparelho chega aos outros em poucos segundos (antes: a cada 5 minutos,
  pelo Drive). A forma de juntar as mudanças é a mesma (nada é perdido quando dois aparelhos mudam ao mesmo tempo).
- **Lista dos aparelhos** da biblioteca, com o que cada um está tocando ou quando foi aberto pela última vez, e o
  botão para remover um aparelho (perdido, vendido) ou tirar este da biblioteca.
- **iPhone**: a sincronização e o "continuar de onde parou" funcionam sem precisar do Google Drive.

**Mudanças**
- O Google Drive fica só para os backups; a sincronização saiu dele.
- O Firebase só é carregado nos aparelhos que estão numa biblioteca, alguns segundos depois de o app abrir.
- Proteções: as regras do Firebase (`firestore.rules`) só deixam os aparelhos aceitos lerem ou mudarem a
  biblioteca; cada aparelho envia no máximo 1.500 atualizações por dia; orçamento com aviso por e-mail no Google
  Cloud.

## fast.29 — iPhone: instalação pelo SideStore

**Mudanças**
- A instalação recomendada no iPhone passou a ser pelo **SideStore**: o PC (com o iLoader) é usado uma vez só; depois
  o próprio iPhone instala o FastMusike, renova os 7 dias e instala as atualizações, sem cabo. Passo a passo
  completo no README, seção "FastMusike no iPhone". O Sideloadly continua como plano B.
- O texto de Ajustes › Atualizações no iPhone explica como atualizar pelo SideStore.

## fast.28 — FastMusike para iPhone

**Novidades**
- **App de iPhone** em cada Release: `FastMusike-<versão>.ipa`, ao lado do APK e do instalador do Windows. É um app
  separado do Musike original (identificador `app.fastmusike.ios`, nome FastMusike). Vem sem assinatura: é
  assinado com o seu Apple ID na hora de instalar (com Apple ID gratuito, renove a cada 7 dias).
- Já vem com o que é comum: fluidez, "Salvar em" várias playlists, busca dentro da playlist, importação de
  playlists, sincronização e "continuar de onde parou" com os outros aparelhos.
- **Fila e botões da tela de bloqueio no nativo**, como no Android desde a fast.23: o player recebe as próximas 3
  músicas e segue sozinho com a tela apagada (o iPhone adormece o app); tocar, pausar, avançar, voltar e arrastar a
  barra na tela de bloqueio e na Central de Controle respondem na hora.
- **Identificar música** pelo microfone do iPhone, com o botão na Busca. A assinatura do som é calculada no próprio
  iPhone; só ela vai ao Shazam. (No iPhone não dá para ter um bloco como o dos Ajustes rápidos do Android.)
- **Google Drive**: backup, sincronização e "continuar de onde parou". O login abre a página do Google numa janela
  segura. Precisa de um cliente OAuth do tipo **iOS** no Google Cloud (passo a passo no README).
- **Músicas offline** no armazenamento do iPhone, fora do backup do iCloud. Sobrevivem às reinstalações.
- **Outro envio quando o YouTube bloqueia**, como no Android e no PC.
- **Aviso de versão nova** em Ajustes › Atualizações: no iPhone o app não pode se instalar sozinho (regra da Apple),
  então o botão abre a página da versão nova para baixar o `.ipa`.

## fast.24 — preparação do iPhone

- Primeira tentativa de compilar o app de iPhone; o GitHub não tinha um Mac livre e essa parte ficou de fora. No
  Android e no Windows, igual à fast.23.

## fast.23 — botões da tela de bloqueio e música que parava

**Problemas resolvidos**
- **Botões da tela de bloqueio e da notificação que não respondiam** até abrir o app (e depois chegavam todos de uma
  vez). Os botões passavam pelo JavaScript do app, que o Android adormece ou congela com a tela apagada, sobretudo
  depois de uma pausa. Agora o player nativo responde na hora a tocar, pausar, avançar, voltar e arrastar a barra,
  sem depender do app acordado. Só o que exige o app (fim da fila, rádio, repetir uma) ainda passa por ele.
- **Música que parava de vez em quando** ao trocar de faixa. O player nativo só conhecia a próxima música; depois
  dela, dependia do app acordado para saber qual vinha em seguida. Agora ele recebe as **próximas 3**, com título,
  artista e capa, e segue sozinho. A notificação e a tela de bloqueio mostram a música nova assim que ela começa.
- **"Todas as músicas indisponíveis"** depois de um tempo parado: quando várias faixas falhavam seguidas (conexão
  voltando, YouTube instável), o app pulava a fila inteira e marcava tudo como impossível de tocar. Agora, depois de
  **3 falhas seguidas** (ou sem internet), ele para e avisa; play tenta de novo.

**O que mudou também**
- Depois de pausar, o app fica mais **10 minutos** em primeiro plano (a notificação não pode ser arrastada para
  fora nesse tempo), para o Android não congelá-lo e o play da tela de bloqueio responder na hora. Depois disso,
  volta ao comportamento normal.
- "Voltar" na tela de bloqueio: com mais de 3 s de música volta ao começo; antes disso, vai para a música anterior.

## fast.22 — tela do Google Drive mais clara

- Ajustes › Google Drive foi reorganizado em três blocos, cada um com título e explicação do que faz:
  **Backups** (cópias completas para restaurar), **Sincronização entre aparelhos** (playlists e favoritas iguais em
  todos) e **Continuar de onde parou**.
- Cada data diz de quem é: "Último backup feito por este aparelho" e "Última sincronização deste aparelho". A lista
  de backups para restaurar avisa que reúne os backups de todos os aparelhos.
- A tela mostra o nome deste aparelho, que é como os outros o veem (por exemplo, no cartão "Continuar do …").
- Também explica quando a sincronização acontece sozinha e o que "Desconectar este aparelho" faz.

## fast.21 — Google Drive no Windows

- A compilação do Windows passou a levar o cliente do Google ("App para computador"): Ajustes › Backup no Google
  Drive aparece e o login abre no navegador. Com isso o PC entra no backup, na sincronização de playlists e
  favoritas e no "continuar de onde parou", junto com os celulares.
- No Android, nada muda: igual à fast.17.

## fast.20 — Windows: Drive só quando configurado

- No Windows, a seção Backup no Google Drive só aparece quando a compilação tem o cliente do Google (segredos
  `GOOGLE_DESKTOP_CLIENT_ID` e `GOOGLE_DESKTOP_CLIENT_SECRET`), em vez de aparecer e dar erro ao conectar.
- No Android, nada muda: igual à fast.19.

## fast.19 — FastMusike para Windows

**Novidades**
- **Instalador do Windows** em cada Release, ao lado do APK: `FastMusike-Setup-<versão>.exe`. É um programa
  separado do Musike original (nome, pasta `%APPDATA%\FastMusike` e biblioteca próprios), então os dois podem ficar
  instalados juntos. Na primeira vez, importe um backup do Musike ou do celular (Ajustes › Backup).
- Tudo o que é comum já vem junto: fluidez das listas, "Salvar em" várias playlists, busca dentro da playlist e
  importação de playlists (link do YouTube, CSV do Spotify, Google Takeout, M3U e TXT).
- **Atualização automática** (Ajustes › Atualizações): o app procura a versão nova nas Releases, baixa o instalador e
  instala sozinho por cima, abrindo de novo no fim. A biblioteca é copiada antes, como em toda atualização.
- **Backup no Google Drive, sincronização de playlists e favoritas e "continuar de onde parou"**, os mesmos dos
  celulares e na mesma área oculta do Drive: o PC entra na sincronização como mais um aparelho. O login abre o
  Google no navegador. Precisa de um cliente OAuth do tipo "App para computador" no Google Cloud (passo a passo no
  [README](README.md#fastmusike-no-windows)).
- **Identificar música** pelo microfone do computador: botão na Busca e **Ctrl+Alt+I** em qualquer lugar do Windows,
  mesmo com o app em segundo plano. A assinatura do áudio é calculada no próprio PC (`server/src/shazam.ts`); só ela
  vai ao Shazam.
- **Outro envio quando o YouTube bloqueia**: como no celular desde a fast.13, o PC toca outro envio da mesma música
  quando o YouTube pede login ou bloqueia o país, e lembra a troca.

**Por dentro**
- Um só processo de compilação gera o APK e o instalador e publica os dois na mesma Release. Se o Windows falhar, o
  Android sai mesmo assim.
- A escolha da versão certa de uma música (título, artista, duração) virou código comum ao servidor e ao app
  (`server/src/songMatch.ts`).

## fast.18 — FastMusike para Windows (só o APK)

- Mesmas mudanças da fast.19, mas o instalador do Windows ficou de fora por um erro de configuração na compilação.
  No Android, a fast.18 e a fast.19 são iguais.

## fast.17 — sincronização entre aparelhos e "continuar de onde parou"

**Novidades** (precisam do Backup no Google Drive conectado nos aparelhos, com a mesma conta Google)
- **Sincronizar playlists e favoritas** (Ajustes › Backup no Google Drive, ligado por padrão). Os aparelhos ficam
  iguais. Não é "a última cópia vence": cada aparelho lembra como estava na última sincronização e junta as mudanças
  dos dois lados. Uma música adicionada num aparelho e outra removida no outro valem as duas, e o que foi apagado
  num aparelho não volta pelo outro.
  - Playlist renomeada nos dois: fica o nome do aparelho que sincronizou por último.
  - Playlist apagada num aparelho mas alterada no outro depois: ela fica, para nunca perder músicas.
  - Na primeira sincronização de um aparelho nada é apagado: as duas bibliotecas se juntam, e playlists com o
    mesmo nome viram uma só.
  - Antes de uma sincronização tirar músicas ou playlists de um aparelho, o app faz um backup no Drive de como ele
    estava.
  - Sincroniza ao abrir o app, ao voltar para ele, a cada 5 minutos com ele aberto e 15 s depois de uma mudança.
    Também há o botão **Sincronizar agora**.
  - O histórico (tocadas recentemente) continua separado em cada aparelho.
- **Continuar de onde parou**: cada aparelho grava no Drive o que está tocando (fila, música e posição) quando a
  música troca ou pausa, a cada minuto tocando e ao sair do app. Ao abrir o app no outro aparelho, aparece um cartão
  "Continuar do *aparelho*" com a música e o ponto; um toque retoma dali. Só aparece se o outro aparelho tocou depois
  deste.
- Os arquivos de sincronização ficam na mesma área oculta do Drive e não entram na lista de backups.

**Fica para depois**
- Controle remoto em tempo real (tocar num aparelho pelo outro, como o Spotify Connect): o Drive não avisa o outro
  aparelho na hora, então isso precisaria de um servidor próprio.

## fast.16 — atualização pelo app no Android 7

**Problema resolvido**
- No Android 7 o app via que havia atualização, mas o download dava erro. A causa provável: o arquivo da atualização
  vem de um servidor do GitHub cujo certificado de segurança é assinado por autoridades mais novas que o Android 7. O
  Android 7 não reconhecia esse certificado e recusava a conexão. A consulta de versão usa outro servidor do GitHub,
  por isso funcionava.

**O que mudou**
- O app passou a levar a lista atual de autoridades de certificação da Mozilla (a mesma do Firefox), além das do
  próprio aparelho. Isso só acrescenta autoridades públicas reconhecidas; o resto das conexões não muda.
- Se o download falhar mesmo assim, a mensagem mostra o motivo real e aparece o botão **Baixar pelo navegador**, que
  abre o download do APK no navegador.
- Num aparelho que ainda está numa versão anterior, esta atualização precisa ser instalada uma vez pelo navegador. Daí
  em diante, as próximas vêm pelo app.

## fast.15 — backup exportado saindo vazio

**Problema resolvido**
- Ao exportar o backup pelo "Salvar como", o arquivo .json às vezes ficava vazio (0 bytes). O app mandava o conteúdo
  inteiro do backup junto com o pedido ao seletor de arquivos. Enquanto o seletor fica aberto, o Android pode pausar ou
  fechar o app, sobretudo em aparelhos com pouca memória. Nessa hora o Android guarda o estado do app, que tem limite
  de tamanho, e um backup grande passava desse limite. O app reiniciava e o arquivo escolhido ficava criado, mas sem
  nada dentro.

**O que mudou**
- O backup é gravado num arquivo temporário do app antes de o seletor abrir, e só o caminho desse arquivo acompanha o
  pedido. A cópia para o arquivo escolhido funciona mesmo que o app tenha sido fechado no meio.
- Se por algum motivo nada for gravado, o app mostra erro em vez de dizer que salvou.

## fast.14 — notas das Releases em português

**O que mudou**
- Nada no app: é a mesma versão da fast.13.
- As notas de cada Release passaram a vir deste CHANGELOG (automação `release-notes.yml`), em português, inclusive
  as das versões antigas.

## fast.13 — músicas que o YouTube só libera com login

**Problema resolvido**
- Algumas músicas falhavam com a mensagem do YouTube pedindo login, mesmo o app não tendo login. O motivo: o YouTube
  recusa certos envios a quem não está logado (restrição de idade, verificação anti-robô) ou bloqueia o país.

**O que mudou**
- Quando o YouTube recusa, o app descobre título, artista e duração da música, busca **outro envio da mesma música**
  (faixa do álbum, clipe, vídeo com letra) e toca o que bater em título, artista e duração. Ao vivo, remix e sped up
  ficam de fora, e na dúvida ele não troca, para nunca tocar outra música no lugar.
- A troca fica memorizada: da próxima vez ele vai direto ao envio que funciona. Downloads offline usam o mesmo envio.
- Se nada servir, tenta o original com outro cliente do YouTube (ANDROID_VR) como último recurso.
- Quando mesmo assim não toca, a mensagem explica em português ("só libera para conta logada…", "indisponível no seu
  país…") em vez do "faça login" cru do YouTube, e o app pula para a próxima.

## fast.12 — importação exata pelo Google Takeout

**Novidades**
- Arquivos com uma coluna de **ID de vídeo** importam a música exata, sem busca: o `music library songs.csv` do Google
  Takeout (biblioteca do YouTube Music, com as curtidas) e os `<playlist>-videos.csv` de cada playlist. Os cabeçalhos
  podem estar em qualquer idioma: a coluna é reconhecida pelo conteúdo.
- Links do YouTube dentro de CSV, M3U ou TXT também viram músicas exatas.
- Linhas que já têm título aparecem na hora; capa e duração chegam em seguida.
- Abrir o `playlists.csv` do Takeout (que só lista as playlists) mostra um aviso explicando qual arquivo abrir.
- Guia **Como importar** na própria tela: link do YouTube, Takeout, Exportify, outros arquivos e revisão.

## fast.11 — importar playlists de outros serviços

**Novidades**
- **Link de playlist** do YouTube ou YouTube Music, colado na Busca ou em "Lista ou importar": traz todas as músicas,
  na ordem. Funciona com playlists públicas ou não listadas.
- **Abrir arquivo**: CSV do Exportify (Spotify), TuneMyMusic, Soundiiz, conversores ou planilhas (vírgula, ponto e
  vírgula ou tab), M3U e TXT. Cada música é buscada e a versão é escolhida por título, artista e **duração**.
- **Sem o limite de 50** na importação (até 5000 músicas), com barra de progresso e lista que aparece aos poucos.
- **Conferir duvidosas**: filtro que mostra só os casos incertos (duração diferente em mais de 15 s, título ou artista
  que não batem) e o que não foi encontrado, para revisar antes de salvar.
- Ao salvar, o nome da lista original já vem preenchido para a nova playlist.
- Playlists e favoritos aceitam até 5000 músicas por vez (antes, 500).

## fast.10 — Identificar música (Shazam)

**Novidades**
- Reconhecimento de música no próprio aparelho: o microfone grava em 16 kHz, o app calcula a assinatura de áudio do
  Shazam (portada do SongRec, GPL-3.0; ver `NOTICE.md`) e pergunta ao Shazam em 4, 8 e 12 s. Só a assinatura é
  enviada, nunca o áudio. Gratuito e sem chave.
- **Bloco "Identificar música" nos Ajustes rápidos**: abre um cartão pequeno por cima da tela atual, com Tocar e
  Salvar em playlist. Fechar o cartão continua ouvindo, e o resultado chega como notificação com os mesmos botões.
- Botão de microfone na Busca, tela de escuta e lista **Identificadas** na Biblioteca (tocar, salvar, remover,
  limpar). Entra nos backups.

## fast.9 — mais fluidez

**Problemas resolvidos** (medido com a CPU 6× mais lenta)
- Abertura do app: 1,9 s → 0,9–1,3 s até a primeira tela.
- Digitar na busca de uma lista de 220 músicas: até 257 ms por tecla → 86 ms.
- Abrir uma fila de 219 músicas: 279 ms → 60–77 ms.

**O que mudou**
- Salvamentos da biblioteca agrupados (o histórico espera 2 s e vai junto) e JSON compacto no Android.
- Fila com linhas memorizadas, primeiras na hora e o resto entre quadros.
- Busca na lista reaproveita as linhas em vez de recriá-las.
- Capas dos cartões em ~320 px em vez de 544/1280 px.
- Ajustes, álbum, artista, gênero e busca em lista carregam no primeiro uso (pré-carregados em segundo plano).

## fast.8 — busca dentro da playlist; backups com a lista offline

**Novidades**
- Campo **Buscar nesta lista** em playlists, favoritas, histórico e baixadas (a partir de 8 músicas). Ignora acentos
  e maiúsculas, mostra "n de total", e tocar um resultado toca a lista inteira a partir dele.
- Backups (arquivo e Google Drive) levam também a lista das músicas offline (não o áudio). Ao restaurar em outro
  aparelho, o app oferece baixar de novo. Outras versões do Musike ignoram esse campo.

## fast.7 — "Salvar em" várias playlists

**Novidades**
- No menu de qualquer música, **Adicionar ou remover de playlists** abre uma lista com Favoritas e todas as playlists,
  marcadas onde a música já está, como no Spotify. Marque e desmarque à vontade e aplique tudo de uma vez.

## fast.6 — reprodução parando entre músicas

**Problema resolvido**
- A música às vezes parava ao terminar, em vez de passar para a próxima. Com o áudio tocando de forma nativa, a página
  fica em silêncio e o Android podia congelar o processo da WebView em segundo plano, justamente quem carregava a
  próxima música.

**O que mudou**
- A próxima música é entregue ao ExoPlayer com antecedência e começa sozinha, sem intervalo. O app se atualiza
  depois (fila, histórico, notificação).
- O processo que desenha o app mantém prioridade enquanto a música toca, e não é congelado nem encerrado.

## fast.5 — playlists grandes abrindo rápido

**Problema resolvido**
- Playlists de 100–200 músicas demoravam a abrir. Abrir uma de 220: ~1000 ms → ~300 ms (CPU 6× mais lenta).

**O que mudou**
- A lista desenha a primeira tela na hora e o resto em pequenos lotes, sem mexer na barra de rolagem.
- Linhas fora da tela não são desenhadas.
- Tocar uma música não redesenha mais a playlist inteira.

## fast.4 — fim dos picotes na reprodução

**Problema resolvido**
- Picotes curtos no áudio. A WebView decodifica o som no mesmo processo que desenha a interface, então qualquer
  momento de esforço virava um corte.

**O que mudou**
- O Android passou a tocar pelo **ExoPlayer** (Media3): threads próprias, buffer de 30–120 s, foco de áudio nativo,
  músicas offline tocadas direto do arquivo.
- Ajustes › Desempenho permite voltar ao motor da WebView, se precisar.

## fast.3 — músicas offline, backup no Google Drive, "Salvar como"

**Novidades**
- **Músicas offline**: baixe músicas soltas ou listas inteiras para a pasta do app na memória interna ou no cartão SD.
  Os arquivos ficam escondidos dos outros tocadores (extensão própria e `.nomedia`). Lista "Baixadas", selo na
  linha, e Ajustes › Músicas offline (armazenamento, espaço, mover, fila de downloads).
- **Backup no Google Drive**, na área oculta do app (`drive.appdata`): backup manual, automático quando playlists ou
  favoritas mudam (no máximo a cada 30 min), restauração pela tela de importação. Mantém os 10 mais recentes.
- **Exportar** abre o "Salvar como" do Android, para escolher a pasta, em vez de compartilhar com outros apps.

**Problema resolvido**
- O modo leve automático passou a reconhecer aparelhos só com núcleos econômicos (Helio G35 e parecidos).

## fast.2 — primeira versão do FastMusike

**Problemas resolvidos**
- App lento em aparelhos fracos:
  - o motor do YouTube (youtubei.js) carrega depois da primeira tela, em arquivo separado;
  - a posição da música fica num estado próprio, sem redesenhar a tela inteira a cada segundo nem quando o app está
    em segundo plano;
  - o estado do player só é salvo quando muda;
  - a consulta de favoritas é instantânea;
  - a animação de carregamento ficou mais leve.

**Novidades**
- **Modo de desempenho** (Ajustes › Desempenho): automático, leve ou completo. O automático liga o modo leve em
  aparelhos fracos.
- **App separado** (`app.fastmusike.android`, nome FastMusike): instala ao lado do Musike original, com chave de
  assinatura própria.
- **Atualização pelo próprio app**: avisa quando sai versão nova e instala o APK da última Release do GitHub.
- **Compilação automática**: cada push na `main` verifica os tipos, compila e publica o APK assinado como Release.
