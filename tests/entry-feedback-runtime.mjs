import assert from 'node:assert/strict';
import {initializeEntryFeedback,observeEstimateRequest,reportSavedEstimate} from '../app/entry-reliability.js';

class Element extends EventTarget{
 constructor(tag='div'){super();this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this._text='';this.value='';this.disabled=false;this.files=[];}
 setAttribute(name,value){this.attributes[name]=String(value);}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;this._text='';}
 set textContent(value){this._text=String(value);this.children=[];}
 get textContent(){return this._text+this.children.map(child=>child.textContent).join(' ');}
 querySelectorAll(){return controls;}
 after(node){panel=node;}
 focus(){}
}
let panel;
const form=new Element('form'),input=new Element('input'),photo=new Element('input'),button=new Element('button'),category=new Element('select');
const controls=[input,photo,category];
const elements=new Map([['#entry-form',form],['#quick-entry',input],['#photo-input',photo],['#log-entry',button],['#meal-label',category]]);
const observers=[];
globalThis.document={querySelector:selector=>elements.get(selector)||null,createElement:tag=>new Element(tag),head:new Element('head')};
globalThis.MutationObserver=class{constructor(callback){this.callback=callback;}observe(target){observers.push({target,callback:this.callback});}};
initializeEntryFeedback();
const numbers={calories:210,protein_g:12,carbs_g:18,net_carbs_g:15,fat_g:10,fiber_g:3};
const response={ok:true,estimate:{...numbers,calories:999}};
const row={id:'saved-entry',status:'estimated',nutrition_estimate:{...numbers}};
let requests=0;

async function submit(){
 input.value='Synthetic meal';category.value='Lunch';
 form.dispatchEvent(new Event('submit',{cancelable:true}));
 button.disabled=true;
 await new Promise(resolve=>setTimeout(resolve,0));
}
async function release(){
 button.disabled=false;
 observers.find(observer=>observer.target===button).callback();
 await Promise.resolve();
}
async function calculate(error=null){return observeEstimateRequest(async()=>{requests++;return{data:error?null:response,error};},{entryId:row.id,saveFavorite:false});}

await submit();await calculate();
assert.equal(panel.dataset.phase,'loading','HTTP success alone must not produce green success');
assert.match(panel.textContent,/Checking the saved nutrition estimate/);
reportSavedEstimate({entryId:row.id,savedEntry:{...row,status:'pending_estimate'},data:response});
assert.equal(panel.dataset.phase,'error');
assert.doesNotMatch(panel.textContent,/Nutrition estimate ready/);
await release();

await submit();await calculate();
reportSavedEstimate({entryId:'other-entry',savedEntry:{...row,id:'other-entry'},data:response});
assert.equal(panel.dataset.phase,'loading','Another entry cannot confirm the current submission');
reportSavedEstimate({entryId:row.id,savedEntry:row,data:response});
assert.equal(panel.dataset.phase,'success');
assert.match(panel.textContent,/210 cal/,'Feedback uses persisted nutrition, not an earlier response');
assert.doesNotMatch(panel.textContent,/999 cal/);
await release();

await submit();await calculate(new Error('Browser response timed out'));
assert.equal(panel.dataset.phase,'error');
reportSavedEstimate({entryId:row.id,savedEntry:row});
assert.equal(panel.dataset.phase,'success','An authoritative saved result can resolve a response timeout');
await release();

await submit();await calculate();
await release();
assert.equal(panel.dataset.phase,'error','Ending without persisted confirmation cannot leave a successful or loading panel');
assert.match(panel.textContent,/was not confirmed/);
assert.equal(requests,4,'Feedback never retries requests');

assert.equal(reportSavedEstimate({entryId:row.id,savedEntry:{...row,nutrition_estimate:{calories:210}}}),false);
assert.equal(reportSavedEstimate({entryId:row.id,savedEntry:{...row,id:'wrong-row'}}),false);
delete globalThis.document;delete globalThis.MutationObserver;
console.log('Entry feedback: saved-result confirmation, pending rejection, event correlation, persisted values, and no automatic retries passed.');
