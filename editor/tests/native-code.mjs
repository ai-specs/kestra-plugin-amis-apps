import {expect} from '@playwright/test';
import {assertNativeSchemaPreserved} from './native-schema.mjs';

const codeTab = '.editor-tab-icon:has(svg.icon-editor-code)';
const codeInput = '.ae-CodePanel textarea.inputarea';

export async function openNativeCode(page) {
  const input = page.locator(codeInput);
  const readonlyPanel = page.locator('.ae-CodePanel.readonly-code');
  if (await readonlyPanel.count()) {
    await expect(input).toBeVisible();
    return input;
  }
  if (!await input.isVisible()) await page.locator(codeTab).click();
  await expect(input).toBeVisible();
  return input;
}

async function withClipboard(page, action) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin
  });
  const previous = await page.evaluate(() => navigator.clipboard.readText());
  try {
    return await action();
  } finally {
    await page.evaluate(text => navigator.clipboard.writeText(text), previous);
  }
}

async function copyNativeCode(page, input) {
  await input.focus();
  await input.press('ControlOrMeta+A');
  if (await input.inputValue() === '') return '';
  const marker = `native-code-${Date.now()}-${Math.random()}`;
  await page.evaluate(text => navigator.clipboard.writeText(text), marker);
  await input.press('ControlOrMeta+C');
  let text;
  await expect.poll(async () => {
    text = await page.evaluate(() => navigator.clipboard.readText());
    return text !== marker;
  }).toBe(true);
  return text;
}

export async function readNativeCode(page) {
  const input = await openNativeCode(page);
  return withClipboard(page, () => copyNativeCode(page, input));
}

export async function fillNativeCode(page, text) {
  if (typeof text !== 'string') throw new TypeError('Native Code text must be a string');
  const input = await openNativeCode(page);
  await withClipboard(page, async () => {
    await input.focus();
    await input.press('ControlOrMeta+A');
    if (text) {
      await page.evaluate(value => navigator.clipboard.writeText(value), text);
      await input.press('ControlOrMeta+V');
    } else {
      await input.press('Backspace');
    }
    let validJson=false;try{JSON.parse(text);validJson=true;}catch{}
    if(validJson){
      await expect.poll(async()=>{
        const actual=await copyNativeCode(page,input);
        try{assertNativeSchemaPreserved(actual,text);return true;}catch{return false;}
      },{message:'Native Code must preserve requested schema content'}).toBe(true);
    }else{
      await expect.poll(() => copyNativeCode(page, input)).toBe(text.replaceAll('\r\n', '\n'));
    }
  });
  return input;
}
