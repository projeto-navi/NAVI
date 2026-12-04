# Modo de testes BLE — roteiro de campo, operação e esquema dos arquivos

Versão de 04/12/2026. Branch `app/testes-ble`. Ferramenta **interna** do APK de testes: não cria regra de negócio, não entra no site publicado e não muda a navegação (registrado no Documento 06 v1.2). Se passar a afetar produção, coleta de dados de usuários ou acesso aos dados, volta à governança (Camilly e Leonardo).

Objetivo: coletar dados **reproduzíveis** com os beacons físicos **A** e **B** sobre alcance, obstáculos e confusão entre andares. Nada é estimado no lugar de uma medição: o que o Android não expõe sai como `nao_disponivel`; o que ninguém preencheu sai como `nao_informado`.

## 1. Instalar o APK de teste

1. No GitHub, troque a branch para **`apk-testes-ble`**, abra `navi-teste.apk` e toque em **Download raw file**. O `LEIA-ME.txt` dessa branch diz de qual commit ele veio. A branch `apk-teste` (APK que a equipe já usa) não muda.
2. Passe o APK para o celular, permita "instalar apps desconhecidos" e, no Play Protect, **Mais detalhes → Instalar mesmo assim**. Instala por cima do Navi de teste anterior (mesma chave de teste).
3. Para montar de novo: qualquer push na branch `app/testes-ble` que mexa em `app-android/**` ou `site-acessivel/**` dispara **Actions → APK de teste**; também dá para rodar na mão (**Run workflow**, escolhendo a branch `app/testes-ble`).

## 2. Abrir e sair do modo de testes

- **Abrir:** Preferências → **Beacons por perto** → toque **7 vezes** em "Versão do app" (em até 4 s). A tela "Modo de testes BLE" abre com uma faixa marrom "uso interno". Depois de ativado, aparece também o botão **Abrir o modo de testes BLE** na tela Beacons por perto.
- **Sair:** botão **Sair do modo de testes** (fim da tela). Finaliza a sessão aberta, desliga o scan e desativa o modo.
- O gesto é só um atalho: qualquer pessoa com o APK interno consegue ativar. Não distribua este APK para o público.

## 3. Operar a tela

| Seção | O que fazer |
|---|---|
| **Situação** | Bluetooth, localização, permissão, scan, banco do aparelho e espaço livre. Durante a sessão: **Recebidas**, **Gravadas no aparelho**, **Na fila (ainda NÃO gravadas)** e o atraso medido até gravar. Só conta como gravado o que o banco confirmou. Erros aparecem aqui com o botão para resolver ("Pedir permissão", "Ligar o Bluetooth", "Ligar a localização"). |
| **1. Cadastrar A e B** | Ligue **um beacon por vez**, toque em **Procurar beacons** e escolha **Usar como A** ou **Usar como B**. Preencha andar, posição, altura, modelo, potência e intervalo configurados (só se souber) e bateria. **Salvar dados de A e B.** |
| **2. Sessão de coleta** | Ambiente, observações e montagem inicial → **Iniciar sessão**. A tela fica sempre ligada e um único scan contínuo roda até finalizar. |
| **Ponto** | Preencha a verdade de campo (cenário, rótulo, beacons ligados, andar real, distâncias medidas com trena, altura, obstáculo, orientação, posição do celular, movimento) e toque em **Marcar início do ponto**. Para encerrar: **Encerrar ponto** (ou marque o próximo). A duração real é gravada sozinha. |
| **Travessia** | **Marcar início da travessia** (preencha andar de origem e de destino), suba/desça e, ao pisar no andar de destino, **Marcar chegada ao andar**. Depois encerre. |
| **Nova rodada** | Antes de repetir um conjunto (reposicionando), anote mudanças de montagem ou bateria e toque em **Nova rodada**. |
| **Ao vivo** | Cartões de A e B: último RSSI, há quanto tempo, amostras e mediana dos últimos 5 s; tempo do ponto e amostras por beacon. Aviso "Poucas amostras" quando o tempo planejado passou e há menos de 10 amostras de um beacon ligado: prolongue. |
| **Finalizar sessão** | Abre a **Revisão**: tabela por ponto e beacon, detecção com beacon desligado (controle), andares. |
| **Backup** | **Exportar backup ZIP** (na revisão, ou **Exportar backup parcial agora** durante a coleta): o ZIP é montado e conferido inteiro, depois o Android pergunta onde salvar; o app reabre o arquivo salvo. Veja a seção 6. |
| **Exportar para planilha** | `pontos_sheets.csv`, `decisoes_sheets.csv` e `amostras_sheets.csv` (opcional), sem cabeçalho, para acrescentar linhas. Veja a seção 6.4. |
| **3. Sessões neste celular** | Revisar e exportar, **Apagar** (só depois de conferir as cópias; o app avisa se nenhuma cópia fora do celular foi conferida), **Conferir um ZIP** (não restaura) e **Importar backup (ZIP)**. |
| **Sessão não finalizada** | Aparece sozinha se o app fechou no meio da coleta. Veja a seção 6.3. |

