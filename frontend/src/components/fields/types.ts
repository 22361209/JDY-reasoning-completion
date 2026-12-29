export interface FieldLookupDefinition {
  listKey: string;
  valueField?: string;
  displayFields?: string[];
  searchFields?: string[];
  strict?: boolean;
  pageSize?: number;
  createListKey?: string;
}

export interface FieldOptionDefinition {
  value: string;
  label: string;
}

export type FieldOption = string | FieldOptionDefinition;

export interface FieldDefinition {
  inputmode?: "numeric";
  name: string;
  label: string;
  placeholder?: string;
  testId?: string;
  reference?: "employee" | "department";
  segmented?: boolean;
  options?: FieldOption[];
  suggestions?: string[];
  strictSuggestions?: boolean;
  lookup?: FieldLookupDefinition;
  section?: string;
  type?: "text" | "date" | "number" | "textarea" | "checkbox" | "file";
  step?: string;
  min?: number;
  max?: number;
  accept?: string;
  multiple?: boolean;
  maxFiles?: number;
  fileDataName?: string;
  span?: 1 | 2 | 3;
  required?: boolean;
  readonly?: boolean;
  readonlyWhenEditing?: boolean;
  defaultValue?: string;
  hidden?: boolean;
}

export interface FieldLookupOption {
  value: string;
  label: string;
  secondary: string;
  searchText: string;
}
