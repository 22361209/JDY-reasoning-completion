import type { FieldDefinition } from "../../components/fields/types";

export function isAcceptedFile(field: FieldDefinition, file: File) {
  if (!field.accept) {
    return true;
  }
  const fileName = file.name.toLowerCase();
  const fileType = file.type.toLowerCase();
  return field.accept.split(",").map((item) => item.trim().toLowerCase()).some((rule) => {
    if (!rule) {
      return false;
    }
    if (rule.startsWith(".")) {
      return fileName.endsWith(rule);
    }
    if (rule.endsWith("/*")) {
      return fileType.startsWith(rule.slice(0, -1));
    }
    return fileType === rule;
  });
}

export function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.onabort = () => reject(new Error("文件读取已取消"));
    reader.readAsDataURL(file);
  });
}

export async function encodeAttachments(field: FieldDefinition, files: File[]) {
  const maxFiles = field.maxFiles ?? (field.multiple ? files.length : 1);
  if (files.length > maxFiles) throw new Error(field.label + "最多上传 " + maxFiles + " 个文件。");
  const rejected = files.find(file => !isAcceptedFile(field, file));
  if (rejected) throw new Error(field.label + "文件格式不符合要求：" + rejected.name);
  const encoded = await Promise.all(files.map(async file => ({
    name: file.name, type: file.type, size: file.size, data: await readFileAsDataUrl(file)
  })));
  return { names: files.map(file => file.name).join("; "), data: JSON.stringify(encoded) };
}