## 4. Protocolo de campo para hoje

Regra geral: **mesmo celular e mesmas configurações** no primeiro conjunto; posição, altura e orientação fixas; **30 s por ponto**; **3 rodadas independentes** (volte ou reposicione antes de repetir); mantenha a sessão rodando e marque o início de cada ponto. Se chegarem poucas amostras, **prolongue** (a duração real é registrada) e **não descarte janelas vazias**. Mude uma variável por vez.

### 4.1 Bancada (identidade e controle)

1. Marque fisicamente A e B (etiqueta).
2. Só A ligado: cadastre como A. Só B ligado: cadastre como B. Os dois ligados: confirme duas linhas diferentes em "Procurar beacons".
3. **Se A e B tiverem o mesmo UUID + major + minor:** é **bloqueio da rodada** (a tela mostra). Anote a configuração original das duas unidades, altere **só um identificador de uma unidade** (ex.: o minor de B) no app do fabricante e repita a bancada antes de coletar. Isso é uma **etapa de hardware separada**: registre na observação da sessão e na rodada.
4. **Se nada aparecer:** use "Diagnóstico de outros formatos" com um beacon perto. Se ele não for iBeacon, anote os campos estáveis (empresa, serviço, nome) e **não mude a configuração** antes de decidir com a equipe; esta versão só grava iBeacon.
5. Sessão de bancada: ponto **"A 1 m"** (cenário Bancada, só A ligado), **"B 1 m"** (só B), **"A e B 1 m"** (os dois), e **"controle"** com os beacons de teste **desligados** (cenário "Controle: beacons de teste desligados", ligados = Nenhum). No controle, a revisão deve mostrar 0 amostras; qualquer detecção aparece como "Detecção com beacon desligado".
6. Se aparecer "identidade ambígua" durante a sessão: a mesma identidade veio de dois rádios. Confira com um beacon por vez (um beacon que troca de endereço também causa isso).

### 4.2 Distância sem obstáculo

- 1, 2, 3, 4, 6 e 8 m (ou até o limite do espaço), medidos com trena, mesma altura e orientação. **Alterne a ordem** entre as rodadas (ex.: R1 crescente, R2 decrescente, R3 intercalada).
- Curva inicial com **A**; repita alguns pontos com **B** para medir a diferença entre unidades.
- Compare passos medidos em dB; **não** use um valor fixo de "dB por metro". Anote o ambiente (um corredor não representa todos).

### 4.3 Parede, porta e obstáculo

- Mesmo par beacon/celular, mesma distância, alturas e orientação equivalentes: **com** e **sem** a barreira.
- Porta aberta × fechada com tudo imóvel é um bom controle, mas o resultado é **da porta**, não da parede inteira.
- Um comparativo por material (preencha material e espessura se souber). Se não der para igualar a geometria, escreva nas observações: o resultado mistura obstáculo e ambiente.

### 4.4 Andares

