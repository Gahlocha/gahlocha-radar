import { h, clear, icon, form, toast, modal, money, dateTime, ago, spinner, empty, confirmBox, debounce } from '../util.js?v=1.4.5';
import { api } from '../api.js?v=1.4.5';
import { state } from '../state.js?v=1.4.5';
import { productImage } from '../components.js?v=1.4.5';
import { parseCsv, toCsv } from '../csv.js?v=1.4.5';

const TABS = [
  ['usuarios', 'Usuários', 'admin', usersTab],
  ['automacao', 'Automação', 'admin', automationTab],
  ['solicitacoes', 'Solicitações', 'curator', requestsTab],
  ['lojas-sugeridas', 'Lojas sugeridas', 'curator', storeSuggestionsTab],
  ['produtos', 'Produtos', 'curator', productsTab],
  ['categorias', 'Categorias', 'admin', (el) => entityTab(el, 'Categorias')],
  ['marcas', 'Marcas', 'admin', (el) => entityTab(el, 'Marcas')],
  ['lojas', 'Lojas', 'admin', (el) => entityTab(el, 'Lojas')],
  ['duplicidades', 'Duplicidades', 'curator', duplicatesTab],
  ['pesquisas', 'Pesquisas', 'curator', runsTab],
  ['logs', 'Logs', 'admin', logsTab],
  ['config', 'Alertas e config.', 'admin', configTab],
  ['dados', 'Importar/Exportar', 'admin', dataTab]
];

export async function adminView(root, { params = {} } = {}) {
  const tabs = TABS.filter((t) => state.isRole(t[2]));
  const current = tabs.find((t) => t[0] === params.tab) || tabs[0];
  const body = h('div', { class: 'admin-body' });
  clear(root,
    h('header', { class: 'page-head' }, h('h1', {}, 'Painel administrativo')),
    h('nav', { class: 'chips scroll admin-tabs', 'aria-label': 'Seções do painel' },
      tabs.map(([k, l]) => h('a', { class: 'chip-btn' + (k === current[0] ? ' active' : ''), href: `#/admin?tab=${k}` }, l))),
    body);
  clear(body, spinner());
  try { await current[3](body); } catch (e) { clear(body, empty(e.message)); }
}

const statusLabel = { pending: 'Pendente', active: 'Ativo', blocked: 'Bloqueado', approved: 'Aprovada', rejected: 'Recusada', watching: 'Aguardando preço', archived: 'Arquivado', merged: 'Mesclado', review: 'Revisar' };
const pill = (s) => h('span', { class: `status status-${s}` }, statusLabel[s] || s);

/* ---------- Usuários ---------- */
async function usersTab(el) {
  const users = await api('admin.users');
  const row = (u) => {
    const role = h('select', { class: 'select sm', 'aria-label': 'Permissão', disabled: u.id === state.user.id },
      [['user', 'Usuário'], ['curator', 'Curador'], ['admin', 'Administrador']].map(([v, l]) => h('option', { value: v, selected: u.role === v }, l)));
    role.addEventListener('change', async () => { try { await api('admin.userUpdate', { id: u.id, role: role.value }); toast('Permissão atualizada', 'ok'); } catch (e) { toast(e.message, 'error'); role.value = u.role; } });
    const act = (label, status, cls) => h('button', { class: `btn btn-sm ${cls || ''}`, onclick: async () => {
      if (status === 'blocked' && !(await confirmBox(`Bloquear ${u.username}? As sessões dele serão encerradas.`, { danger: true, okLabel: 'Bloquear' }))) return;
      await api('admin.userUpdate', { id: u.id, status }); toast('Usuário atualizado', 'ok'); usersTab(el);
    } }, label);
    return h('li', { class: 'list-item wrap' },
      h('div', { class: 'grow' }, h('strong', {}, u.name || u.username), ' ', pill(u.status),
        h('div', { class: 'muted small' }, `@${u.username}`, u.email ? ` · ${u.email}` : '', ` · criado ${dateTime(u.createdAt)}`, u.lastLoginAt ? ` · último acesso ${ago(u.lastLoginAt)}` : '')),
      h('div', { class: 'row-actions' }, role,
        u.status === 'pending' ? act('Aprovar', 'active', 'btn-primary') : null,
        u.status === 'blocked' ? act('Desbloquear', 'active') : null,
        u.status !== 'blocked' && u.id !== state.user.id ? act(u.status === 'pending' ? 'Recusar' : 'Bloquear', 'blocked', 'btn-danger') : null,
        u.status === 'active' ? h('button', { class: 'btn btn-sm', onclick: async () => {
          const r = await api('admin.resetCode', { id: u.id });
          modal('Código de redefinição', h('div', {}, h('p', {}, `Envie este código para @${r.username}. Ele vale ${r.expiresMinutes} minutos e só pode ser usado uma vez:`),
            h('p', { class: 'code-box' }, r.code), h('p', { class: 'muted small' }, 'O usuário deve abrir “Recuperar” na tela de login.')));
        } }, 'Código de senha') : null));
  };
  const pending = users.filter((u) => u.status === 'pending').length;
  clear(el, h('p', { class: 'muted' }, `${users.length} usuários · ${pending} aguardando aprovação`), h('ul', { class: 'list' }, users.map(row)));
}

