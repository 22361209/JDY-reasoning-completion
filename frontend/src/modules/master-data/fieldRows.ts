import type { MasterDataField } from "./types";

export function fieldRows(fields: MasterDataField[]) {
  const feature = (field: MasterDataField) => field.type === "checkbox" || field.segmented;
  const split = fields.findIndex(field => field.name === "unitVolumeCbm" || (feature(fields[0]) && !feature(field)));
  return split > 0 ? [fields.slice(0, split), fields.slice(split)] : [fields];
}