- A no 1º andar e B no 2º, alinhados na planta quando possível (preencha o andar no cadastro).
- Em cada andar: ponto **alinhado** e pontos **laterais medidos**; separe **perto de escada/vão** de **laje contínua** (use o rótulo e o obstáculo "laje").
- Rodada **só com A** ligado e **só com B** ligado (vazamento entre pisos); depois os dois; se possível, **troque A e B** de andar (nova rodada, anotada) para separar efeito do hardware e do andar.
- **Travessia real:** "Marcar início da travessia" (origem e destino), suba ou desça, "Marcar chegada ao andar" ao pisar no destino, continue alguns segundos e encerre. O trecho entre pisos é a transição.

### 4.5 Extras (se sobrar tempo, uma variável por vez)

Celular na mão / no bolso; corpo entre beacon e celular; outro modelo de Android (nova sessão); andando na ida e na volta (movimento = andando).

## 5. Checklist de campo

- [ ] APK da branch `apk-testes-ble` instalado; "Versão do app" anotada
- [ ] Bluetooth e localização ligados; permissão "Dispositivos por perto" e "Localização" concedidas
- [ ] Trena, etiquetas A e B, fita para marcar pontos no chão, celular carregado
- [ ] A e B cadastrados **um por vez**; os dois juntos com identidades diferentes (com um beacon só, a sessão coleta só ele)
- [ ] Andar, posição e altura de A e B preenchidos; potência/intervalo só se conhecidos
- [ ] Controle com beacons desligados feito (0 detecções esperadas)
- [ ] 30 s por ponto, 3 rodadas, ordem alternada; nova rodada anotada a cada mudança de montagem ou bateria
- [ ] Tela sempre ligada, app em primeiro plano durante a sessão; "Na fila" volta para 0 entre os pontos
- [ ] Espaço livre do app acima de 50 MB antes de começar
- [ ] Sessão finalizada; "Contagens seladas … conferido: sim" na revisão
- [ ] Backup ZIP exportado; SHA-256 anotado
- [ ] Cópia no **Drive privado autorizado** conferida ("Conferir um ZIP", escolhendo o arquivo pelo Drive)
- [ ] Segunda cópia em **computador ou mídia** conferida
- [ ] Linha da sessão copiada para a aba Sessões; CSVs acrescentados nas abas certas; conferência de contagem feita (seção 6.4)
- [ ] Só apagar a sessão do celular, desinstalar, limpar dados ou trocar de celular depois das duas cópias conferidas

## 6. Armazenamento, backup e restauração

### 6.1 Onde os dados ficam

- Cada anúncio de A ou B vai para uma **fila na memória** e é gravado no **banco do app** (IndexedDB, versão 2) em lotes curtos (a cada 0,25 s), com durabilidade "strict" (o banco só confirma depois de gravar em disco). A meta é confirmar em até 1 s; o atraso **medido** aparece na tela e fica selado na sessão (`gravacao_medida`: mediana, P95 e máximo).
- Amostras brutas só são **acrescentadas**: nunca são regravadas, deduplicadas ou suavizadas. RSSI ausente fica `null`, nunca 0. Reprocessamentos (decisões por janela) ficam num depósito separado, com a **versão da regra**.
- **Se a gravação falhar** (sem espaço, banco recusando): a coleta **pausa** com aviso, o que já foi gravado fica preservado, a fila continua na memória (nada é descartado) e uma **lacuna** é registrada. Libere espaço e toque em **Tentar gravar de novo**; a lacuna é fechada e a coleta volta. Não feche o app enquanto houver amostras na fila.
- **Ao finalizar**, a fila é drenada e as contagens são **seladas**: recebidas, gravadas e no banco. "conferido: sim" quer dizer que as três batem.
- Nada é apagado nem rotacionado sozinho. A atualização do APK (mesmo identificador e mesma chave de teste) mantém o banco e só **acrescenta** depósitos novos.
- **Desinstalar o app ou "Limpar dados" apaga todas as sessões do celular.** Antes disso, ou de trocar de celular, tenha pelo menos uma cópia do backup **fora do aparelho, conferida**.

