interface DisplayRole {
  code: string
  name: string
  builtinKind?: string
  identityOnly?: boolean
}

const ranks = ['傲世宗师', '超凡大师', '璀璨钻石', '流光翡翠', '英勇黄铜', '坚韧黑铁']

// Before renaming, and while same-name custom groups coexist, identity takes priority.
export function rankBadge(role: DisplayRole) {
  return role.code === 'ADMIN' || role.builtinKind === 'ADMIN' ? 'SSS' : ''
}

function rank(role: DisplayRole) {
  if (rankBadge(role)) return 0
  if (role.identityOnly) return ranks.length - 1
  const index = ranks.indexOf(role.name.trim())
  return index < 0 ? ranks.length : index
}

function coreFirst(role: DisplayRole) {
  return role.identityOnly || rankBadge(role) ? 0 : 1
}

export function orderedRoles<T extends DisplayRole>(roles: readonly T[]): T[] {
  return [...roles].sort((a, b) => rank(a) - rank(b) || coreFirst(a) - coreFirst(b)
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}

export function roleOption(role: DisplayRole) {
  return `${role.name}（${role.code}）`
}
