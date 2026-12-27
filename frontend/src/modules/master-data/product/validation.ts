// Input has already passed the 16 integer / 8 fractional digit constraint.
function fixedWeight(value: string) {
  const [whole, fraction = ""] = value.split(".")
  return BigInt(whole + fraction.padEnd(8, "0"))
}

export function measurementError(netKg: string, grossKg: string, volume: string) {
  netKg = netKg?.trim() ?? "";
  grossKg = grossKg?.trim() ?? "";
  volume = volume?.trim() ?? "";
  if ([netKg, grossKg].some(v => v && !/^\d{1,16}(\.\d{1,8})?$/.test(v)) ||
    (volume && !/^\d{1,10}(\.\d{1,8})?$/.test(volume))) return "重量和体积须为非负数，最多 8 位小数"
  if (netKg && grossKg && fixedWeight(netKg) > fixedWeight(grossKg)) return "毛重不能小于净重"
  return ""
}

type Form = Record<string, string>;

export function productFormError(form: Form, original?: Form) {
  const changed = (name: string) => !original || form[name] !== original[name];
  if (changed("taxRate")) {
    const tax = form.taxRate?.trim();
    if (!tax) return "默认税率不能为空。";
    if (!/^\d{1,4}(?:\.\d{1,4})?$/.test(tax)) return "默认税率须为非负数，最多 4 位整数和 4 位小数。";
  }
  const weights = changed("netWeight") || changed("grossWeight");
  return measurementError(weights ? form.netWeight : "", weights ? form.grossWeight : "",
    changed("unitVolumeCbm") ? form.unitVolumeCbm : "");
}