### 6.2 Backup ZIP verificável

1. Revisão → **Exportar backup ZIP**. O app monta o pacote, confere o ZIP inteiro (manifesto, SHA-256 de cada arquivo, contagens, vínculos) e só então abre o seletor do Android. Nome único: `navi-ble-<sessão>-<pacote>.zip`; nada é sobrescrito.
2. Escolha o **Drive privado autorizado** pela equipe. O app reabre o arquivo salvo e compara o SHA-256: aparece "cópia salva em … reaberta e conferida".
3. **Salvar outra cópia deste backup** → computador ou mídia (pendrive, HD). É o **mesmo pacote** (mesmo SHA-256).
4. Anote ou copie o **SHA-256 do ZIP** (botão "Copiar SHA-256"). Ele é calculado fora do ZIP.
5. **Conferir as cópias:** em "3. Sessões neste celular", escolha de onde vem a cópia ("Google Drive" ou "Computador ou mídia") e use **Conferir um ZIP**, abrindo o arquivo **pelo Drive** (ou pelo pendrive). Se o SHA-256 bater com um backup gerado neste celular, a cópia passa a constar como conferida. A origem é a que você declara: o app não consegue saber sozinho se o upload do Drive terminou.

Estados de cada cópia: **backup gerado** (conferido no celular, ainda não verificado fora dele) → **cópia salva e conferida** (o arquivo do destino foi relido) → **cópia no Drive conferida** / **cópia no computador ou mídia conferida** (aberta de lá por "Conferir um ZIP"). Exportação cancelada ou cópia cujo SHA-256 não bate **não** conta. Dá para repetir quantas vezes quiser sem apagar o banco nem os backups anteriores. Também dá para exportar um **backup parcial** no meio da coleta.

### 6.3 Se o app fechar no meio da coleta

Ao reabrir, aparece **Sessão não finalizada** → **Recuperar … como interrompida**. A sessão é lacrada como **interrompida**: o ponto aberto termina no último registro gravado (marcado `interrompido`), e uma lacuna `app_fechou` registra que os anúncios ainda na fila no momento da queda **foram perdidos, em quantidade desconhecida** (a última contagem salva, de até 5 s antes, fica junto). O relógio monotônico não continua numa sessão interrompida: **Continuar coleta numa nova sessão ligada** abre uma sessão nova com `sessao_anterior` apontando para a interrompida.

### 6.4 Restaurar em outro celular (ou no mesmo)

1. Instale o APK de testes (seção 1) e ative o modo de testes (seção 2).
2. "3. Sessões neste celular" → **Importar backup (ZIP)** → escolha o ZIP (do Drive ou do pendrive).
3. O app confere **tudo antes de gravar**: tamanho, nomes dos arquivos, manifesto, esquema, campos, contagens, SHA-256 e vínculos. Qualquer problema: "Nada foi gravado".
4. A restauração é uma transação só: ou entra tudo, ou nada muda. Depois, o app relê do banco e compara o conteúdo bruto com o manifesto: "restaurada e conferida: N amostras… idêntico ao do pacote". A análise é refeita sobre o bruto restaurado e guardada à parte, com a versão da regra.
5. Importar o **mesmo** pacote de novo não duplica nada. Um pacote com o **mesmo ID de sessão e conteúdo diferente** é **recusado** com os dois SHA-256 na tela; nada é sobrescrito.
6. Pacotes do formato antigo (sem `manifesto.json`) abrem só para revisar; não são restaurados.
7. **Nunca restaure a partir da planilha.** Ela é cópia para análise.

### 6.5 Estrutura do ZIP

