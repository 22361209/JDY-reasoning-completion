export function cleanProductionReason(text: string) {
  return text.replace(/^[\s\u001c-\u001f\u200b-\u200d]+|[\s\u001c-\u001f\u200b-\u200d]+$/gu, "");
}

export function askProductionReason(impact = ""): Promise<string> {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.dataset.productionReason = "true";
    dialog.setAttribute("aria-label", "填写操作原因");
    dialog.innerHTML = '<form method="dialog"><label>操作原因（最多1000字）<br><textarea autofocus rows="5" cols="40"></textarea></label><p role="alert"></p><button value="cancel">取消</button> <button value="confirm">确认</button></form>';
    if (impact) {
      const summary = document.createElement("p");
      summary.textContent = impact;
      dialog.querySelector("form")!.prepend(summary);
    }
    const input = dialog.querySelector("textarea")!;
    dialog.querySelector("form")!.onsubmit = event => {
      if ((event.submitter as HTMLButtonElement)?.value !== "confirm") return;
      const value = cleanProductionReason(input.value);
      if (!value || value.length > 1000) {
        event.preventDefault();
        dialog.querySelector("p")!.textContent = "请填写操作原因，最多1000字。";
      }
    };
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm" ? cleanProductionReason(input.value) : "");
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
