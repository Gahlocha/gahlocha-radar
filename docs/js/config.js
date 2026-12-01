// Configuração pública do frontend. NÃO coloque segredos aqui — este arquivo é público.
// Após implantar o Apps Script como App da Web, cole a URL terminada em /exec abaixo.
export const PROD_API_URL = 'https://script.google.com/macros/s/AKfycbw8reDtcnkYSdb3DRakxhpaH7c2W9lGX7vc1u_4HY7w6YBgkFeDtdQVccK_uXfExBCezg/exec';

const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
export const API_URL = isLocal ? '/api' : PROD_API_URL;
export const APP_NAME = 'Gahlocha Radar';
