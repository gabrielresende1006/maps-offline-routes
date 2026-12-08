# MapsOffline

App React Native (Expo) para **planejar rotas online e navegar nelas offline**, no estilo Google Maps, usando só tecnologias gratuitas e guardando tudo no próprio aparelho.

## O que o app faz

| Tela | Para quê |
| --- | --- |
| **Minhas rotas** (home) | Lista as rotas salvas, mostra se o mapa offline de cada uma está pronto e tem atalhos **Ida (A → B)** e **Volta (B → A)**. Importa e exporta rotas em `.json`. |
| **Nova rota** (planejador) | Mapa com **Pesquisar no mapa** (o mapa vai até o lugar e oferece usá-lo como saída, parada ou chegada) e botão **Satélite / Mapa**. Escolha **saída, chegada e paradas** (busca, toque no mapa, "minha localização", coordenadas ou link de localização). Busca a rota e **alternativas** (mais rápida, mais curta, sem pedágio, sem rodovias, ciclovias…). Marcadores podem ser arrastados. |
| **Rota** (detalhes) | Mapa da ida ou da volta, distância/tempo, download do **mapa offline** (com progresso, pausa, continuação e atualização), lista de instruções, editar, renomear, exportar e excluir. |
| **Navegação** | Mapa que **gira com a rota** (suave nas curvas) ou com o **próximo ponto sempre para cima** (bússola no canto), instrução da próxima manobra com distância, "Depois" para manobras próximas, voz em português, tempo/distância restantes e hora de chegada, aviso de **saída da rota** com linha tracejada até a rota, **recálculo automático** quando há internet, visão geral da rota e **simulador** (1x a 8x) para testar sem sair de casa. Funciona nos dois sentidos. |
| **Configurações** | Servidores (Valhalla/Photon), tipo de mapa (padrão ou híbrido), estilo do mapa, orientação na navegação, voz, sensibilidade de "fora da rota", largura da faixa do mapa offline e espaço usado. |

### Online x offline

- **Online**: buscar endereços, calcular rotas e alternativas, baixar mapas, recalcular desvios.
- **Offline**: tudo o que foi salvo — lista de rotas, mapa baixado em volta da rota, GPS, instruções, voz (sintetizador do aparelho), saída/volta para a rota.
- A **volta (B → A)** é calculada pelo Valhalla na hora de salvar (respeitando mão única). Se o servidor não responder, o app gera a volta invertendo a ida e avisa na tela, com um botão para recalcular quando houver internet.

## Tecnologias (todas gratuitas)

