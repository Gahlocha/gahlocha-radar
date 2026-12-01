# Gahlocha Radar

Plataforma multiusuário de monitoramento de preços de acessórios de airsoft e paintball (proteção, máscaras e lentes, transporte HPA, vestuário, luvas, mochilas, personalizações decorativas e filmagem).

- **Frontend:** HTML/CSS/JS puro (sem build) em `docs/`, hospedado no **GitHub Pages**.
- **Backend:** **Google Apps Script** (`backend/`) publicado como App da Web.
- **Banco de dados:** **Google Sheets** (uma aba por entidade).
- **Custo:** zero (cotas gratuitas do Google e GitHub).

> Escopo: o sistema rejeita automaticamente armas, réplicas e componentes funcionais (lista de termos editável no painel).

---

## 1. Arquitetura

```
Celular / navegador ──HTTPS──► GitHub Pages (docs/)          ← arquivos estáticos públicos, sem segredos
        │
        └─ POST JSON (text/plain) ─► Apps Script Web App (backend/*.gs)
                                        ├─ autenticação, sessões, permissões
                                        ├─ regras de negócio (histórico, quedas, relatórios)
                                        └─► Google Sheets (abas = tabelas)
Automação diária (ChatGPT, 9h) ─POST + INGEST_KEY─► mesma API (ingest / catalog.export / report.text)
Gatilhos do Apps Script: 9h API oficial do Mercado Livre · 10h relatório consolidado + e-mails
```

| Pasta | Conteúdo |
|---|---|
| `docs/` | Frontend (GitHub Pages). `js/views/` telas, `js/components.js` cards e modal de produto, `js/config.js` URL da API |
| `backend/` | `Api.gs` rotas · `Auth.gs` login/sessões · `Security.gs` PBKDF2, validação · `Db.gs` acesso à planilha · `Catalog.gs` · `Prefs.gs` · `Admin.gs` · `Ingest.gs` · `Report.gs` · `Integrations.gs` · `Setup.gs` (instalação e migração) |
| `automation/` | `openapi.yaml` (Action do GPT) e prompt da pesquisa diária |
| `tools/` | Emulador do Apps Script em Node e servidor local |
| `tests/` | Testes de backend, frontend e ponta a ponta (Playwright) |

### Abas da planilha (entidades)

`Produtos`, `Historico`, `Lojas`, `Categorias`, `Marcas`, `Usuarios`, `Sessoes`, `Favoritos`, `Preferencias`, `Solicitacoes`, `Alertas`, `Logs`, `Pesquisas` (execuções), `Relatorios`, `Config`.

- Cada linha do **Histórico** é um intervalo de preço/disponibilidade constante (`checkedAt` → `lastSeenAt`, `checks` = nº de consultas). Assim o histórico fica completo sem estourar o limite de células do Sheets.
- **Queda comprovada** (`dropPct`) só existe quando o preço anterior foi registrado pelo próprio Radar. **Desconto anunciado** (`announcedDiscountPct`) vem do preço "de" da loja. A interface mostra os dois de forma diferente.
- Nenhuma rotina apaga linhas: registros são arquivados (`archived`, `merged`).

### Segurança

- Senhas: **PBKDF2-HMAC-SHA256**, salt aleatório de 16 bytes, 10.000 iterações (configurável). Verificado contra a implementação de referência do Node nos testes.
- Sessões: token aleatório de 256 bits; a planilha guarda apenas o **SHA-256** do token. Expiração configurável (padrão 7 dias), revogação no logout, no bloqueio e na troca/redefinição de senha.
- Tentativas excessivas: bloqueio de 15 min após 5 erros, mais limites por usuário e globais (CacheService).
- Autorização validada no backend em toda chamada (papéis `user`, `curator`, `admin`). Troca de senha obrigatória no primeiro acesso do admin.
- Proteção contra injeção de fórmulas na planilha e no CSV exportado; todo texto entra no DOM via `textContent`; CSP restritiva; links só `http/https`.
- Segredos ficam nas **Propriedades do Script**, nunca no repositório.
- **Proteção da conta Google:** o script é vinculado à planilha e marcado `@OnlyCurrentDoc`. Ele pede só três permissões: acessar **apenas esta planilha** (`spreadsheets.currentonly`), fazer requisições externas (cotação e API do Mercado Livre) e criar os gatilhos diários. Ele **não** tem acesso ao Gmail, ao Drive, aos contatos nem às outras planilhas. O envio de e-mail vem desligado e só funciona se você acrescentar o escopo `script.send_mail` de propósito.

> Limitação do Apps Script: não há IP do cliente, então os limites de tentativa são por usuário e globais. O token fica no `localStorage` ("manter conectado") ou `sessionStorage`; a CSP e a ausência de `innerHTML` com dados reduzem o risco de XSS.

---

## 2. Implantação (uma vez)

### 2.1 Backend (Apps Script)