| Caminho | Conteúdo |
|---|---|
| `manifesto.json` | `sessao_id`, `pacote_id`, `formato`, `esquema`, `gerado_utc`, `estado` (`completa`, `interrompida` ou `em_andamento` = parcial), `versao_app`, `configuracao_experimento` (janela, linha de base, scan, gravação, regras com versão), `arquivos_obrigatorios`, `arquivos` (nome, bytes, SHA-256, linhas), `contagens`, `contagens_seladas`, `conteudo_bruto_sha256` |
| `canonico/sessao.json` | metadados, aparelho, app, scan, gravação, cadastro de A e B, rodadas, contagens seladas |
| `canonico/pontos.json` | pontos, travessias e chegadas, com a verdade de campo (inclui `beacon_referencia`) |
| `canonico/amostras.jsonl` | um anúncio por linha: `amostra_id` (AM000001…), `seq`, `id_rodada`, `id_ponto`, `id_beacon`, `mono_ms`, `utc_ms`, `rssi_dbm` (null se ausente), `potencia_1m_anunciada_dbm`, `tx_power_level_dbm`, `formato` |
| `canonico/eventos.json` | início e fim, pausas do scan, pausas e retomadas da gravação, erros, identidade ambígua |
| `canonico/lacunas.json` | períodos sem coleta ou sem gravação, com motivo e o que se sabe sobre perdas |
| `canonico/decisoes.json` | decisões por janela de cada regra (`atual-v1`, `sombra-v1:5s/5dB/2j`), com parâmetros |
| `analise/*.csv` | CSVs de análise (vírgula, decimal com ponto): os mesmos da versão anterior (pontos, amostras, janelas, eventos, beacons, rodadas, resumos, confusão entre andares, transições) |
| `planilha/*_sheets.csv` | as projeções da seção 6.6 |
| `LEIA-ME.txt` | explicação curta |

Os arquivos `canonico/` são a fonte oficial (todos os campos, precisão original). Os CSVs são projeções. `mono_ms` (e `tempo_ms`, `inicio_ms`, `fim_ms` na planilha) = milissegundos desde o início **desta** sessão, no relógio monotônico. Horários UTC em ISO 8601 com Z.

### 6.6 Planilha Google (cópia para análise)

Arquivos **sem cabeçalho**, UTF-8, separador **ponto e vírgula**, decimal com **vírgula**, IDs com prefixo (S…, PK…, R1, P001, P001-J1, AM000001). Textos que começariam com `=`, `+`, `-` ou `@` ganham um apóstrofo na frente para não virar fórmula (o original fica no ZIP). Colunas, nesta ordem:

| Arquivo → aba | Colunas |
|---|---|
| `pontos_sheets.csv` → **Pontos** | `sessao_id;ponto_id;rodada_id;cenario;andar_real;distancia_m;obstaculo;material;orientacao;movimento;inicio_ms;fim_ms;observacoes` |
| `decisoes_sheets.csv` → **Decisões** | `sessao_id;janela_id;ponto_id;inicio_ms;fim_ms;andar_real;andar_estimado;estado_sinal;beacons_ouvidos;candidato_beacon_id;versao_regra;motivo` |
| `amostras_sheets.csv` → **Amostras** (opcional) | `sessao_id;amostra_id;ponto_id;rodada_id;beacon_id;tempo_ms;rssi_dbm;tipo_anuncio` |
| **Copiar linha da sessão** → **Sessões** (tabulação) | `sessao_id, pacote_id, inicio_utc, fim_utc, estado_coleta, versao_app, dispositivo_teste, android, versao_esquema, qtd_pontos, qtd_amostras, qtd_janelas, sha256_zip, link_drive, segunda_copia_local, verificado_utc, observacoes` |

- `distancia_m` = distância 3D até o **beacon de referência** do ponto (campo novo no formulário; padrão A): a direta, se medida; senão √(horizontal² + vertical²); senão só a horizontal.
- `decisoes`: duas linhas por janela (regra `atual-v1` e linha de base `sombra-v1:…`). `estado_sinal` = `com_sinal`, `sem_sinal` (nada ouvido) ou `scan_pausado`; `andar_estimado` = andar, `indefinido` (ouviu, mas não decide) ou vazio (sem sinal ou pausado). "Sem sinal" e "indefinido" são coisas diferentes.
- Linha da sessão: `link_drive`, `segunda_copia_local` e `verificado_utc` ficam **em branco** para a equipe preencher depois de arquivar e conferir as cópias. `sha256_zip` é do **ZIP**, não dos CSVs.