/* ---------- Solicitações ---------- */
async function requestsTab(el, status = 'pending') {
  const list = await api('requests.list', { status });
  const filter = h('div', { class: 'chips' }, [['pending', 'Pendentes'], ['approved', 'Aprovadas'], ['rejected', 'Recusadas'], ['', 'Todas']]
    .map(([v, l]) => h('button', { class: 'chip-btn' + (v === status ? ' active' : ''), onclick: () => requestsTab(el, v) }, l)));
  const review = (r, approve) => {
    const m = modal(approve ? 'Aprovar solicitação' : 'Recusar solicitação', form(approve ? [
      { name: 'store', label: 'Loja inicial', type: 'select', options: ['A definir', ...state.meta.stores] },
      { name: 'note', label: 'Observação (opcional)', max: 500 }
    ] : [{ name: 'note', label: 'Motivo', required: true, max: 500 }], {
      submitLabel: approve ? 'Aprovar e monitorar' : 'Recusar',
      onSubmit: async (d) => { await api('requests.review', Object.assign({ id: r.id, approve }, d)); m.close(); toast('Solicitação analisada', 'ok'); requestsTab(el, status); }
    }));
  };
  clear(el, filter, list.length ? h('ul', { class: 'list' }, list.map((r) => h('li', { class: 'list-item wrap' }, productImage(r, 'thumb'),
    h('div', { class: 'grow' }, h('strong', {}, r.name), ' ', pill(r.status),
      h('div', { class: 'muted small' }, [r.brand, r.model, r.category].filter(Boolean).join(' · '), ` · por @${r.username} em ${dateTime(r.createdAt)}`),
      r.targetPrice ? h('div', { class: 'small' }, `Preço desejado: ${money(r.targetPrice)}`) : null,
      r.notes ? h('div', { class: 'small' }, `“${r.notes}”`) : null,
      r.url ? h('a', { class: 'small', href: r.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Link de referência') : null),
    r.status === 'pending' ? h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-sm btn-primary', onclick: () => review(r, true) }, 'Aprovar'),
      h('button', { class: 'btn btn-sm btn-danger', onclick: () => review(r, false) }, 'Recusar')) : null))) : empty('Nenhuma solicitação aqui.'));
}

/* ---------- Produtos ---------- */
async function productsTab(el) {
  const q = h('input', { type: 'search', class: 'search-input', placeholder: 'Buscar por nome, marca, loja ou ID', 'aria-label': 'Buscar produtos' });
  const st = h('select', { class: 'select', 'aria-label': 'Status' }, [['', 'Todos'], ['active', 'Ativos'], ['watching', 'Aguardando preço'], ['review', 'Revisar'], ['archived', 'Arquivados'], ['merged', 'Mesclados']].map(([v, l]) => h('option', { value: v }, l)));
  const list = h('div');
  const load = async () => {
    clear(list, spinner());
    const items = await api('admin.products', { q: q.value, status: st.value });
    clear(list, items.length ? h('ul', { class: 'list' }, items.map((p) => h('li', { class: 'list-item wrap' }, productImage(p, 'thumb'),
      h('div', { class: 'grow' }, h('strong', {}, p.name), ' ', pill(p.status),
        h('div', { class: 'muted small' }, `${p.store} · ${p.category} · ${money(p.priceBRL)} · ${ago(p.lastCheckedAt)}`)),
      h('div', { class: 'row-actions' },
        h('button', { class: 'btn btn-sm', onclick: () => editProduct(p, load) }, 'Editar'),
        p.status !== 'merged' ? h('button', { class: 'btn btn-sm', onclick: () => recordPrice(p, load) }, 'Lançar preço') : null)))) :
      empty('Nenhum produto encontrado.'));
  };
  q.addEventListener('input', debounce(load, 350)); st.addEventListener('change', load);
  clear(el, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', 18), q), st,
    h('button', { class: 'btn btn-primary', onclick: () => editProduct(null, load) }, icon('plus', 16), ' Produto')), list);
  await load();
}

function editProduct(p, done) {
  p = p || {};
  const m = modal(p.id ? 'Editar produto' : 'Novo produto', form([
    { name: 'name', label: 'Nome', required: true, value: p.name, max: 200 },
    { name: 'brand', label: 'Marca', value: p.brand, max: 80 },
    { name: 'model', label: 'Modelo', value: p.model, max: 120 },
    { name: 'category', label: 'Categoria', type: 'select', required: true, value: p.category, options: [['', 'Selecione…'], ...state.meta.categories] },
    { name: 'store', label: 'Loja', type: 'select', required: true, value: p.store, options: [...new Set([p.store, ...state.meta.stores].filter(Boolean))] },
    { name: 'url', label: 'Link', type: 'url', value: p.url, max: 2000 },
    { name: 'image', label: 'Foto (link)', type: 'url', value: p.image, max: 2000 },
    { name: 'groupKey', label: 'Chave de comparação', value: p.groupKey, hint: 'Produtos com a mesma chave são comparados entre lojas (padrão: marca|modelo).', max: 200 },
    { name: 'status', label: 'Status', type: 'select', value: p.status || 'watching', options: [['active', 'Ativo'], ['watching', 'Aguardando preço'], ['archived', 'Arquivado']] },
    { name: 'notes', label: 'Observações', type: 'textarea', value: p.notes }
  ], { onSubmit: async (d) => { await api('admin.productSave', Object.assign({ id: p.id }, d)); m.close(); toast('Produto salvo', 'ok'); done(); } }), { wide: true });
}

function recordPrice(p, done) {
  const m = modal('Lançar preço observado', h('div', {}, h('p', { class: 'muted small' }, `${p.name} — ${p.store}. Registre apenas valores conferidos na loja.`),
    form([
      { name: 'currency', label: 'Moeda', type: 'select', value: p.currency || 'BRL', options: ['BRL', 'USD', 'EUR', 'CNY', 'PYG'] },
      { name: 'price', label: 'Preço na moeda original', type: 'number', required: false },
      { name: 'fxRate', label: 'Cotação para BRL (opcional)', type: 'number', hint: 'Vazio = cotação automática do dia.' },
      { name: 'announcedOldPrice', label: 'Preço “de” anunciado (opcional)', type: 'number' },
      { name: 'installments', label: 'Parcelas (opcional)', type: 'number', hint: 'Ex.: 10. Em "Preço" vai sempre o valor TOTAL, nunca o da parcela.' },
      { name: 'installmentValue', label: 'Valor de cada parcela (opcional)', type: 'number' },
      { name: 'interestFree', label: 'Parcelamento sem juros', type: 'checkbox', value: false },
      { name: 'confirmedLowPrice', label: 'Confirmo que o preço caiu muito de verdade', type: 'checkbox', value: false },
      { name: 'shippingBRL', label: 'Frete em R$ (opcional)', type: 'number' },
      { name: 'taxesBRL', label: 'Impostos em R$ (opcional)', type: 'number' },
      { name: 'available', label: 'Disponível', type: 'checkbox', value: true }
    ], { submitLabel: 'Registrar', onSubmit: async (d) => {
      const r = await api('admin.recordPrice', Object.assign({ productId: p.id }, d));
      m.close(); toast(r.rejected ? `Rejeitado: ${r.rejections[0].reason}` : 'Preço registrado no histórico', r.rejected ? 'error' : 'ok'); done();
    } })));
}

/* ---------- Categorias, marcas, lojas ---------- */
async function entityTab(el, entity) {
  const rows = await api('admin.entityList', { entity });
  const fields = {
    Categorias: (r) => [{ name: 'name', label: 'Nome', required: true, value: r.name }, { name: 'order', label: 'Ordem', type: 'number', value: r.order ?? '' }, { name: 'active', label: 'Ativa', type: 'checkbox', value: r.active !== false }],
    Marcas: (r) => [{ name: 'name', label: 'Nome', required: true, value: r.name }, { name: 'active', label: 'Ativa', type: 'checkbox', value: r.active !== false }],
    Lojas: (r) => [{ name: 'name', label: 'Nome', required: true, value: r.name }, { name: 'url', label: 'Site', type: 'url', value: r.url },
      { name: 'country', label: 'País (2 letras)', value: r.country, max: 2 }, { name: 'currency', label: 'Moeda', value: r.currency || 'BRL', max: 3 },
      { name: 'physical', label: 'Loja física', type: 'checkbox', value: !!r.physical }, { name: 'city', label: 'Cidade', value: r.city, max: 60 }, { name: 'state', label: 'UF', value: r.state, max: 2 },
      { name: 'adapter', label: 'Integração', type: 'select', value: r.adapter || 'manual', options: [['manual', 'Manual / automação'], ['mercadolivre', 'API oficial Mercado Livre']] },
      { name: 'notes', label: 'Observações', type: 'textarea', value: r.notes }, { name: 'active', label: 'Ativa', type: 'checkbox', value: r.active !== false }]
  }[entity];
  const edit = (r = {}) => {
    const m = modal(r.id ? `Editar — ${r.name}` : `Adicionar em ${entity}`, form(fields(r), {
      onSubmit: async (d) => {
        await api('admin.entitySave', { entity, item: Object.assign({ id: r.id }, d) });
        m.close(); toast('Salvo', 'ok');
        const meta = await api('meta'); Object.assign(state.meta, meta);
        entityTab(el, entity);
      }
    }));
  };
  clear(el, h('div', { class: 'toolbar' }, h('span', { class: 'muted grow' }, `${rows.length} registros. Renomear atualiza os produtos vinculados.`),
    h('button', { class: 'btn btn-primary', onclick: () => edit() }, icon('plus', 16), ' Adicionar')),
  h('ul', { class: 'list' }, rows.sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.name).localeCompare(b.name)).map((r) => h('li', { class: 'list-item' },
    h('div', { class: 'grow' }, h('strong', {}, r.name), ' ', r.active ? null : pill('archived'),
      entity === 'Lojas' ? h('div', { class: 'muted small' }, [r.physical ? '🏬 física' : '', r.city, r.state, r.country, r.currency, r.adapter, r.addedBy ? '@' + r.addedBy : ''].filter(Boolean).join(' · ')) : null),
    h('button', { class: 'btn btn-sm', onclick: () => edit(r) }, 'Editar')))));
}

