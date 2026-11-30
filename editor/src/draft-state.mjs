import {mergeVisual} from './offline.mjs';
export function visualDraft(original,edited){return JSON.stringify(mergeVisual(original,edited),null,2);}
export function saveEnabled(file,draft,busy){return !!file?.canWrite&&!busy&&draft!==(file.baseline??file.text);}
