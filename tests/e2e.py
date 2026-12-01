"""
Teste ponta a ponta da interface (Playwright + Chrome) contra o servidor local com dados de demonstração.
  node tools/dev-server.js --seed --port 8080 &
  python3 tests/e2e.py [--chrome /usr/bin/google-chrome] [--shots pasta]
"""
import sys, os, re
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get('BASE', 'http://localhost:8080/')
chrome = sys.argv[sys.argv.index('--chrome') + 1] if '--chrome' in sys.argv else None
shots = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else 'tests/screenshots'
os.makedirs(shots, exist_ok=True)
errors = []

def login(page, user, pw):
    page.goto(BASE)
    page.locator('input[name=username]').first.fill(user)
    page.locator('input[name=password]').fill(pw)
    page.get_by_role('button', name='Entrar', exact=True).last.click()

def watch(page):
    page.on('console', lambda m: errors.append(f'{m.type}: {m.text}') if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=chrome) if chrome else p.chromium.launch()

    # ---------- Celular: usuário comum ----------
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page(); watch(page)
    page.goto(BASE); page.screenshot(path=f'{shots}/01-login-mobile.png')
    login(page, 'joao', 'errada123')
    expect(page.locator('.form-error')).to_contain_text('inválidos')
    login(page, 'joao', 'Senha12345')
    expect(page.get_by_role('heading', name=re.compile('Olá'))).to_be_visible()
    expect(page.locator('.kpi').first).to_be_visible()
    expect(page.locator('.bottom-nav')).to_be_visible()
    assert page.locator('.grid .card').count() > 0, 'oportunidades do dia'
    page.screenshot(path=f'{shots}/02-dashboard-mobile.png', full_page=True)

    page.locator('.bottom-nav a[data-route="catalogo"]').click()
    expect(page.locator('.card').first).to_be_visible()
    total = page.locator('.page-head .muted').inner_text()
    page.get_by_role('button', name='Queda comprovada').click()
    page.wait_for_timeout(400)
    assert page.locator('.card').count() >= 1
    page.get_by_role('button', name='Queda comprovada').click()
    page.get_by_label('Buscar').fill('hero12')
    page.wait_for_timeout(800)
    expect(page.locator('.card')).to_have_count(1)
    page.get_by_label('Buscar').fill('')
    page.wait_for_timeout(800)
    page.screenshot(path=f'{shots}/03-catalogo-mobile.png')

    # favoritar e conferir em Favoritos
    first = page.locator('.card').first
    name = first.locator('.card-title').inner_text()
    first.get_by_role('button', name='Favoritar').click()
    expect(first.get_by_role('button', name='Favoritar')).to_have_attribute('aria-pressed', 'true')
    page.locator('.bottom-nav a[data-route="favoritos"]').click()
    expect(page.locator('.card-title').first).to_have_text(name)

    # histórico no modal
    page.locator('.card').first.get_by_role('button', name='Ver histórico').click()
    expect(page.locator('.chart')).to_be_visible()
    page.get_by_role('button', name='90 dias').click()
    expect(page.locator('.stat').first).to_be_visible()
    page.screenshot(path=f'{shots}/04-historico-mobile.png', full_page=False)
    page.get_by_role('tab', name=re.compile('Lojas')).click()
    page.get_by_role('tab', name='Alerta').click()
    page.get_by_label('Preço desejado (R$)').fill('1000')
    page.get_by_role('button', name='Salvar alerta').click()
    expect(page.locator('.toast').last).to_contain_text('Alerta')
    page.keyboard.press('Escape')

    # não tenho interesse + restaurar
    page.locator('.bottom-nav a[data-route="catalogo"]').click()
    expect(page.get_by_role('heading', name='Catálogo')).to_be_visible()
    expect(page.locator('.loading-box')).to_have_count(0)
    n0 = page.locator('.card').count()
    page.locator('.card').nth(1).get_by_role('button', name='Não tenho interesse').click()
    page.wait_for_timeout(500)
    assert page.locator('.card').count() == n0 - 1
    page.locator('.topbar a[href="#/preferencias"]').click()
    expect(page.get_by_role('button', name='Restaurar')).to_have_count(1)
    page.get_by_role('button', name='Restaurar').click()
    expect(page.get_by_text('Nenhum produto ignorado.')).to_be_visible()

    # lojas: sugerir nova loja
    page.locator('.bottom-nav a[data-route="lojas"]').click()
    expect(page.locator('.store-card').first).to_be_visible()
    page.get_by_label('Nome da loja *').fill('Airsoft Center Teste')
    page.get_by_label('Site (ou Instagram/WhatsApp da loja)').fill('https://airsoftcenter-teste.com.br')
    page.get_by_label('Cidade').fill('Curitiba')
    page.get_by_label('UF').fill('PR')
    page.get_by_role('button', name='Adicionar loja').click()
    expect(page.locator('.store-card', has_text='Airsoft Center Teste')).to_be_visible()
    expect(page.locator('.list-item', has_text='Airsoft Center Teste')).to_be_visible()
    page.screenshot(path=f'{shots}/05b-lojas-mobile.png', full_page=True)

    # solicitar novo produto
    page.locator('.bottom-nav a.fab').click()
    page.get_by_label('Cole os links dos produtos (um por linha)').fill('https://bravopaintball.com.br/produto/lente-dye-i5-thermal-prizm/30999\nhttps://shopee.com.br/Mochila-tatica-40L-i.123.456')
    page.get_by_role('button', name='Adicionar', exact=True).click()
    expect(page.locator('.list-item', has_text='Lente dye i5 thermal prizm').first).to_be_visible()
    page.get_by_role('tab', name='Preencher detalhes').click()
    page.get_by_label('Nome *').fill('Lente Dye i5 Prizm')
    page.get_by_label('Categoria *').select_option('Máscaras e lentes Dye')
    page.get_by_label('Me avise abaixo de (R$)').fill('300')
    page.get_by_role('button', name='Adicionar produto').click()
    expect(page.locator('.chart, .modal-panel').first).to_be_visible()
    page.keyboard.press('Escape')
    # foto em produto sem foto
    page.locator('.bottom-nav a[data-route="catalogo"]').click()
    expect(page.get_by_role('heading', name='Catálogo')).to_be_visible()
    page.locator('.add-photo').first.click()
    page.locator('input[type=file]').set_input_files('docs/img/logo-192.png')
    expect(page.locator('.photo-preview')).to_be_visible()
    page.get_by_role('button', name='Salvar foto').click()
    expect(page.locator('.toast', has_text='Foto adicionada').last).to_be_visible()
    page.locator('.bottom-nav a.fab').click()
    page.screenshot(path=f'{shots}/05-novo-produto-mobile.png', full_page=True)
    assert page.locator('a[href="#/admin"]').count() == 0, 'usuário comum não vê admin'
    page.goto(BASE + '#/admin'); page.wait_for_timeout(500)
    expect(page.get_by_role('heading', name='Painel administrativo')).to_have_count(0)
    ctx.close()

    # ---------- Desktop: administrador ----------
    ctx = browser.new_context(viewport={'width': 1366, 'height': 900})
    page = ctx.new_page(); watch(page)
    login(page, 'admin', 'Admin12345')
    expect(page.locator('.sidebar')).to_be_visible()
    page.screenshot(path=f'{shots}/06-dashboard-desktop.png', full_page=True)
    page.locator('.side-nav a[data-route="catalogo"]').click()
    expect(page.locator('.card').first).to_be_visible()
    page.screenshot(path=f'{shots}/07-catalogo-desktop.png')
    page.locator('.card').first.locator('.card-title').click()
    expect(page.locator('.chart')).to_be_visible()
    page.screenshot(path=f'{shots}/08-produto-desktop.png')
    page.keyboard.press('Escape')

    page.locator('.side-nav a[data-route="admin"]').click()
    expect(page.get_by_text('aguardando aprovação')).to_be_visible()
    row = page.locator('.list-item', has_text='@maria')
    row.get_by_role('button', name='Aprovar').click()
    expect(page.locator('.list-item', has_text='@maria').locator('.status')).to_have_text('Ativo')
    page.screenshot(path=f'{shots}/09-admin-usuarios.png', full_page=True)

    page.get_by_role('link', name='Automação').click()
    expect(page.locator('.health')).to_be_visible()
    page.screenshot(path=f'{shots}/09b-admin-automacao.png', full_page=True)

    page.get_by_role('link', name='Produtos').click()
    expect(page.locator('.list-item').first).to_be_visible()
    page.locator('.list-item', has_text='Lente Dye i5 Prizm').get_by_role('button', name='Lançar preço').click()
    page.get_by_label('Preço na moeda original').fill('289,90')
    page.get_by_role('button', name='Registrar').click()
    expect(page.locator('.toast').last).to_contain_text('histórico')

    page.get_by_role('link', name='Categorias').click()
    page.get_by_role('button', name='Adicionar').click()
    page.get_by_label('Nome *').fill('Coletes decorativos')
    page.get_by_role('button', name='Salvar').click()
    expect(page.get_by_text('Coletes decorativos')).to_be_visible()

    page.get_by_role('link', name='Pesquisas').click()
    expect(page.locator('table')).to_be_visible()
    page.get_by_role('link', name='Logs').click()
    expect(page.locator('.list-item').first).to_be_visible()
    page.get_by_role('link', name='Alertas e config.').click()
    page.get_by_role('button', name='Gerar relatório agora').click()
    expect(page.locator('pre.code-box', has_text='GAHLOCHA RADAR')).to_be_visible()
    page.get_by_role('link', name='Importar/Exportar').click()
    page.get_by_label('Dados para importar').fill('name,brand,model,category,store,url,price\nLuva Nova X,HK,X1,Luvas,Shopee,https://exemplo.local/luva-x,149.90\nGearbox V2,X,V2,Luvas,Shopee,https://exemplo.local/gb,300')
    page.get_by_role('button', name='Importar', exact=True).click()
    expect(page.get_by_text(re.compile('1 novos.*1 rejeitados'))).to_be_visible()
    page.screenshot(path=f'{shots}/10-admin-importar.png', full_page=True)
    ctx.close()

    # ---------- Celular: admin no painel ----------
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page(); watch(page)
    login(page, 'admin', 'Admin12345')
    page.locator('.topbar a[href="#/admin"]').click()
    expect(page.get_by_role('heading', name='Painel administrativo')).to_be_visible()
    page.screenshot(path=f'{shots}/11-admin-mobile.png', full_page=True)
    overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
    assert not overflow, 'sem rolagem horizontal no celular'
    page.locator('.topbar a[href="#/preferencias"]').click()
    page.get_by_role('button', name='Sair').click()
    page.get_by_role('button', name='Sair').last.click()
    expect(page.get_by_role('button', name='Entrar', exact=True).last).to_be_visible()
    ctx.close()
    browser.close()

real = [e for e in errors if 'ERR_NAME_NOT_RESOLVED' not in e and 'Failed to load resource' not in e]
if real:
    print('Erros no console:'); [print(' ', e) for e in real]; sys.exit(1)
print('E2E OK — capturas em', shots)
