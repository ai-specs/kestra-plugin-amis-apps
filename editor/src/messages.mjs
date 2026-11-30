import english from './locales/en.json' with {type:'json'};
import chinese from './locales/zh_CN.json' with {type:'json'};
export function messages(locale){return ({...english,...chinese})[locale]||english.en;}
