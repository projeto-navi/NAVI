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
| **Situação** | Bluetooth, localização, permissão, scan e gravação. Erros aparecem aqui com o botão para resolver ("Pedir permissão", "Ligar o Bluetooth", "Ligar a localização"). Mostra quantos anúncios de A/B chegaram, quantos iBeacons de terceiros foram ignorados (não gravados) e erros. |
| **1. Cadastrar A e B** | Ligue **um beacon por vez**, toque em **Procurar beacons** e escolha **Usar como A** ou **Usar como B**. Preencha andar, posição, altura, modelo, potência e intervalo configurados (só se souber) e bateria. **Salvar dados de A e B.** |
| **2. Sessão de coleta** | Ambiente, observações e montagem inicial → **Iniciar sessão**. A tela fica sempre ligada e um único scan contínuo roda até finalizar. |
| **Ponto** | Preencha a verdade de campo (cenário, rótulo, beacons ligados, andar real, distâncias medidas com trena, altura, obstáculo, orientação, posição do celular, movimento) e toque em **Marcar início do ponto**. Para encerrar: **Encerrar ponto** (ou marque o próximo). A duração real é gravada sozinha. |
| **Travessia** | **Marcar início da travessia** (preencha andar de origem e de destino), suba/desça e, ao pisar no andar de destino, **Marcar chegada ao andar**. Depois encerre. |
| **Nova rodada** | Antes de repetir um conjunto (reposicionando), anote mudanças de montagem ou bateria e toque em **Nova rodada**. |
| **Ao vivo** | Cartões de A e B: último RSSI, há quanto tempo, amostras e mediana dos últimos 5 s; tempo do ponto e amostras por beacon. Aviso "Poucas amostras" quando o tempo planejado passou e há menos de 10 amostras de um beacon ligado: prolongue. |
| **Finalizar sessão** | Abre a **Revisão**: tabela por ponto e beacon, detecção com beacon desligado (controle), andares. |
| **Exportar** | **Exportar pacote completo (ZIP)**: o Android pergunta onde salvar; o app reabre o arquivo e mostra "reaberto e conferido" (SHA-256 igual). Faça **pelo menos duas cópias independentes** (ex.: Drive e computador). Os botões **CSV para planilha** salvam cada CSV avulso. |
| **3. Sessões neste celular** | Revisar/exportar de novo, **Retomar** (se o app fechou no meio) e **Apagar** (só depois de conferir as cópias). **Abrir um pacote exportado** reabre um ZIP para revisão. |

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
- [ ] Tela sempre ligada, app em primeiro plano durante a sessão
- [ ] Sessão finalizada, revisão conferida
- [ ] ZIP exportado **duas vezes** em destinos diferentes, ambos "reaberto e conferido"
- [ ] Só apagar a sessão do celular depois de abrir uma cópia em outro aparelho

## 6. Arquivos exportados (pacote ZIP)

UTF-8, vírgula como separador, ponto como decimal; os IDs (`id_sessao`, `id_rodada`, `id_ponto`, `id_janela`, `id_beacon`) ligam os arquivos. Para a planilha: Google Planilhas → Arquivo → Importar → separador vírgula.