**Como importar (cada arquivo uma vez só):** abra a aba certa → **Arquivo → Importar → Fazer upload** → escolha o CSV → **Local de importação: "Acrescentar à página atual"** → **Tipo de separador: Personalizado `;`** → deixe marcado "Converter texto em números, datas e fórmulas" (padrão; os textos perigosos já vêm protegidos pelo apóstrofo) → **Importar dados**. A planilha precisa estar com a localidade **Brasil** (Arquivo → Configurações) para ler a vírgula decimal. Confira na primeira importação fictícia se RSSI e distâncias viraram números e se nenhum apóstrofo apareceu onde não devia. Nunca escolha "Substituir página" nem importe o mesmo arquivo duas vezes. Na aba **Sessões**, clique na primeira linha vazia da coluna A e cole a linha copiada.

**Conferência de importação parcial:** na aba Sessões, numa coluna à direita, compare `qtd_amostras` com o que chegou: `=CONT.SE(Amostras!A:A; A2)` deve ser igual a `K2`; para pontos, `=CONT.SE(Pontos!A:A; A2)` igual a `J2`; para decisões, `=CONT.SE(Decisões!A:A; A2)` igual a `2*L2`. Diferente = importação parcial ou repetida: corrija antes de analisar (a fonte é sempre o ZIP).

## 7. Análise fora do app (depois da coleta)

O script só aceita backups que passam na conferência completa (os do formato antigo, sem manifesto, entram com aviso).

```bash
node ferramentas/ble/analisar.mjs pacote1.zip pacote2.zip --saida=analise-ble
# outras margens da linha de base em sombra (comparação exploratória sobre as mesmas janelas):
node ferramentas/ble/analisar.mjs pacote.zip --margens=3,5,8
# com uma planta por zonas (metros), para a simulação:
node ferramentas/ble/analisar.mjs pacote.zip --planta=planta.json
```

`planta.json`: `{ "ambiente": "<igual ao da sessão>", "beacons": [{ "id": "A", "andar": "1", "x": 0, "y": 0, "z": 2.4 }], "zonas": [{ "id": "Z1", "andar": "1", "x": 3, "y": 0, "z": 1.2 }] }`.

Saídas: `relatorio.json` (separado em **medido**, **ajustado** e **hipóteses**), `relatorio.md` e `simulacao.json`. O modelo `RSSI(d) = A − 10·n·log10(d / 1 m)` é ajustado por ambiente com as **medianas por ponto** (distância 3D quando há diferença de altura), validado reservando **rodadas inteiras** (ou pontos inteiros, se houver uma rodada só): MAE e P90 do erro absoluto em dB, e em metros nos pontos reservados. Pontos sem detecção ficam fora do ajuste (nunca viram RSSI zero). Com menos de 3 distâncias distintas: `amostra_insuficiente`. A simulação marca cada zona como coberta por medição, extrapolada ou **sem evidência** e lista os próximos pontos físicos para medir; **não** autoriza publicar rotas nem confirmar andar.

## 8. O que foi testado e o que exige hardware

