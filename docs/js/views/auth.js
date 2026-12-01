import { h, clear, form, toast } from '../util.js?v=1.4.5';
import { api, session } from '../api.js?v=1.4.5';
import { logo, logoBig } from '../logo.js?v=1.4.5';

export function authView(root, { onLogin }) {
  const panel = h('div', { class: 'auth-panel' });
  const tabs = h('div', { class: 'tabs center', role: 'tablist' });
  const body = h('div');
  const views = {
    login: () => {
      const f = form([
        { name: 'username', label: 'Usuário', required: true, autocomplete: 'username' },
        { name: 'password', label: 'Senha', type: 'password', required: true, autocomplete: 'current-password' },
        { name: 'remember', label: 'Manter conectado neste aparelho', type: 'checkbox', value: true }
      ], {
        submitLabel: 'Entrar',
        onSubmit: async (d) => {
          const r = await api('auth.login', { username: d.username, password: d.password, agent: navigator.userAgent.slice(0, 180) });
          session.set(r.token, d.remember);
          onLogin(r.user);
        }
      });
      return h('div', {}, f, h('p', { class: 'center small' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); show('reset'); } }, 'Esqueci minha senha')));
    },
    register: () => form([
      { name: 'name', label: 'Nome', required: true, max: 80 },
      { name: 'username', label: 'Usuário', required: true, max: 30, hint: '3–30 caracteres: letras, números, ponto, hífen ou sublinhado.', autocomplete: 'username' },
      { name: 'email', label: 'E-mail (opcional, para relatórios)', type: 'email', max: 120, autocomplete: 'email' },
      { name: 'password', label: 'Senha', type: 'password', required: true, hint: 'Mínimo 8 caracteres, com letras e números.', autocomplete: 'new-password' },
      { name: 'password2', label: 'Confirmar senha', type: 'password', required: true, autocomplete: 'new-password' }
    ], {
      submitLabel: 'Solicitar acesso',
      onSubmit: async (d, f) => {
        if (d.password !== d.password2) throw new Error('As senhas não conferem.');
        const r = await api('auth.register', d);
        f.reset(); toast(r.message, 'ok'); show('login');
      }
    }),
    reset: () => h('div', {},
      h('p', { class: 'muted small' }, '1. Peça a redefinição. 2. Receba o código do administrador (ou por e-mail, se habilitado). 3. Defina a nova senha.'),
      form([{ name: 'username', label: 'Usuário', required: true }], {
        submitLabel: 'Pedir redefinição',
        onSubmit: async (d) => { const r = await api('auth.requestReset', d); toast(r.message, 'ok'); }
      }),
      h('hr'),
      form([
        { name: 'username', label: 'Usuário', required: true },
        { name: 'code', label: 'Código recebido', required: true, max: 20 },
        { name: 'newPassword', label: 'Nova senha', type: 'password', required: true, autocomplete: 'new-password' }
      ], {
        submitLabel: 'Redefinir senha',
        onSubmit: async (d) => { const r = await api('auth.resetWithCode', d); toast(r.message, 'ok'); show('login'); }
      }))
  };
  const labels = { login: 'Entrar', register: 'Solicitar acesso', reset: 'Recuperar' };
  function show(k) {
    tabs.querySelectorAll('button').forEach((b) => { b.classList.toggle('active', b.dataset.k === k); b.setAttribute('aria-selected', String(b.dataset.k === k)); });
    clear(body, views[k]());
  }
  Object.keys(labels).forEach((k) => tabs.appendChild(h('button', { role: 'tab', dataset: { k }, onclick: () => show(k) }, labels[k])));
  clear(root, h('div', { class: 'radar-sweep', 'aria-hidden': 'true' }), h('main', { class: 'auth' }, h('div', { class: 'auth-brand' }, logoBig('logo-big'), h('h1', { class: 'sr-only' }, 'Gahlocha Radar'),
    h('p', { class: 'muted' }, 'Monitoramento inteligente de preços de acessórios')), clear(panel, tabs, body)));
  show('login');
}

export function mustChangeView(root, { onDone }) {
  clear(root, h('main', { class: 'auth' }, h('div', { class: 'auth-brand' }, logo(48), h('h1', {}, 'Defina sua nova senha')),
    h('div', { class: 'auth-panel' }, h('p', { class: 'muted small' }, 'Por segurança, troque a senha inicial antes de continuar.'),
      form([
        { name: 'current', label: 'Senha atual', type: 'password', required: true, autocomplete: 'current-password' },
        { name: 'newPassword', label: 'Nova senha', type: 'password', required: true, autocomplete: 'new-password', hint: 'Mínimo 8 caracteres, com letras e números.' },
        { name: 'confirm', label: 'Confirmar nova senha', type: 'password', required: true, autocomplete: 'new-password' }
      ], {
        submitLabel: 'Salvar e continuar',
        onSubmit: async (d) => {
          if (d.newPassword !== d.confirm) throw new Error('As senhas não conferem.');
          await api('auth.changePassword', d);
          toast('Senha alterada.', 'ok'); onDone();
        }
      }))));
}
