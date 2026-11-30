import {makeTranslator,extendLocale,setDefaultLocale,resolveVariable} from 'amis-core';
import contract from '../../ui/.host-sdk/contract.json';
import {requirePublishedPreferences,resolvePreferences} from '../../ui/src/preferences.mjs';
const descriptor=requirePublishedPreferences(contract);
export function currentLocale(){
  const preference=resolvePreferences(descriptor,{theme:localStorage.getItem(descriptor.theme.key),
    lang:localStorage.getItem(descriptor.locale.key),systemDark:matchMedia(descriptor.theme.mediaQuery).matches});
  return preference.locale==='zh_CN'?'zh-CN':'en-US';
}
export function i18n(key,data){return makeTranslator(currentLocale())(key,data);}
export const appI18n=i18n;
export {extendLocale};
export function setLocale(locale){
  localStorage.setItem(descriptor.locale.key,locale==='zh-CN'?'zh_CN':'en');
  setDefaultLocale(currentLocale());
}
export function translate(value,props={}){
  const translated=props.key?i18n(props.key,props.data):value;
  return String(translated===props.key?value:translated).replace(/\{\{([^}]+)\}\}/g,(_match,key)=>String(resolveVariable(key,props.data||{})??''));
}
setDefaultLocale(currentLocale());
