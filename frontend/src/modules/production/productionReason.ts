import type ActionConfirm from "../../components/ActionConfirm.vue";

export function cleanProductionReason(text: string) {
  return text.replace(/^[\s\u001c-\u001f\u200b-\u200d]+|[\s\u001c-\u001f\u200b-\u200d]+$/gu, "");
}

export type ReasonDialog = Pick<InstanceType<typeof ActionConfirm>, "ask" | "cancel">;

export function askProductionReason(dialog: ReasonDialog | undefined, deleting: boolean) {
  return dialog?.ask("请填写操作原因，最多1000字。", true, deleting ? "danger" : "primary") ?? Promise.resolve("");
}
