/** @OnlyCurrentDoc */

/**
 * Gahlocha Radar — configuração e esquema de dados.
 *
 * Segredos (nunca no código): ficam em Propriedades do Script
 *   INGEST_KEY                chave da automação diária (POST action=ingest)
 *   BOOTSTRAP_ADMIN_USER      usuário do primeiro administrador (consumido no setup)
 *   BOOTSTRAP_ADMIN_PASSWORD  senha inicial do primeiro administrador (apagada após o setup)
 *   ML_ACCESS_TOKEN           (opcional) token oficial da API do Mercado Livre
 *
 * Configurações não secretas ficam na aba "Config" e são editáveis pelo painel admin.
 */

var APP = {
  NAME: 'Gahlocha Radar',
  VERSION: '1.4.1',
  PBKDF2_ITERATIONS: 10000,     // ajuste em Config (pbkdf2Iterations) se o login ficar lento
  SESSION_HOURS_DEFAULT: 168,   // 7 dias
  MAX_LOGIN_FAILS: 5,
  LOCK_MINUTES: 15,
  RESET_CODE_MINUTES: 60,
  ROLES: ['user', 'curator', 'admin'],
  USER_STATUS: ['pending', 'active', 'blocked']
};

/** Tipos: s=texto, n=número, b=booleano, j=JSON, d=data ISO */
var SCHEMA = {
  Produtos: {
    id: 's', name: 's', brand: 's', model: 's', category: 's', store: 's', url: 's', urlKey: 's',
    image: 's', currency: 's', price: 'n', priceBRL: 'n', fxRate: 'n', fxDate: 'd', fxSource: 's',
    shippingBRL: 'n', taxesBRL: 'n', available: 'b', announcedOldPrice: 'n', announcedDiscountPct: 'n',
    prevPriceBRL: 'n', dropPct: 'n', minPriceBRL: 'n', minPriceAt: 'd', maxPriceBRL: 'n',
    firstSeenAt: 'd', lastCheckedAt: 'd', lastChangeAt: 'd', backInStockAt: 'd', isHistoricLow: 'b',
    installments: 'n', installmentValue: 'n', interestFree: 'b',
    groupKey: 's', status: 's', mergedInto: 's', source: 's', notes: 's', targetPrice: 'n',
    legacyKey: 's', createdAt: 'd', updatedAt: 'd', autoName: 'b', addedBy: 's'
  },
  Historico: {
    id: 's', productId: 's', checkedAt: 'd', lastSeenAt: 'd', checks: 'n', currency: 's', price: 'n',
    priceBRL: 'n', fxRate: 'n', fxDate: 'd', shippingBRL: 'n', taxesBRL: 'n', available: 'b',
    announcedOldPrice: 'n', installments: 'n', installmentValue: 'n', interestFree: 'b', source: 's'
  },
  Lojas: { id: 's', name: 's', country: 's', currency: 's', url: 's', adapter: 's', active: 'b', notes: 's', city: 's', state: 's', physical: 'b', addedBy: 's' },
  Categorias: { id: 's', name: 's', slug: 's', active: 'b', order: 'n' },
  Marcas: { id: 's', name: 's', active: 'b' },
  Usuarios: {
    id: 's', username: 's', usernameKey: 's', name: 's', email: 's', role: 's', status: 's',
    passwordHash: 's', mustChangePassword: 'b', failedCount: 'n', lockedUntil: 'd',
    resetCodeHash: 's', resetExpires: 'd', createdAt: 'd', approvedBy: 's', approvedAt: 'd', lastLoginAt: 'd'
  },
  Sessoes: { id: 's', tokenHash: 's', userId: 's', createdAt: 'd', expiresAt: 'd', lastSeenAt: 'd', revoked: 'b', agent: 's' },
  Favoritos: { userId: 's', productId: 's', createdAt: 'd' },
  Preferencias: {
    userId: 's', hiddenCategories: 'j', hiddenBrands: 'j', ignoredProducts: 'j', alertSettings: 'j', location: 'j', updatedAt: 'd'
  },
  Solicitacoes: {
    id: 's', userId: 's', username: 's', name: 's', brand: 's', model: 's', category: 's', url: 's',
    image: 's', targetPrice: 'n', notes: 's', status: 's', createdAt: 'd', reviewedBy: 's',
    reviewedAt: 'd', reviewNote: 's', productId: 's'
  },
  Alertas: {
    id: 's', userId: 's', productId: 's', targetPrice: 'n', active: 'b', createdAt: 'd',
    lastTriggeredAt: 'd', lastTriggeredPrice: 'n'
  },
  Logs: { at: 'd', userId: 's', username: 's', action: 's', detail: 's' },
  Pesquisas: {
    id: 's', startedAt: 'd', finishedAt: 'd', source: 's', received: 'n', created: 'n', updated: 'n',
    unchanged: 'n', rejected: 'n', status: 's', message: 's'
  },
  PedidosAtualizacao: { id: 's', productId: 's', userId: 's', username: 's', requestedAt: 'd', status: 's', doneAt: 'd' },
  // Fila escrita pelo ChatGPT (conector do Google Drive). Cabeçalhos definidos em automation/queue-schema.json.
  Fila_Automacao: { batchId: 's', createdAt: 'd', payload: 's', status: 's', processedAt: 'd', result: 's', finalize: 'b', notes: 's' },
  SugestoesLojas: {
    id: 's', userId: 's', username: 's', name: 's', url: 's', country: 's', currency: 's', notes: 's', status: 's',
    createdAt: 'd', reviewedBy: 's', reviewedAt: 'd', reviewNote: 's', storeId: 's', city: 's', state: 's', physical: 'b'
  },
  Relatorios: { id: 's', date: 's', createdAt: 'd', content: 'j', recipients: 'n' },
  Config: { key: 's', value: 's' }
};

