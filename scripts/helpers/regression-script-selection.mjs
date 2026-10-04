import { createHash } from "node:crypto";
import path from "node:path";

// Selection only: execution, failure handling and cleanup stay in the runner.
export function parseRegressionScriptSelection(args) {
  const onlyScripts = [];
  const remainingArgs = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument.startsWith("--only=")) throw new Error("Use --only <manifest-script> for each selected script");
    if (argument !== "--only") {
      remainingArgs.push(argument);
      continue;
    }
    const script = args[++index];
    if (!script || script.startsWith("-") || !script.trim()) throw new Error("--only requires one manifest script path");
    if (onlyScripts.includes(script)) throw new Error(`Duplicate --only script: ${script}`);
    onlyScripts.push(script);
  }
  return { onlyScripts, remainingArgs };
}

export function selectRegressionScripts(availableScripts, requestedScripts, tier) {
  for (const script of requestedScripts) {
    if (!availableScripts.includes(script)) throw new Error(`--only script is not part of tier ${tier}: ${script}`);
  }
  if (!requestedScripts.length) return [...availableScripts];
  const requested = new Set(requestedScripts);
  return availableScripts.filter((script) => requested.has(script));
}

export function regressionScriptSelectionSuffix(selectedScripts) {
  if (selectedScripts.length === 1) return `-only-${path.basename(selectedScripts[0], ".mjs")}`;
  const digest = createHash("sha256").update(JSON.stringify(selectedScripts)).digest("hex").slice(0, 16);
  return `-selected-${selectedScripts.length}-${digest}`;
}
