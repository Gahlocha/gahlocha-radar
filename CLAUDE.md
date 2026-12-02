# Gahlocha Radar — guia rápido para o Claude

Radar de preços de acessórios de airsoft/paintball (proteção, máscaras, HPA, vestuário etc.). Multiusuário, custo zero.
Detalhes completos no `README.md`: leia só a seção necessária, não o arquivo todo.

## Stack
- **Frontend:** `docs/` — HTML/CSS/JS puro com módulos ES, sem build. Publicado pelo GitHub Pages (branch `main`, pasta `/docs`).
- **Backend:** `backend/*.gs` — Google Apps Script (App da Web). Produção recebe o arquivo único `backend/dist/Radar.gs`.
- **Banco:** Google Sheets, uma aba por entidade (`Produtos`, `Historico`, `Lojas`, `Usuarios`, `Sessoes`, `Fila_Automacao`, `Config`…).
- **Automação:** ChatGPT grava lotes na aba `Fila_Automacao`; gatilho processa a cada 5 min (`backend/Queue.gs`). Contratos em `automation/`.

## Mapa do código
| Onde | O quê |
|---|---|
| `backend/Api.gs` | roteamento das ações (POST JSON como text/plain) |
| `backend/Auth.gs`, `Security.gs` | login, sessões (hash SHA-256), PBKDF2, validação |
| `backend/Db.gs` | única camada de acesso à planilha |
| `backend/Ingest.gs`, `Queue.gs`, `Refresh.gs` | ingestão de preços, fila da automação, atualização Mercado Livre |
| `backend/Catalog.gs`, `Stores.gs`, `Prefs.gs`, `Report.gs`, `Admin.gs` | regras de negócio |
| `backend/Config.gs` | `APP.VERSION` do backend (mudar cria colunas novas sozinho) |
| `backend/Setup.gs` | `setup()`: abas, gatilhos, migração (`LEGACY_COLS`) |
| `docs/js/app.js` | roteador hash (`#/produto/<id>` etc.) |
| `docs/js/views/*.js` | telas: dashboard, catalog, stores, user, auth, admin |
| `docs/js/components.js` | cards e modal de produto |
| `docs/js/config.js` | `PROD_API_URL` (público, sem segredos) |
| `tools/` | emulador do Apps Script em Node, dev server, build, stamp |

## Comandos
```bash
npm test                     # 40 testes (backend no emulador + frontend) — rodar antes de commitar
npm run dev                  # http://localhost:8080 com dados demo (admin / Admin12345)
npm run build                # gera backend/dist/Radar.gs
npm run stamp -- 1.4.6       # carimba ?v= nos imports e no index.html (cache do celular)
```

## Regras do projeto
- **Mudou o frontend?** Rode `npm run stamp -- <nova versão>` (atual: 1.4.5) antes do commit.
- **Mudou o backend?** Rode `npm run build` e faça commit de `backend/dist/Radar.gs` junto. O deploy no Apps Script é manual (colar + Nova versão), então avise o usuário.
- Segurança: texto entra no DOM só via `textContent` (nunca `innerHTML` com dados); CSP restrita em `docs/index.html`; links só http/https; proteger contra injeção de fórmulas na planilha/CSV.
- Segredos só nas Propriedades do Script, nunca no repositório.
- Nada apaga linhas da planilha: arquivar (`archived`, `merged`).
- Escopo: rejeitar armas, réplicas e peças funcionais (lista de termos editável).
- "Queda comprovada" (`dropPct`) ≠ "desconto anunciado" (`announcedDiscountPct`); manter os dois separados.
- Interface e mensagens em português do Brasil; precisa funcionar bem no celular (sem rolagem horizontal em 390 px).
- O dono trabalha direto no GitHub e pelo celular: respostas curtas, commits pequenos com mensagem em português.