var DEFAULT_CATEGORIES = [
  'Proteção facial', 'Máscaras e lentes Dye', 'Bolsas e suportes de transporte HPA', 'Cintos e vestuário',
  'Luvas', 'Mochilas', 'Personalizações decorativas (não funcionais)', 'Filmagem GoPro', 'Filmagem RunCam',
  'Suportes para câmeras', 'Equipamentos de proteção', 'Organização e transporte'
];

var DEFAULT_STORES = [
  ['Mercado Livre', 'BR', 'BRL', 'https://www.mercadolivre.com.br', 'mercadolivre'],
  ['Amazon Brasil', 'BR', 'BRL', 'https://www.amazon.com.br', 'manual'],
  ['Amazon internacional', 'US', 'USD', 'https://www.amazon.com', 'manual'],
  ['AliExpress', 'CN', 'USD', 'https://www.aliexpress.com', 'manual'],
  ['Shopee', 'BR', 'BRL', 'https://shopee.com.br', 'manual'],
  ['Temu', 'CN', 'BRL', 'https://www.temu.com', 'manual'],
  ['Arsenal Sports Paraguai', 'PY', 'USD', 'https://www.arsenalsports.com.py', 'manual'],
  ['Bravo Paintball', 'BR', 'BRL', 'https://www.bravopaintball.com.br', 'manual']
];

/** Configurações editáveis no painel (aba Config). */
var DEFAULT_CONFIG = {
  siteUrl: 'https://SEU-USUARIO.github.io/gahlocha-radar/',
  sessionHours: String(APP.SESSION_HOURS_DEFAULT),
  pbkdf2Iterations: String(APP.PBKDF2_ITERATIONS),
  priorityDiscountPct: '20',
  reportHour: '10',          // relatório consolidado após a pesquisa das 9h
  reportEmailEnabled: 'false',
  allowSelfServiceReset: 'false',
  dailyDiscoveryTarget: '50',
  queueHours: '9,12,15,18,21',   // horários das rodadas do GPT que atendem os pedidos de atualização
  autoQueueEnabled: 'true',
  storesNeedApproval: 'false',   // false: qualquer usuário ativo cadastra loja na hora
  productsNeedApproval: 'false', // false: produto adicionado entra direto no monitoramento (o ChatGPT confere)
  suspiciousDropPct: '60',       // queda maior que isso exige confirmação (evita gravar valor de parcela como preço)      // processamento automático da aba Fila_Automacao (a cada 5 min)
  // Termos que bloqueiam itens fora do escopo (armas, réplicas e componentes funcionais).
  blockedTerms: 'arma,armas,rifle,fuzil,pistola,revólver,revolver,réplica,replica,marcador,airsoft gun,' +
    'gearbox,hop-up,hop up,bucking,cano de precisão,inner barrel,pistão,piston,engrenagem,gatilho,mosfet,' +
    'magazine,magazines,regulador,cilindro hpa,tanque hpa,loader,carregador de bbs,bbs,bolinhas de paintball,munição,municao,silenciador,supressor,mira,red dot,luneta',
  fxFallbackApi: 'https://open.er-api.com/v6/latest/'
};
