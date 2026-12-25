import { analyzeSource as run } from "./analyzer";

export { analyzeSource } from "./analyzer";
export { parseCpp, getCppParser } from "./parser";
export { buildFunctionAnalysis, collectFunctionDefs, getFunctionName } from "./cfg";
export { buildPdg } from "./pdg";
export { collectDefUse, collectParameterNames, collectGlobalDefs } from "./variables";
export type * from "./types";

export default run;