/* ---------- Duplicidades ---------- */
async function duplicatesTab(el) {
  const groups = await api('admin.duplicates');
  if (!groups.length) { clear(el, empty('Nenhuma duplicidade encontrada.')); return; }
  clear(el, h('p', { class: 'muted' }, 'Escolha o registro principal. Histórico, favoritos e alertas dos demais são transferidos; nada é apagado.'),
    groups.map((g, gi) => {
      const name = 'dup' + gi;
      const box = h('section', { class: 'panel' }, h('h3', {}, g.reason),
        g.items.map((p, i) => h('label', { class: 'list-item' }, h('input', { type: 'radio', name, value: p.id, checked: i === 0 }), productImage(p, 'thumb'),
          h('div', { class: 'grow' }, h('strong', {}, p.name), h('div', { class: 'muted small' }, `${p.store} · ${money(p.priceBRL)} · ${p.id}`)))),
        h('button', { class: 'btn btn-primary', onclick: async () => {
          const primaryId = box.querySelector(`input[name="${name}"]:checked`).value;
          if (!(await confirmBox(`Mesclar ${g.items.length - 1} registro(s) no principal?`))) return;
          await api('admin.merge', { primaryId, duplicateIds: g.items.map((p) => p.id).filter((id) => id !== primaryId) });
          toast('Mesclado', 'ok'); duplicatesTab(el);
        } }, 'Mesclar'));
      return box;
    }));
}