1. Abra a planilha atual → **Extensões → Apps Script** (script vinculado; os dados existentes são preservados).
2. Crie os arquivos de `backend/` com os mesmos nomes (`Api.gs`, `Auth.gs`, …) e cole o conteúdo. Em **Configurações do projeto**, marque "Mostrar appsscript.json" e substitua pelo arquivo do repositório.
   *Alternativa:* `npm i -g @google/clasp`, `clasp login`, `clasp clone <scriptId> --rootDir backend` e depois `clasp push`.
3. **Configurações do projeto → Propriedades do script**, adicione:

   | Propriedade | Valor |
   |---|---|
   | `BOOTSTRAP_ADMIN_USER` | seu usuário de administrador |
   | `BOOTSTRAP_ADMIN_PASSWORD` | senha inicial (≥ 8, letras e números) — é apagada após o setup |
   | `INGEST_KEY` | chave longa aleatória (≥ 24 caracteres) para a automação |
   | `ML_ACCESS_TOKEN` | *(opcional)* token oficial da API do Mercado Livre |

4. No editor, selecione a função **`setup`** e clique em **Executar**. Autorize os escopos. O log mostra: abas criadas, abas antigas renomeadas para "(legado)" se houver conflito de nome, administrador criado, resultado da migração e gatilhos instalados.
5. **Implantar → Nova implantação → App da Web**: executar como **você**, acesso **Qualquer pessoa**. Copie a URL terminada em `/exec`.
   > "Qualquer pessoa" é necessário para o site chamar a API; a proteção é feita pelo login no backend.

### 2.2 Frontend (GitHub Pages)

1. Crie o repositório **`gahlocha-radar`** no GitHub e envie este projeto.
2. Edite `docs/js/config.js` e cole a URL `/exec` em `PROD_API_URL`.
3. **Settings → Pages → Build and deployment:** *Deploy from a branch*, branch `main`, pasta **`/docs`**.
4. Acesse `https://SEU-USUARIO.github.io/gahlocha-radar/`, entre com o admin, troque a senha e, em **Admin → Alertas e config.**, ajuste o **Link permanente do Radar**.

### 2.3 Automação diária (ChatGPT → aba Fila_Automacao)

O ChatGPT, pelo conector do Google Drive, **acrescenta lotes** na aba `Fila_Automacao`. Um gatilho do Apps Script processa a fila **a cada 5 minutos** (`aq_processTrigger`, instalado pelo `setup()`), reaproveitando a mesma ingestão: validação de escopo, deduplicação, conversão de moeda e histórico.

- Contrato: `automation/queue-schema.json`. Instruções para o ChatGPT: `automation/gpt-instrucoes.md`.
- Status por lote: `pending → processing → completed | error`, com resultado e motivos de rejeição na coluna `result`.
- Idempotência: um batchId repetido é ignorado; reprocessar não duplica observações (a data da observação é determinística).
- Recuperação: um lote em `processing` há mais de 15 minutos é retomado automaticamente.
- Concorrência: `tryLock` garante uma única execução por vez; as escritas na fila tocam só as colunas do Radar.
- `finalize` = TRUE no último lote gera o relatório depois que todos os lotes anteriores terminarem.
- Painel: **Admin → Automação** (saúde da integração, pendentes, erros, totais, motivos, "Processar agora", "Reprocessar lotes com erro").

> Privacidade: o conector do ChatGPT enxerga a planilha inteira, porque o Google não restringe acesso por aba. As senhas estão em PBKDF2 e os tokens de sessão só como hash, então nada ali permite entrar no Radar diretamente. Mesmo assim, as instruções proíbem ler as abas de usuários, e uma senha forte é essencial.

#### Alternativa: GPT com Action

Veja `automation/prompt-automacao-diaria.md`. Dois modos:
- **GPT com Action** (`automation/openapi.yaml`): a tarefa das 9h chama `catalog.export`, pesquisa e envia `ingest` com `finalize: true` (gera o relatório na hora).
- **Colar pelo celular:** a automação entrega um JSON e você cola em **Admin → Importar/Exportar**.

Tarefas agendadas do ChatGPT não chamam APIs externas sozinhas; por isso o Modo A usa um GPT personalizado com Action. Teste a Action antes de agendar: o Apps Script responde com um redirecionamento, que a maioria dos clientes segue sem problema.

O gatilho das 10h (configurável) gera o relatório consolidado, marca os alertas de preço atingidos e envia e-mails se habilitado.

---

## 3. Migração dos dados existentes

`setup()` (ou **Admin → Importar/Exportar → Migrar planilha antiga**) lê as abas que não pertencem ao esquema, reconhece cabeçalhos comuns (Produto/Nome, Marca, Modelo, Categoria, Loja, Preço, Preço anterior, Link, Foto, Data, Disponibilidade, Frete, Observações; formatos `R$ 1.234,56` aceitos) e copia para `Produtos`/`Historico` em ordem de data.

