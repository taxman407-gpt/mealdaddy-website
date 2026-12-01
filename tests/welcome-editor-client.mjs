import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync('app/welcome-email.js','utf8').replace(/^import .*;\n/,'');
async function editor({draft='Saved draft {{signInUrl}}',active='Earlier message {{signInUrl}}',failAction=null,publishResponseLost=false}={}){
 const elements=new Map(),calls=[];
 const element=selector=>{
  if(!elements.has(selector))elements.set(selector,{value:'',textContent:'',disabled:false,hidden:false,dataset:{},events:{},addEventListener(name,fn){this.events[name]=fn;}});
  return elements.get(selector);
 };
 let stored={revision:7,active_version:2,draft_subject:'Welcome',active_subject:'Welcome',draft_body:draft,active_body:active,updated_at:'2026-12-01T19:38:26Z'};
 const context=vm.createContext({
  document:{querySelector:element},window:{addEventListener(){}},Date,
  requireSession:async()=>({user:{id:'fixture-owner'}}),
  invokeAuthenticated:async(name,{body})=>{
   calls.push(structuredClone(body));
   if(body.action===failAction)return{error:new Error('This template changed in another window. Your text has been kept here.')};
   if(body.action!=='view'){
    assert.equal(body.revision,stored.revision,'save and activation must use the returned revision');
    stored={...stored,revision:stored.revision+1};
    if(body.action==='save_draft')Object.assign(stored,{draft_subject:body.template.subject,draft_body:body.template.body});
    if(body.action==='publish'){
     Object.assign(stored,{active_subject:stored.draft_subject,active_body:stored.draft_body,active_version:stored.active_version+1});
     if(publishResponseLost)return{error:new Error('The response was interrupted.')};
    }
   }
   return{data:{ok:true,channel:'beta',template:structuredClone(stored)}};
  }
 });
 const api=await vm.runInContext(`(async()=>{${source}\nreturn {save,preview};})()`,context);
 return{...api,element,calls,fail:action=>{failAction=action;},get stored(){return stored;}};
}

let page=await editor();
assert.match(page.element('#welcome-draft-state').textContent,/saved.*not the active email/);
assert.equal(page.element('#welcome-publish').disabled,false);
page.element('#welcome-body').value='New owner message {{signInUrl}}';
page.preview();
assert.match(page.element('#welcome-draft-state').textContent,/unsaved changes/);
await Promise.all([page.save(true),page.save(true)]);
assert.deepEqual(page.calls.map(c=>c.action),['view','save_draft','publish']);
assert.equal(page.stored.active_body,'New owner message {{signInUrl}}');
assert.equal(page.element('#welcome-publish').disabled,true);
assert.match(page.element('#welcome-status').textContent,/saved and active/);

page=await editor();
await page.save(true);
assert.deepEqual(page.calls.map(c=>c.action),['view','publish'],'an already saved draft needs one activation request');

page=await editor({failAction:'save_draft'});
page.element('#welcome-body').value='Keep this unsaved text {{signInUrl}}';
await page.save(true);
assert.deepEqual(page.calls.map(c=>c.action),['view','save_draft']);
assert.equal(page.element('#welcome-body').value,'Keep this unsaved text {{signInUrl}}');
assert.match(page.element('#welcome-draft-state').textContent,/unsaved changes/);
assert.equal(page.element('#welcome-fields').disabled,false);

page=await editor({failAction:'publish'});
page.element('#welcome-body').value='Safely stored draft {{signInUrl}}';
await page.save(true);
assert.equal(page.stored.draft_body,'Safely stored draft {{signInUrl}}');
assert.notEqual(page.stored.active_body,page.stored.draft_body);
assert.match(page.element('#welcome-status').textContent,/Activation could not be confirmed/);
assert.match(page.element('#welcome-draft-state').textContent,/Activation could not be confirmed/);
assert.equal(page.element('#welcome-active-title').textContent,'Last known active message');
assert.equal(page.element('#welcome-publish').disabled,true);
await page.save(true);
assert.deepEqual(page.calls.map(c=>c.action),['view','save_draft','publish'],'uncertain activation needs a fresh read before retry');

page=await editor({publishResponseLost:true});
await page.save(true);
assert.equal(page.stored.active_body,'Saved draft {{signInUrl}}','the server committed before its response was lost');
assert.equal(page.element('#welcome-body').value,'Saved draft {{signInUrl}}');
assert.equal(page.element('#welcome-active-title').textContent,'Last known active message');
assert.match(page.element('#welcome-status').textContent,/Activation could not be confirmed/);
assert.equal(page.element('#welcome-publish').disabled,true);
page.element('#welcome-body').value='Later unsaved edits {{signInUrl}}';
page.fail('save_draft');
await page.save(false);
assert.equal(page.element('#welcome-body').value,'Later unsaved edits {{signInUrl}}');
assert.equal(page.element('#welcome-publish').disabled,true,'a later failed save cannot resolve earlier activation uncertainty');
assert.match(page.element('#welcome-status').textContent,/Activation could not be confirmed/);

page=await editor();
page.element('#welcome-body').value='Draft only {{signInUrl}}';
await page.save(false);
assert.deepEqual(page.calls.map(c=>c.action),['view','save_draft']);
assert.equal(page.stored.active_body,'Earlier message {{signInUrl}}');
assert.match(page.element('#welcome-status').textContent,/Draft saved/);
console.log('Welcome editor client: one-click activation, duplicate lock, saved draft state and conflict/failure recovery passed.');