| Arquivo | Uma linha por | Colunas principais (unidades) |
|---|---|---|
| `dados.json` | sessão inteira (bruta) | é o que o app reabre na revisão |
| `sessao.json` | — | aparelho (fabricante, modelo, Android, SDK, target SDK), versão do app, configuração do scan, parâmetros da análise |
| `beacons.csv` | beacon | `identidade` (formato:UUID:major:minor), `potencia_1m_anunciada_dbm`, `tx_power_level_dbm`, `andar`, `posicao`, `altura_m`, `potencia_configurada`, `intervalo_anuncio_ms`, `bateria` |
| `rodadas.csv` | rodada | início (UTC e `mono_ms`), observações de montagem e bateria |
| `pontos.csv` | ponto, travessia ou chegada | tipo, cenário, rótulo, início e fim (UTC e `mono_ms`), `duracao_planejada_s`, `duracao_real_s`, `beacons_ligados`, `andar_real`, origem/destino, `dist_horizontal/vertical/direta_<a|b>_m`, `altura_celular_m`, obstáculo, material, `espessura_cm`, orientação, posição, movimento, `interrompido_app_fechou` |
| `amostras.csv` | anúncio recebido de A ou B (antes de qualquer filtro) | `utc`, `mono_ms`, `segmento`, `rssi_dbm` (recebido), `potencia_1m_anunciada_dbm`, `tx_power_level_dbm`, `formato`, `usada_pela_regra_atual`, `rssi_filtrado_regra_atual_dbm`, `distancia_estimada_regra_atual_m` |
| `janelas.csv` | janela de 5 s de um ponto (inclusive vazias) | `parcial`, `situacao` (valida / scan_pausado), `n_a`, `n_b`, `mediana_a_dbm`, `mediana_b_dbm`, `ouvidos`, `regra_atual_*`, `sombra_*` |
| `eventos.csv` | evento | início/fim, pausas e retomadas do scan, erros, identidade ambígua, exportações |
| `resumo_pontos.csv` | ponto × beacon | `n_amostras`, `amostras_por_s`, mediana, P10, P90, IIQ (dBm/dB), `tempo_ate_primeira_deteccao_s`, `maior_intervalo_sem_anuncio_s`, `pct_janelas_com_deteccao`, `deteccao_com_beacon_desligado` |
| `resumo_cenarios.csv` | cenário × rótulo × beacon | variação entre pontos e rodadas |
| `confusao_andares.csv` | regra × cenário × andar real | acerto, andar errado, indefinido, sem sinal (e %), `% ambos audíveis`, `% outro andar mais forte quando ambos` |
| `transicoes.csv` | travessia × regra | decisões no destino antes da chegada marcada, `tempo_ate_confirmar_destino_s`, trocas de decisão |

Definições: janelas de **5 s** a partir do início de cada ponto; a última pode ser parcial e fica fora das porcentagens; janelas que cruzam uma pausa do scan ficam fora das porcentagens. Percentis por interpolação linear (tipo 7). "% de janelas com detecção" **não** é perda de pacotes (não se sabe quantos anúncios foram enviados). Três potências que não se confundem: **RSSI recebido** (`rssi_dbm`), **referência a 1 m gravada no pacote** (`potencia_1m_anunciada_dbm`) e **potência configurada** no beacon (informada pelo operador).

Decisões: **regra atual** = "perto de" do app (`js/beacons.js`), refeita sobre o bruto com o mesmo corte de 0,5 s da navegação e avaliada no fim de cada janela. **Não existe regra de andar no app**: o andar vem de onde o beacon escolhido foi instalado. **Linha de base (sombra)** = maior mediana de RSSI na janela móvel de 5 s; empate abaixo de 5 dB entre andares = indefinido; andar confirmado só após 2 janelas seguidas. Esses parâmetros são **hipóteses iniciais, não calibradas**; nada disso comanda a navegação.

## 7. Análise fora do app (depois da coleta)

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
| Janelas vazias, empate, sinal intermitente ou antigo, pausa do scan | Se a tela sempre ligada e o scan contínuo se mantêm por 30+ min |
| Identidade igual em A e B (bloqueio) e mesma identidade de dois rádios | Identidade real de A e B e se o beacon troca de endereço |
| Permissão negada, Bluetooth desligado, app em segundo plano | Diálogos reais de permissão no Android 12+ e no 11 ou anterior |
| Exportação conferida (SHA-256), CSV avulso, ZIP reimportável, sessão retomada após fechar | O seletor de arquivos real com Drive, pasta local e pendrive |
| Plugin nativo e MainActivity compilam (javac contra esqueletos das APIs) | Compilação real no GitHub Actions e o plugin funcionando no aparelho |
| Navegação existente: suíte inteira do site continua verde | Navegação do app depois de instalar o APK novo |

## 9. Limitações desta versão

- O horário de cada amostra é o de **chegada ao app**: o plugin não repassa o horário do rádio (`timestampNanos`).
- Só **iBeacon** é registrado. Conectável, legado/estendido e PHY não são expostos (`nao_disponivel`).
- O endereço do rádio (MAC) **não é gravado**; ele só é usado na memória para detectar identidade ambígua.
- Sem serviço em primeiro plano: com o app em segundo plano ou a tela apagada, o scan **pausa** (fica em `eventos.csv` e as janelas afetadas saem das porcentagens).
- Se o app fechar, perde-se no máximo ~1 s de amostras (gravação em lotes). Ao retomar, o relógio monotônico do novo trecho é calculado a partir do UTC (`segmento` > 1) e o ponto que estava aberto é marcado como interrompido.
- Dois beacons calibram um piloto e comparam hipóteses; **não** validam cobertura do prédio inteiro, interferência de muitos beacons nem localização 2D confiável.
