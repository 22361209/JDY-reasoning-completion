import type { PrintRoleOption } from "../../services/documentApi";

export interface RoleChoice { code: string; label: string }

export function roleChoices(roles: PrintRoleOption[]): RoleChoice[] {
  const normalized = roles.map(({ code, name }) => ({ code: code.trim(), name: name.trim() }))
    .filter(role => role.code);
  const counts = new Map<string, number>();
  for (const { name, code } of normalized) {
    if (name && name !== code) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return normalized.map(({ name, code }) => ({
    code,
    label: !name || name === code ? `未命名角色（${code}）`
      : counts.get(name)! > 1 ? `${name}（${code}）` : name
  }));
}

// null means the lookup is unavailable. Only a successful response proves a role is inactive.
export function roleLabel(options: RoleChoice[] | null, code?: string) {
  code = code?.trim();
  if (!code) return "通用";
  if (!options) return "角色名称暂不可用";
  return options.find(item => item.code.trim() === code)?.label.trim() ?? `原角色（${code}，已停用）`;
}