/* ---------- Pesquisas e logs ---------- */
async function runsTab(el) {
  const runs = await api('admin.runs');
  clear(el, runs.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, ['Início', 'Origem', 'Recebidos', 'Novos', 'Mudaram', 'Iguais', 'Rejeitados', 'Status'].map((t) => h('th', {}, t)))),
    h('tbody', {}, runs.map((r) => h('tr', { title: r.message || '' }, h('td', {}, dateTime(r.startedAt)), h('td', {}, r.source), h('td', {}, String(r.received ?? 0)),
      h('td', {}, String(r.created ?? 0)), h('td', {}, String(r.updated ?? 0)), h('td', {}, String(r.unchanged ?? 0)), h('td', {}, String(r.rejected ?? 0)), h('td', {}, r.status)))))) :
    empty('Nenhuma pesquisa registrada. A automação diária aparece aqui ao enviar dados.'),
  runs.some((r) => r.message) ? h('details', { class: 'panel' }, h('summary', {}, 'Rejeições recentes'),
    h('ul', { class: 'small' }, runs.filter((r) => r.message).slice(0, 10).flatMap((r) => r.message.split(' | ').map((x) => h('li', {}, x))))) : null);
}

async function logsTab(el) {
  const q = h('input', { type: 'search', class: 'search-input', placeholder: 'Filtrar logs', 'aria-label': 'Filtrar logs' });
  const list = h('div');
  const load = async () => {
    const logs = await api('admin.logs', { q: q.value });
    clear(list, h('ul', { class: 'list dense' }, logs.map((l) => h('li', { class: 'list-item' },
      h('div', { class: 'grow' }, h('strong', {}, l.action), ' ', h('span', { class: 'muted' }, `@${l.username}`), h('div', { class: 'muted small break' }, l.detail)),
      h('span', { class: 'muted small nowrap' }, dateTime(l.at))))));
  };
  q.addEventListener('input', debounce(load, 350));
  clear(el, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', 18), q)), list);
  await load();
}

/* ---------- Configuração e alertas ---------- */
async function configTab(el) {
  const c = await api('admin.config');
  const out = h('pre', { class: 'code-box', hidden: true });
  clear(el,
    h('div', { class: 'two-col' },
      h('section', { class: 'panel' }, h('h2', {}, 'Relatório e alertas'), form([
        { name: 'siteUrl', label: 'Link permanente do Radar', type: 'url', value: c.siteUrl, required: true },
        { name: 'priorityDiscountPct', label: 'Prioridade para quedas acima de (%)', type: 'number', value: c.priorityDiscountPct },
        { name: 'reportHour', label: 'Hora do relatório consolidado (0–23)', type: 'number', value: c.reportHour, hint: 'A pesquisa da automação é às 9h; o relatório roda depois.' },
        { name: 'reportEmailEnabled', label: 'Enviar relatório por e-mail (exige liberar o escopo de e-mail no Apps Script; desativado por segurança)', type: 'checkbox', value: c.reportEmailEnabled === 'true' },
        { name: 'dailyDiscoveryTarget', label: 'Meta de novos produtos/dia', type: 'number', value: c.dailyDiscoveryTarget },
        { name: 'queueHours', label: 'Horários das rodadas dos pedidos de atualização (GPT)', value: c.queueHours, hint: 'Separados por vírgula. Devem bater com as tarefas agendadas no ChatGPT.' },
        { name: 'suspiciousDropPct', label: 'Queda suspeita a partir de (%)', type: 'number', value: c.suspiciousDropPct, hint: 'Quedas maiores exigem confirmação. Evita gravar valor de parcela como preço.' },
        { name: 'autoQueueEnabled', label: 'Processar a aba Fila_Automacao automaticamente (a cada 5 min)', type: 'checkbox', value: c.autoQueueEnabled !== 'false' }
      ], { onSubmit: async (d) => { d.reportEmailEnabled = String(d.reportEmailEnabled); d.autoQueueEnabled = String(d.autoQueueEnabled); await api('admin.configSet', d); toast('Configurações salvas', 'ok'); } }),
      h('div', { class: 'form-actions' },
        h('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; try { const r = await api('admin.runReport'); out.hidden = false; out.textContent = r.text; toast(`Relatório gerado (${r.recipients} e-mails)`, 'ok'); } catch (x) { toast(x.message, 'error'); } e.target.disabled = false; } }, 'Gerar relatório agora'))),
      h('section', { class: 'panel' }, h('h2', {}, 'Segurança e escopo'), form([
        { name: 'sessionHours', label: 'Duração da sessão (horas)', type: 'number', value: c.sessionHours },
        { name: 'pbkdf2Iterations', label: 'Iterações PBKDF2', type: 'number', value: c.pbkdf2Iterations, hint: 'Novas senhas usam este valor. Entre 5.000 e 200.000.' },
        { name: 'productsNeedApproval', label: 'Produtos adicionados por usuários precisam de aprovação', type: 'checkbox', value: c.productsNeedApproval === 'true' },
        { name: 'storesNeedApproval', label: 'Lojas adicionadas por usuários precisam de aprovação', type: 'checkbox', value: c.storesNeedApproval === 'true' },
        { name: 'allowSelfServiceReset', label: 'Permitir redefinição por e-mail', type: 'checkbox', value: c.allowSelfServiceReset === 'true' },
        { name: 'blockedTerms', label: 'Termos bloqueados (fora do escopo)', type: 'textarea', rows: 5, max: 4000, value: c.blockedTerms, hint: 'Separados por vírgula. Itens com esses termos são rejeitados.' },
        { name: 'fxFallbackApi', label: 'API de cotação', type: 'url', value: c.fxFallbackApi, max: 300 }
      ], { onSubmit: async (d) => { d.allowSelfServiceReset = String(d.allowSelfServiceReset); d.productsNeedApproval = String(d.productsNeedApproval); d.storesNeedApproval = String(d.storesNeedApproval); await api('admin.configSet', d); toast('Configurações salvas', 'ok'); } }),
      h('p', { class: 'small ' + (c._ingestKeyConfigured ? 'good' : 'bad') }, c._ingestKeyConfigured ? '✓ Chave da automação configurada.' : '✗ Chave da automação ainda não gerada.'),
      (() => {
        const box = h('pre', { class: 'code-box', hidden: true });
        const show = async (rotate) => {
          if (rotate && !(await confirmBox('Gerar uma nova chave? A automação atual para de funcionar até receber a nova.', { danger: true, okLabel: 'Gerar nova' }))) return;
          const r = await api('admin.ingestKey', { rotate }); box.hidden = false; box.textContent = r.key;
        };
        return h('div', {}, h('div', { class: 'form-actions' },
          h('button', { class: 'btn btn-sm', onclick: () => show(false).catch((e) => toast(e.message, 'error')) }, 'Mostrar chave da automação'),
          h('button', { class: 'btn btn-sm btn-danger', onclick: () => show(true).catch((e) => toast(e.message, 'error')) }, 'Gerar nova chave')), box,
          h('p', { class: 'muted small' }, 'Use essa chave só nas instruções privadas do seu GPT. Nunca publique.'));
      })())),
    out);
}

/* ---------- Importação / exportação ---------- */
function dataTab(el) {
  const entities = ['Produtos', 'Historico', 'Lojas', 'Categorias', 'Marcas', 'Usuarios', 'Favoritos', 'Preferencias', 'Solicitacoes', 'Alertas', 'Logs', 'Pesquisas', 'Relatorios'];
  const sel = h('select', { class: 'select' }, entities.map((e) => h('option', { value: e }, e)));
  const download = async (fmt) => {
    const r = await api('admin.export', { entity: sel.value });
    const content = fmt === 'csv' ? toCsv([r.columns, ...r.rows]) : JSON.stringify(r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))), null, 2);
    const blob = new Blob([fmt === 'csv' ? '﻿' + content : content], { type: fmt === 'csv' ? 'text/csv' : 'application/json' });
    const a = h('a', {}); a.href = URL.createObjectURL(blob); a.download = `gahlocha-${r.entity.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.${fmt}`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const ta = h('textarea', { class: 'mono', rows: 10, placeholder: 'Cole aqui JSON (lista de itens) ou CSV com cabeçalho: name,brand,model,category,store,url,image,currency,price,announcedOldPrice,shippingBRL,available', 'aria-label': 'Dados para importar' });
  const res = h('div');
  const file = h('input', { type: 'file', accept: '.csv,.json,text/csv,application/json' });
  file.addEventListener('change', async () => { if (file.files[0]) ta.value = await file.files[0].text(); });
  clear(el, h('div', { class: 'two-col' },
    h('section', { class: 'panel' }, h('h2', {}, 'Exportar'), h('p', { class: 'muted small' }, 'Senhas, tokens e códigos nunca são exportados.'), sel,
      h('div', { class: 'form-actions' }, h('button', { class: 'btn', onclick: () => download('json').catch((e) => toast(e.message, 'error')) }, 'JSON'),
        h('button', { class: 'btn btn-primary', onclick: () => download('csv').catch((e) => toast(e.message, 'error')) }, 'CSV'))),
    h('section', { class: 'panel' }, h('h2', {}, 'Importar produtos e preços'),
      h('p', { class: 'muted small' }, 'Use para colar o resultado da automação do ChatGPT. Mesmas regras da ingestão: escopo, deduplicação e histórico. Até 500 itens por vez.'),
      file, ta,
      h('div', { class: 'form-actions' },
        h('button', { class: 'btn', onclick: async () => {
          if (!(await confirmBox('Executar a migração de abas antigas da planilha? Nada é apagado; linhas já migradas são ignoradas.'))) return;
          const r = await api('admin.migrate'); clear(res, h('pre', { class: 'code-box' }, JSON.stringify(r, null, 2)));
        } }, 'Migrar planilha antiga'),
        h('button', { class: 'btn btn-primary', onclick: async () => {
          let items;
          const txt = ta.value.trim();
          try { items = txt.startsWith('[') || txt.startsWith('{') ? JSON.parse(txt) : parseCsv(txt); if (items && items.items) items = items.items; }
          catch { toast('Conteúdo inválido (JSON ou CSV).', 'error'); return; }
          if (!Array.isArray(items) || !items.length) { toast('Nenhum item encontrado.', 'error'); return; }
          const r = await api('admin.import', { items });
          clear(res, h('div', { class: 'note' }, `Recebidos ${r.received}: ${r.created} novos, ${r.updated} atualizados, ${r.unchanged} iguais, ${r.rejected} rejeitados.`),
            r.rejections.length ? h('ul', { class: 'small' }, r.rejections.slice(0, 30).map((x) => h('li', {}, `${x.name}: ${x.reason}`))) : null);
        } }, 'Importar')),
      res)));
}

/* ---------- Automação (aba Fila_Automacao) ---------- */
async function automationTab(el) {
  const st = await api('admin.autoStatus');
  const HEALTH = {
    ok: ['ok', 'Funcionando', 'O gatilho de 5 minutos está ativo e sem erros pendentes.'],
    warn: ['warn', 'Funcionando com alertas', 'Há lotes com erro: veja abaixo e reprocesse após corrigir.'],
    stale: ['bad', 'Parado', 'O gatilho não roda há mais de 15 minutos. Clique em "Processar agora" e, se continuar, execute setup() no Apps Script.'],
    waiting: ['warn', 'Aguardando a primeira execução', 'O gatilho está instalado e roda a cada 5 minutos. Você pode clicar em "Processar agora".'],
    off: ['bad', 'Gatilho não instalado', 'Execute setup() no Apps Script para instalar o gatilho de 5 minutos.']
  }[st.health];
  const kpi = (label, value, cls = '') => h('div', { class: 'kpi ' + cls }, h('strong', {}, String(value)), h('span', {}, label));
  const busy = (btn, fn) => async () => { btn.disabled = true; btn.classList.add('loading'); try { await fn(); } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; btn.classList.remove('loading'); } };
  const runBtn = h('button', { class: 'btn btn-primary' }, icon('refresh', 16), ' Processar agora');
  runBtn.addEventListener('click', busy(runBtn, async () => {
    const r = await api('admin.autoProcess');
    if (r.busy) toast(r.message, 'info');
    else toast(`${r.batches} lote(s): ${r.created} novos, ${r.updated} atualizados, ${r.rejected} rejeitados${r.errors ? `, ${r.errors} com erro` : ''}${r.report ? ' · relatório gerado' : ''}`, r.errors ? 'error' : 'ok');
    automationTab(el);
  }));
  const retryBtn = h('button', { class: 'btn', disabled: !st.counts.error }, 'Reprocessar lotes com erro');
  retryBtn.addEventListener('click', busy(retryBtn, async () => {
    if (!(await confirmBox(`Reabrir ${st.counts.error} lote(s) com erro? Itens já registrados não serão duplicados.`))) return;
    const r = await api('admin.autoRetry', {}); toast(`${r.reopened} lote(s) reabertos; serão processados na próxima rodada.`, 'ok'); automationTab(el);
  }));
  const STATUS_TXT = { pending: 'Pendente', processing: 'Processando', completed: 'Concluído', error: 'Erro' };
  clear(el,
    h('section', { class: `health health-${HEALTH[0]}` }, h('span', { class: 'pulse', 'aria-hidden': 'true' }),
      h('div', { class: 'grow' }, h('strong', {}, HEALTH[1]), h('p', { class: 'small' }, HEALTH[2])),
      h('div', { class: 'row-actions' }, runBtn, retryBtn)),
    h('section', { class: 'kpis' },
      kpi('Lotes pendentes', st.counts.pending + st.counts.processing), kpi('Processados', st.counts.completed, 'good'), kpi('Com erro', st.counts.error, st.counts.error ? 'bad' : ''),
      kpi('Novos (7 dias)', st.totals7d.created, 'good'), kpi('Atualizados (7 dias)', st.totals7d.updated), kpi('Rejeitados (7 dias)', st.totals7d.rejected)),
    h('div', { class: 'two-col' },
      h('section', { class: 'panel' }, h('h2', {}, 'Linha do tempo'),
        h('ul', { class: 'timeline' },
          h('li', { class: 'in' }, h('strong', {}, 'Última pesquisa recebida: '), st.lastReceived ? `${dateTime(st.lastReceived)} (${ago(st.lastReceived)})` : 'nenhuma ainda'),
          h('li', { class: 'in' }, h('strong', {}, 'Último processamento: '), st.lastProcessed ? `${dateTime(st.lastProcessed)} (${ago(st.lastProcessed)})` : '—'),
          h('li', { class: 'in' }, h('strong', {}, 'Última verificação da fila: '), st.lastTick ? `${dateTime(st.lastTick)} (${ago(st.lastTick)})` : '—'),
          h('li', { class: st.triggerInstalled ? 'in' : 'out' }, h('strong', {}, 'Próxima execução prevista: '), st.nextRun ? dateTime(st.nextRun) : (st.triggerInstalled ? 'em até 5 minutos' : 'gatilho não instalado')))),
      h('section', { class: 'panel' }, h('h2', {}, 'Motivos de rejeição (7 dias)'),
        st.reasons.length ? h('ul', { class: 'list dense' }, st.reasons.map((r) => h('li', { class: 'list-item' }, h('span', { class: 'grow small' }, r.reason), h('span', { class: 'status' }, String(r.count))))) :
          empty('Nenhuma rejeição recente.'))),
    h('section', { class: 'panel' }, h('h2', {}, 'Lotes recentes'),
      st.batches.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, ['Lote', 'Recebido', 'Status', 'Itens', 'Novos', 'Atual.', 'Rejeit.', 'Processado'].map((t) => h('th', {}, t)))),
        h('tbody', {}, st.batches.map((b) => h('tr', { title: b.error || (b.rejections || []).map((x) => `${x.name}: ${x.reason}`).join('\n') },
          h('td', {}, b.batchId || '—', b.finalize ? ' ★' : ''), h('td', {}, dateTime(b.createdAt)),
          h('td', {}, h('span', { class: `status status-${b.status === 'completed' ? 'active' : b.status === 'error' ? 'blocked' : 'pending'}` }, STATUS_TXT[b.status] || b.status)),
          h('td', {}, b.items ?? '—'), h('td', {}, String(b.created)), h('td', {}, String(b.updated)), h('td', {}, String(b.rejected)),
          h('td', {}, dateTime(b.processedAt))))))) : empty('Nenhum lote na aba Fila_Automacao ainda. A tarefa do ChatGPT das 9h vai criar os primeiros.'),
      h('p', { class: 'muted small' }, '★ = lote finalizador (gera o relatório do dia). Passe o mouse sobre um lote para ver erros e rejeições.')));
}

