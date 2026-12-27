export type ProductAttachmentGroup = "drawing" | "image";

export interface ProductAttachmentFile {
  name: string;
  type: "application/pdf" | "image/png" | "image/jpeg";
  size: number;
  data: string;
}

export interface ProductAttachmentUnavailable {
  field: "drawingFileName" | "imageFileNames";
  name: string;
  message: string;
}

export interface ProductAttachmentsResponse {
  code: string;
  version: number;
  drawingFiles: ProductAttachmentFile[];
  imageFiles: ProductAttachmentFile[];
  unavailable: ProductAttachmentUnavailable[];
}

export const PRODUCT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const PRODUCT_ATTACHMENTS_TOTAL_BYTES = 11 * 1024 * 1024;
export const productAttachmentFields = {
  drawing: { name: "drawingFileName", data: "drawingFileData", maxFiles: 1 },
  image: { name: "imageFileNames", data: "imageFileData", maxFiles: 5 }
} as const;

export function productAttachmentGroup(field: string): ProductAttachmentGroup | null {
  if (field === "drawingFileName") return "drawing";
  if (field === "imageFileNames") return "image";
  return null;
}

function validateNameAndType(name: string, type: string, group: ProductAttachmentGroup) {
  if (!name.trim() || name !== name.trim() || name.length > 255 || /[\\/\p{Cc}\p{Cf}]/u.test(name)) {
    throw new Error("文件名不能为空、含首尾空格、超过255个字符或包含路径及控制字符。");
  }
  const extension = name.split(".").pop()?.toLowerCase();
  const valid = group === "drawing"
    ? extension === "pdf" && type === "application/pdf"
    : (extension === "png" && type === "image/png")
      || ((extension === "jpg" || extension === "jpeg") && type === "image/jpeg");
  if (!valid) throw new Error("文件扩展名和类型必须一致：图纸仅支持PDF，图片仅支持PNG/JPEG。");
}

export function validateProductAttachment(value: unknown, group: ProductAttachmentGroup): ProductAttachmentFile {
  if (!value || typeof value !== "object") throw new Error("附件内容格式不正确，请重新上传。");
  const file = value as Record<string, unknown>;
  if (typeof file.name !== "string" || typeof file.type !== "string" || typeof file.data !== "string"
    || typeof file.size !== "number" || !Number.isInteger(file.size) || file.size <= 0 || file.size > PRODUCT_ATTACHMENT_MAX_BYTES) {
    throw new Error("附件不能为空，且每个文件不得超过 10 MB。");
  }
  validateNameAndType(file.name, file.type, group);
  const prefix = `data:${file.type};base64,`;
  if (!file.data.startsWith(prefix)) throw new Error("附件内容类型与声明类型不一致。");
  const encoded = file.data.slice(prefix.length);
  if (encoded.length > 4 * Math.ceil(PRODUCT_ATTACHMENT_MAX_BYTES / 3)
    || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw new Error("附件编码不正确或超过大小限制。");
  }
  const bytes = atob(encoded);
  if (bytes.length !== file.size || btoa(bytes) !== encoded) throw new Error("附件实际大小或编码与声明不一致。");
  const signature = file.type === "application/pdf"
    ? bytes.startsWith("%PDF-")
    : file.type === "image/png"
      ? bytes.startsWith("\x89PNG\r\n\x1a\n")
      : bytes.startsWith("\xff\xd8\xff");
  if (!signature) throw new Error("文件内容与PDF/PNG/JPEG格式不符，请重新选择。");
  return { name: file.name, type: file.type as ProductAttachmentFile["type"], size: file.size, data: file.data };
}

export function validateProductAttachmentGroup(values: unknown, group: ProductAttachmentGroup): ProductAttachmentFile[] {
  if (!Array.isArray(values) || values.length > productAttachmentFields[group].maxFiles) {
    throw new Error(group === "drawing" ? "图纸最多1份PDF。" : "图片最多5张。");
  }
  return values.map(value => validateProductAttachment(value, group));
}

export function validateProductAttachmentTotal(drawing: ProductAttachmentFile[], images: ProductAttachmentFile[]) {
  if ([...drawing, ...images].reduce((total, file) => total + file.size, 0) > PRODUCT_ATTACHMENTS_TOTAL_BYTES) {
    throw new Error("图纸和图片合计不得超过 11 MB。");
  }
}

export async function readProductAttachmentFiles(files: File[], group: ProductAttachmentGroup) {
  if (!files.length || files.length > productAttachmentFields[group].maxFiles) {
    throw new Error(group === "drawing" ? "图纸请选择1份PDF。" : "图片每次最多选择5张。");
  }
  for (const file of files) {
    validateNameAndType(file.name, file.type, group);
    if (!file.size || file.size > PRODUCT_ATTACHMENT_MAX_BYTES) throw new Error("附件不能为空，且每个文件不得超过 10 MB。");
  }
  if (files.reduce((total, file) => total + file.size, 0) > PRODUCT_ATTACHMENTS_TOTAL_BYTES) {
    throw new Error("图纸和图片合计不得超过 11 MB。");
  }
  const results = await Promise.allSettled(files.map(file => new Promise<ProductAttachmentFile>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("附件读取失败，请重新选择；原附件未改变。"));
    reader.onabort = () => reject(new Error("附件读取已取消，原附件未改变。"));
    reader.onload = () => {
      try {
        resolve(validateProductAttachment({ name: file.name, type: file.type, size: file.size, data: reader.result }, group));
      } catch (error) { reject(error); }
    };
    reader.readAsDataURL(file);
  })));
  const rejected = results.find(result => result.status === "rejected");
  if (rejected?.status === "rejected") throw rejected.reason;
  return results.map(result => (result as PromiseFulfilledResult<ProductAttachmentFile>).value);
}

export function productAttachmentBlob(file: ProductAttachmentFile) {
  const bytes = atob(file.data.slice(file.data.indexOf(",") + 1));
  const content = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) content[index] = bytes.charCodeAt(index);
  return new Blob([content], { type: file.type });
}
