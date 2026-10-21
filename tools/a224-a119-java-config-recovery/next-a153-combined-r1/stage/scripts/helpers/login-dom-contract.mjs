// This function runs in the page. Only fixed reasons and predicate booleans leave it.
export function inspectLoginDom({username, accountSetCode, expectedBound}) {
  const passed = {unique:false, oneForm:false, ownedVisibleEnabled:false, types:false, exactOption:false, bound:false};
  const result = (reason, detail) => ({reason, detail, ...passed});
  const one = id => { const nodes = document.querySelectorAll(`[data-testid="${id}"]`); return nodes.length === 1 ? nodes[0] : null; };
  const root = one('login-page');
  const user = one('login-username'), passwordInput = one('login-password'), account = one('login-account-set'), remember = one('login-remember'), submit = one('login-submit');
  for (const [name, node] of [['login-page', root], ['username', user], ['password', passwordInput], ['account', account], ['remember', remember], ['submit', submit]]) {
    if (!node) return result('CONTROL_UNIQUE', `${name}:unique`);
  }
  passed.unique = true;
  const forms = root.querySelectorAll('form');
  if (forms.length !== 1) return result('FORM_UNIQUE', 'login-page:one-form');
  passed.oneForm = true;
  const form = forms[0];
  for (const [name, node] of [['username', user], ['password', passwordInput], ['account', account], ['remember', remember], ['submit', submit]]) {
    if (!root.contains(node)) return result('CONTROL_OWNERSHIP_OR_VISIBILITY', `${name}:contained`);
    if (node.form !== form) return result('CONTROL_OWNERSHIP_OR_VISIBILITY', `${name}:form-owner`);
    if (node.disabled) return result('CONTROL_OWNERSHIP_OR_VISIBILITY', `${name}:enabled`);
    if (node.hidden) return result('CONTROL_OWNERSHIP_OR_VISIBILITY', `${name}:not-hidden`);
    if (!(node.getClientRects().length > 0)) return result('CONTROL_OWNERSHIP_OR_VISIBILITY', `${name}:rects`);
  }
  passed.ownedVisibleEnabled = true;
  if (form.hasAttribute('action')) return result('FORM_OR_CONTROL_TYPE', 'form:action-absent');
  if (form.hasAttribute('target')) return result('FORM_OR_CONTROL_TYPE', 'form:target-absent');
  if (user.tagName !== 'INPUT') return result('FORM_OR_CONTROL_TYPE', 'username:tag');
  if (user.type !== 'text') return result('FORM_OR_CONTROL_TYPE', 'username:type');
  if (user.readOnly) return result('FORM_OR_CONTROL_TYPE', 'username:writable');
  if (passwordInput.tagName !== 'INPUT') return result('FORM_OR_CONTROL_TYPE', 'password:tag');
  if (passwordInput.type !== 'password') return result('FORM_OR_CONTROL_TYPE', 'password:type');
  if (passwordInput.readOnly) return result('FORM_OR_CONTROL_TYPE', 'password:writable');
  if (account.tagName !== 'SELECT') return result('FORM_OR_CONTROL_TYPE', 'account:tag');
  if (account.multiple) return result('FORM_OR_CONTROL_TYPE', 'account:single');
  if (remember.tagName !== 'INPUT') return result('FORM_OR_CONTROL_TYPE', 'remember:tag');
  if (remember.type !== 'checkbox') return result('FORM_OR_CONTROL_TYPE', 'remember:type');
  if (submit.tagName !== 'BUTTON') return result('FORM_OR_CONTROL_TYPE', 'submit:tag');
  if (submit.type !== 'submit') return result('FORM_OR_CONTROL_TYPE', 'submit:type');
  passed.types = true;
  if ([...account.options].filter(option => option.value === accountSetCode && !option.disabled).length !== 1) return result('TENANT_OPTION', 'account:exact-option');
  passed.exactOption = true;
  if (expectedBound) {
    if (user.value !== username) return result('BOUND_VALUES', 'username:match');
    if (account.value !== accountSetCode) return result('BOUND_VALUES', 'account:match');
    if (remember.checked !== false) return result('BOUND_VALUES', 'remember:unchecked');
  }
  passed.bound = true;
  return result('READY', 'none');
}

const controls = ['username', 'password', 'account', 'remember', 'submit'];
const details = {
  CONTROL_UNIQUE:new Set(['login-page', ...controls].map(name => `${name}:unique`)),
  FORM_UNIQUE:new Set(['login-page:one-form']),
  CONTROL_OWNERSHIP_OR_VISIBILITY:new Set(controls.flatMap(name => ['contained', 'form-owner', 'enabled', 'not-hidden', 'rects'].map(predicate => `${name}:${predicate}`))),
  FORM_OR_CONTROL_TYPE:new Set(['form:action-absent', 'form:target-absent', 'username:tag', 'username:type', 'username:writable', 'password:tag', 'password:type', 'password:writable', 'account:tag', 'account:single', 'remember:tag', 'remember:type', 'submit:tag', 'submit:type']),
  TENANT_OPTION:new Set(['account:exact-option']),
  BOUND_VALUES:new Set(['username:match', 'account:match', 'remember:unchecked']),
  READY:new Set(['none'])
};
const predicates = ['unique', 'oneForm', 'ownedVisibleEnabled', 'types', 'exactOption', 'bound'];
export function publicDomDiagnostic(raw) {
  if (!raw || typeof raw !== 'object' || !Object.hasOwn(details, raw.reason) || !details[raw.reason].has(raw.detail)
    || Object.keys(raw).sort().join(',') !== ['reason', 'detail', ...predicates].sort().join(',')
    || predicates.some(key => typeof raw[key] !== 'boolean')
    || (raw.reason === 'READY' && !predicates.every(key => raw[key]))) return null;
  return Object.freeze({reason:raw.reason, detail:raw.detail, ...Object.fromEntries(predicates.map(key => [key, raw[key]]))});
}