| Testado no código (Playwright, dados fictícios) | Exige o celular e os beacons |
|---|---|
| A e B independentes e simultâneos; anúncios de terceiros ignorados | Se o Android entrega todos os anúncios em baixa latência no seu modelo (taxa real) |
| Janelas vazias, empate, sinal intermitente ou antigo, pausa do scan, controle sem sinal | Se a tela sempre ligada e o scan contínuo se mantêm por 30+ min |
| Identidade igual em A e B (bloqueio) e mesma identidade de dois rádios | Identidade real de A e B e se o beacon troca de endereço |
| Permissão negada, Bluetooth desligado, app em segundo plano | Diálogos reais de permissão no Android 12+ e no 11 ou anterior |
| Coleta com o navegador **sem internet** | Coleta com o celular em modo avião + Bluetooth ligado |
| **Processo morto à força** (falha do renderizador, sem `pagehide`): o gravado sobrevive, sessão recuperada como interrompida, lacuna, sessão nova ligada | Fechar o app à força pelo Android (Configurações → Forçar parada) e reiniciar o celular no meio de um ponto |
| **Espaço insuficiente** (erro de cota simulado): pausa com aviso, nada descartado, retomada, contagens batendo | Celular realmente cheio |
| Fila cheia vira pausa, não descarte; contadores recebidas × gravadas; atraso medido | Atraso real de gravação e taxa sustentada no aparelho |
| Exportação cancelada, cópia que não confere, segunda cópia do mesmo pacote, conferir pelo "Drive" (arquivo escolhido) | O seletor real com **Drive**, pasta local e pendrive; a releitura vinda do Drive |
| ZIP truncado, adulterado (CRC refeito), vazio, nomes perigosos, arquivos extras, comprimido, contagens erradas, vínculos quebrados | — |
| Restauração numa instalação vazia, contagens e RSSI iguais antes e depois, reimportação sem duplicar, conflito de ID recusado | Restaurar num **segundo celular** de verdade |
| Banco da versão anterior (852d390) com dados migrando para a versão 2 | Instalar o APK novo **por cima** do 852d390 com a sessão de hoje no celular |
| CSVs da planilha: colunas exatas, sem cabeçalho, `;`, decimal com vírgula, proteção contra fórmula, linha da sessão com 17 colunas | Importar de verdade na planilha Google com uma sessão fictícia (seção 6.6) |
| Plugin nativo e MainActivity compilam (javac contra esqueletos das APIs) | Compilação real no GitHub Actions e o plugin funcionando no aparelho |
| Navegação existente: suíte inteira do site continua verde | Navegação do app depois de instalar o APK novo |

**Roteiro de teste no aparelho (antes do campo):** (1) instalar por cima do 852d390 e conferir que a sessão de hoje continua lá; (2) sessão curta, Forçar parada no meio de um ponto, reabrir, recuperar, continuar numa sessão ligada; (3) exportar backup para o Drive e para o computador, conferir as duas cópias pelo app; (4) num segundo celular (ou depois de "Limpar dados" num celular sem sessão importante), importar o ZIP e comparar as contagens e o SHA-256 com o original; (5) importar uma sessão **fictícia** na planilha Google e fazer a conferência de contagem. Anote o que passou e o que não passou.

## 9. Limitações desta versão

- O horário de cada amostra é o de **chegada ao app**: o plugin não repassa o horário do rádio (`timestampNanos`).
- Só **iBeacon** é registrado. Conectável, legado/estendido e PHY não são expostos (`nao_disponivel`).
- O endereço do rádio (MAC) **não é gravado**; ele só é usado na memória para detectar identidade ambígua. As telas "Procurar beacons" e "Diagnóstico de outros formatos" mostram aparelhos por perto na tela, sem gravar nada.
- Sem serviço em primeiro plano: com o app em segundo plano ou a tela apagada, o scan **pausa** (fica nos eventos e as janelas afetadas saem das porcentagens).
- Numa queda abrupta, os anúncios ainda na fila (normalmente menos de 0,25 s, no máximo o que estava esperando gravação) são perdidos e **não** podem ser recuperados; a lacuna registra isso como quantidade desconhecida. Anúncios que o rádio nunca entregou ao app não existem nos dados.
- O app não consegue confirmar sozinho que um upload do Drive terminou: a cópia do Drive conta como conferida quando é reaberta **pelo Drive** em "Conferir um ZIP", e a conferência definitiva é a equipe preencher `verificado_utc` na planilha.
- Dois beacons calibram um piloto e comparam hipóteses; **não** validam cobertura do prédio inteiro, interferência de muitos beacons nem localização 2D confiável.