| Parte | Tecnologia |
| --- | --- |
| App | Expo SDK 58, React Native 0.88, Expo Router, TypeScript |
| Mapa | [MapLibre React Native](https://github.com/maplibre/maplibre-react-native) v11 (código aberto, sem chave) |
| Tiles do mapa | [OpenFreeMap](https://openfreemap.org) (vetoriais, dados OpenStreetMap, sem chave) |
| Rotas | [Valhalla](https://github.com/valhalla/valhalla) — servidor público da FOSSGIS (`valhalla1.openstreetmap.de`) |
| Busca de endereços | [Photon](https://photon.komoot.io) (Komoot, dados OpenStreetMap) |
| Fotos de satélite (híbrido) | [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) (sem chave; só online) |
| Armazenamento | `expo-sqlite` (rotas e configurações) + `expo-file-system` (tiles, fontes e ícones do mapa offline) |
| GPS, voz, arquivos | `expo-location`, `expo-speech`, `expo-document-picker`, `expo-sharing` |

Nenhum dado sai do aparelho além das consultas aos serviços acima (pontos da rota para o Valhalla, texto buscado para o Photon e pedidos de tiles ao OpenFreeMap e, no modo híbrido, à Esri).

## Mapa híbrido, busca e orientação

- **Híbrido**: foto de satélite com as ruas (semitransparentes) e os nomes por cima. Vale para o mapa online e para os mapas offline já baixados (as ruas e nomes vêm dos arquivos da rota, a foto vem da internet). As fotos não são salvas no aparelho: sem internet, o app volta sozinho para o mapa padrão e avisa "Satélite precisa de internet". Troque pelo botão **Satélite / Mapa** ou em Configurações.
- **Busca**: ruas, números, **CEP**, bairros, cidades, estados, países e estabelecimentos (farmácia, posto, hospital, praia, parque…), com filtros por tipo e o tipo de cada resultado. Aceita coordenadas (decimal ou graus/minutos/segundos, com N/S/L/O) e links de localização (Google Maps, WhatsApp, OpenStreetMap, `geo:`). Os lugares das rotas salvas aparecem na busca mesmo sem internet.
- **Orientação na navegação**: por padrão o mapa gira com a direção da rota, olhando alguns metros à frente (conforme a velocidade) para girar suave nas curvas, sem tremer. Pela bússola (ou em Configurações) dá para usar **próximo ponto para cima**: o mapa fica plano e aponta para a próxima manobra, com o zoom ajustado para ela aparecer na tela; fora da rota, aponta para o ponto de retorno.
- **Atualizando o app**: instale o APK novo **por cima** do anterior (sem desinstalar). As rotas, configurações e mapas offline continuam lá, porque o pacote e a assinatura são os mesmos e o banco de dados não mudou.

## Como rodar

O MapLibre tem código nativo, então o app **não roda no Expo Go**: é preciso um *development build*.

```bash
npm install

# Android (precisa do Android Studio/SDK) — gera a pasta android/ e instala no aparelho/emulador
npx expo run:android

# iOS (macOS + Xcode)
npx expo run:ios
```

Sem Android Studio, dá para gerar o build na nuvem com o EAS:

```bash
npx eas-cli@latest build --profile development --platform android
```

Depois, com o app de desenvolvimento instalado:

```bash
npx expo start
```

Comandos úteis:

```bash
npm test            # testes da lógica (rotas, navegação, voz, mapas offline, import/export)
npx tsc --noEmit    # checagem de tipos
npx expo lint       # lint
```

## Mapas offline

Para cada rota o app baixa só a **faixa em volta do caminho** (ida e volta), mais uma visão geral em zoom baixo:

- Tiles vetoriais do OpenFreeMap até o zoom 14 (acima disso o mapa amplia o zoom 14, sem perder nitidez).
- Largura da faixa configurável: 500 m, 1 km (padrão) ou 2 km para cada lado.
- Arquivos gravados em `documentos/offline/routes/<id>/tiles/{z}/{x}/{y}.pbf`; fontes e ícones do mapa ficam em `documentos/offline/assets` (compartilhados entre as rotas).
- A versão dos tiles fica registrada na rota, então o mapa baixado continua funcionando mesmo quando o OpenFreeMap publica uma versão nova. Use **Atualizar** na tela da rota para baixar a versão mais recente.

**Respeito às regras do OpenFreeMap**: cada download baixa no máximo **3.000 tiles / ~50 MB**, com até 4 conexões em paralelo e um User-Agent próprio. Rotas maiores são baixadas em **etapas**, e cada etapa é iniciada pelo usuário (botão **Continuar**).

## Servidores públicos e seus limites

Os serviços gratuitos são mantidos por voluntários e têm regras de uso justo:

- **Valhalla (FOSSGIS)**: o app espaça as chamadas (no máximo ~1 por segundo) e faz poucas chamadas por busca. Não é para uso comercial pesado.
- **Photon**: busca com espera entre teclas e limite de resultados.
- **OpenFreeMap**: veja a seção acima.

### Usando o seu próprio Valhalla (opcional)

Para uso intenso, rode o Valhalla na sua máquina/servidor com Docker e aponte o app para ele em **Configurações → Servidores**:

```bash
docker run -dt --name valhalla -p 8002:8002 \
  -v $PWD/custom_files:/custom_files \
  -e tile_urls=https://download.geofabrik.de/south-america/brazil-latest.osm.pbf \
  ghcr.io/valhalla/valhalla-scripted:latest
```

No app, use `http://<ip-da-máquina>:8002` (o celular precisa estar na mesma rede). O mesmo vale para o Photon.

## Formato do arquivo de rotas (.json)

Exportar gera um arquivo assim (o mapa offline **não** vai junto — depois de importar, toque em **Baixar mapa**):

```json
{
  "format": "mapsoffline.routes",
  "version": 1,
  "app": "MapsOffline",
  "exportedAt": "2026-12-07T12:00:00.000Z",
  "routes": [
    {
      "id": "m1x2y3z4-ab12cd",
      "name": "Casa → Trabalho",
      "profile": "auto",
      "options": { "avoidTolls": false, "avoidHighways": false, "avoidFerries": false },
      "variant": "default",
      "label": "Mais rápida",
      "waypoints": [
        { "id": "a1", "lat": -23.5505, "lon": -46.6333, "name": "Praça da Sé" },
        { "id": "b2", "lat": -23.5614, "lon": -46.6559, "name": "Avenida Paulista" }
      ],
      "forward": {
        "polyline": "<polyline6 do Valhalla>",
        "maneuvers": [{ "type": 1, "instruction": "Siga para o oeste…", "beginShapeIndex": 0, "endShapeIndex": 12, "length": 350, "time": 60 }],
        "distance": 4200,
        "duration": 900,
        "source": "valhalla"
      },
      "backward": { "…": "mesmo formato da ida" },
      "createdAt": "2026-12-07T12:00:00.000Z",
      "updatedAt": "2026-12-07T12:00:00.000Z"
    }
  ]
}
```

- `profile`: `auto`, `motorcycle`, `bicycle` ou `pedestrian`.
- `polyline`: geometria codificada com precisão 6 (padrão do Valhalla); `distance` em metros e `duration` em segundos.
- `maneuvers[].type`: códigos de manobra do Valhalla (1 = início, 10 = direita, 15 = esquerda, 26/27 = rotatória, 4 = destino…).
- `source`: `valhalla` (calculada pelo servidor) ou `mirror` (volta gerada no aparelho).

A importação aceita o arquivo completo, uma lista de rotas ou uma rota sozinha. Rotas com o mesmo `id` de uma rota já existente entram como **cópia** (nada é sobrescrito). Se faltar a volta, o app gera uma invertendo a ida.

## Estrutura do código

```
src/
  app/            telas (Expo Router): index, planner, route/[id], navigate/[id], settings
  components/     componentes visuais (cartões, marcadores, linhas de rota, busca)
  hooks/          rede, rotas salvas, estilo do mapa, progresso de download
  lib/            lógica pura e testada: geometria, polyline, Valhalla, manobras em pt-BR,
                  motor de navegação, voz, simulador, tiles, estilos offline e híbrido,
                  busca (tipos de lugar, coordenadas e links), import/export
  services/       SQLite, HTTP, Valhalla, Photon, mapas offline, GPS, voz, configurações
scripts/
  brand-assets.py gera o ícone, a splash e as imagens da abertura animada
```

## Ícone e abertura animada

O ícone é um mapa de papel dobrado (funciona sem internet) com uma rota em S, do ponto de partida até um pino de chegada, sobre um degradê azul → verde com curvas de nível. Existem versões para iOS, ícone adaptativo do Android (frente, fundo e monocromático para ícones temáticos do Android 13+) e favicon.

A abertura tem duas partes:

1. **Splash nativa** (`expo-splash-screen`): fundo azul `#1A73E8` com o mapa vazio, em 192 dp. Ela aparece enquanto o JavaScript carrega.
2. **Abertura animada** (`src/components/splash/AnimatedSplash.tsx`): começa idêntica à nativa, e só então a nativa é escondida, então a troca não aparece. Em seguida:
   - uma seta de navegação "dirige" a rota no mapa;
   - o pino cai no destino com uma onda;
   - aparecem o nome e as curvas de nível;
   - tudo some revelando o app.

   Dura cerca de 2 segundos. Um toque pula a animação. Com "reduzir movimento" ativo no sistema, a abertura só esmaece. A animação usa somente `Animated` com driver nativo, sem dependências extras.

Para mudar cores ou formas, edite `scripts/brand-assets.py` e rode:

```bash
pip install pillow numpy
python scripts/brand-assets.py
```

O script regrava as imagens em `assets/` e as coordenadas em `src/components/splash/geometry.ts`. Mantenha `imageWidth` (192) e `backgroundColor` do plugin `expo-splash-screen` no `app.json` iguais às constantes de `AnimatedSplash.tsx`. Depois rode `npx expo prebuild` ou gere um novo build para o ícone e a splash nativa mudarem no aparelho.

## Créditos

Dados do mapa © [colaboradores do OpenStreetMap](https://www.openstreetmap.org/copyright) · Mapas [OpenFreeMap](https://openfreemap.org) / [OpenMapTiles](https://openmaptiles.org) · Rotas [Valhalla](https://github.com/valhalla/valhalla) · Busca [Photon](https://photon.komoot.io) · Imagens de satélite © [Esri](https://www.esri.com) (Maxar, Earthstar Geographics e comunidade GIS) · [MapLibre](https://maplibre.org).