- As abas originais **não são alteradas nem apagadas**.
- Abas com o mesmo nome de uma entidade (ex.: "Produtos" antiga) são **renomeadas** para "Produtos (legado)" e migradas.
- É idempotente: a última linha migrada de cada aba fica em `LEGACY_DONE:<aba>`.
- Itens sem categoria reconhecida entram como **Revisar**; itens fora do escopo entram como **Arquivado** (nada se perde).

*Observação:* a planilha atual é privada e não pôde ser lida durante o desenvolvimento. Se os cabeçalhos dela tiverem nomes muito diferentes, acrescente-os em `LEGACY_COLS` (`backend/Setup.gs`).

---

## 4. Operação pelo celular (sem editar código)

| Tarefa | Onde |
|---|---|
| Aprovar, bloquear e desbloquear usuários, alterar permissões | Admin → Usuários |
| Redefinir senha de alguém | Admin → Usuários → **Código de senha** (o usuário usa "Recuperar" no login) |
| Analisar pedidos de "+ Novo produto" | Admin → Solicitações |
| Editar, arquivar produtos, lançar preço conferido | Admin → Produtos |
| Categorias, marcas e lojas | Admin → Categorias / Marcas / Lojas |
| Corrigir duplicidades (sem perder histórico) | Admin → Duplicidades |
| Acompanhar a automação, processar ou reprocessar lotes | Admin → Automação |
| Aprovar lojas sugeridas pelos usuários | Admin → Lojas sugeridas |
| Ver execuções e rejeições da automação | Admin → Pesquisas |
| Auditoria | Admin → Logs |
| Relatório, prioridade de desconto, sessão, termos bloqueados | Admin → Alertas e config. |
| Backup e importação | Admin → Importar/Exportar (CSV/JSON, sem hashes) |

Usuários podem **adicionar produtos colando links** (vários de uma vez; o nome provisório vem do link e o ChatGPT completa nome, preço, foto e outras lojas), **enviar foto do produto pelo celular** (reduzida no aparelho e guardada na planilha), **cadastrar lojas na hora** (inclusive lojas físicas com cidade/UF, filtráveis no catálogo e em Lojas) e **compartilhar produtos** por link (`#/produto/<id>`). As aprovações de produtos e lojas podem ser religadas em Admin → Alertas e config.

Usuários também podem **sugerir lojas** (menu Lojas) e pedir **"Atualizar meus produtos"** uma vez por dia (Mercado Livre na hora; demais lojas nas rodadas do ChatGPT).

Papéis: **Usuário** (catálogo, favoritos, alertas, solicitações, sugestões de lojas) · **Curador** (+ solicitações, produtos, duplicidades, pesquisas) · **Administrador** (tudo).

---

## 5. Desenvolvimento e testes

```bash
npm run dev          # http://localhost:8080 com dados de DEMONSTRAÇÃO (apenas local)
npm test             # 39 testes: backend no emulador do Apps Script + funções do frontend
npm run e2e          # interface no Chrome (celular e desktop); requer `npm run dev` rodando
                     # ex.: python3 tests/e2e.py --chrome /usr/bin/google-chrome
```

Logins de demonstração locais: `admin / Admin12345`, `curador / Senha12345`, `joao / Senha12345`.

Cobertura dos testes: login/logout, expiração de sessão, bloqueio por tentativas, cadastro → aprovação → bloqueio, permissões por papel, redefinição de senha, ingestão (histórico, queda comprovada, estoque, menor preço, deduplicação por link, moeda estrangeira, escopo), filtros/ordenação/paginação, favoritos e exclusões individuais, solicitações, comparação entre lojas, mesclagem de duplicidades, relatório sem repetição e com preferências, migração não destrutiva, injeção de fórmulas, exportação sem segredos, integração Mercado Livre e responsividade (sem rolagem horizontal em 390 px). Capturas em `tests/screenshots/`.

## 6. Manutenção

- **Atualizar o backend em produção (mantendo a URL):** `npm run build` gera `backend/dist/Radar.gs`. Cole esse arquivo no `Código.gs` do Apps Script, salve, execute `setup()` uma vez (ele instala ou atualiza os gatilhos sem duplicar) e, em **Implantar → Gerenciar implantações → editar → Nova versão**, publique. Ou: cole os arquivos (ou `clasp push`) e, em **Implantar → Gerenciar implantações**, edite a implantação existente → *Nova versão*. A URL continua a mesma. Ao mudar `APP.VERSION`, as novas colunas são criadas automaticamente na primeira chamada.
- **Atualizar o frontend:** rode `npm run stamp -- <versão>` (carimba a versão nos imports para o celular não usar arquivos antigos do cache) e faça commit em `docs/`. O Pages publica em ~1 minuto.
- **Login lento?** Reduza `pbkdf2Iterations` (mínimo 5.000) em Admin → Alertas e config.
- **Crescimento:** o Sheets aguenta dezenas de milhares de produtos com histórico em intervalos. Se precisar de mais, a camada `Db.gs` isola o acesso e pode ser trocada (ex.: Firestore/Supabase) sem mudar o frontend.
- **Backup:** Admin → Importar/Exportar, ou *Arquivo → Fazer uma cópia* da planilha.