/* ---------- Lojas sugeridas pelos usuários ---------- */
async function storeSuggestionsTab(el, status = 'pending') {
  const list = await api('admin.storeSuggestions', { status });
  const filter = h('div', { class: 'chips' }, [['pending', 'Pendentes'], ['approved', 'Aprovadas'], ['rejected', 'Recusadas'], ['', 'Todas']]
    .map(([v, l]) => h('button', { class: 'chip-btn' + (v === status ? ' active' : ''), onclick: () => storeSuggestionsTab(el, v) }, l)));
  const review = (s, approve) => {
    const m = modal(approve ? 'Aprovar loja' : 'Recusar loja', form(approve ? [
      { name: 'name', label: 'Nome final da loja', value: s.name, required: true, max: 80 },
      { name: 'note', label: 'Observação (opcional)', max: 500 }
    ] : [{ name: 'note', label: 'Motivo', required: true, max: 500 }], {
      submitLabel: approve ? 'Aprovar e monitorar' : 'Recusar',
      onSubmit: async (d) => {
        await api('admin.storeReview', Object.assign({ id: s.id, approve }, d)); m.close(); toast('Sugestão analisada', 'ok');
        const meta = await api('meta'); Object.assign(state.meta, meta); storeSuggestionsTab(el, status);
      }
    }));
  };
  clear(el, filter, list.length ? h('ul', { class: 'list' }, list.map((s) => h('li', { class: 'list-item wrap' },
    h('div', { class: 'grow' }, h('strong', {}, s.name), ' ', pill(s.status),
      h('div', { class: 'muted small' }, [s.country, s.currency].filter(Boolean).join(' · '), ` · por @${s.username} em ${dateTime(s.createdAt)}`),
      s.url ? h('a', { class: 'small', href: s.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, s.url) : null,
      s.notes ? h('div', { class: 'small' }, `“${s.notes}”`) : null),
    s.status === 'pending' ? h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-sm btn-primary', onclick: () => review(s, true) }, 'Aprovar'),
      h('button', { class: 'btn btn-sm btn-danger', onclick: () => review(s, false) }, 'Recusar')) : null))) : empty('Nenhuma sugestão aqui.'));
}
