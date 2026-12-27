import type { PrintRoleOption } from "../../services/documentApi";

export interface RoleChoice { code: string; label: string }

export function roleChoices(roles: PrintRoleOption[]): RoleChoice[] {
  const counts = new Map<string, number>();
  for (const { name, code } of roles) {
    if (name && name !== code) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return roles.map(({ name, code }) => ({
    code,
    label: !name || name === code ? `未命名角色（${code}）`
      : counts.get(name)! > 1 ? `${name}（${code}）` : name
  }));
}

// null means the lookup is unavailable. Only a successful response proves a role is inactive.
export function roleLabel(options: RoleChoice[] | null, code?: string) {
  if (!code) return "通用";
  if (!options) return "角色名称暂不可用";
  return options.find(item => item.code === code)?.label ?? `原角色（${code}，已停用）`;
}
