import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {mealPhotoPaths,photoMetadata} from '../app/meal-photos.js';

const source=readFileSync('app/app.js','utf8');
const marker='$("#ledger-list").addEventListener("submit", async (event) => {';
const start=source.indexOf(marker,source.indexOf('  const review = event.target.closest("[data-photo-review]");'));
const end=source.indexOf('\nfunction hideSavedFoodMatchPrompt()',start);
assert.ok(start>=0&&end>start);
const helpers=['removeSavedDraft','refreshLedgerAfterSave'].map(name=>source.match(new RegExp(`^async function ${name}\\([^]*?^}\\n`,'m'))[0]).join('\n');
const nutrients={calories:200,protein_g:10,carbs_g:20,net_carbs_g:17,fat_g:8,fiber_g:3};

async function exercise({connection=false,description='Changed meal',category='Lunch',files=true,analyze=false,portionOnly=false,cleanupFailure=false,refreshFailure=false}={}){
 const entry={id:'synthetic-meal',kind:'meal',description:'Original meal',status:'estimated',nutrition_estimate:{...nutrients}};
 const original=structuredClone(entry);
 const calls=[],messages=[];
 let handler,payload,retryOptions;
 const button={disabled:false},status={textContent:''};
 const photo={name:'synthetic.jpg',type:'image/jpeg'};
 const form={dataset:{editForm:entry.id},mealPhotoFiles:files?[photo]:[],elements:{analyze_photos:{checked:analyze}},values:{description,entry_category:category,consumed_percentage:'100'},querySelector:selector=>selector.includes('button')?button:status};
 const query={update(value){calls.push('update');payload=value;return this;},eq(){return this;},is(){return this;},select(){return this;},maybeSingle(){return{then(resolve,reject){return Promise.resolve({data:{id:entry.id},error:null}).then(resolve,reject);}};}};
 const context={
  $:()=>({addEventListener:(_,fn)=>handler=fn,textContent:""}),entryById:()=>entry,user:{id:'synthetic-owner'},
  FormData:class{constructor(value){this.values=value.values;}get(key){return this.values[key];}},
  entryCategories:['Breakfast','Lunch','Dinner','Hydration'],mealDescriptionWithPortion:value=>value,
  hydrationOunces:()=>16,hydrationNeedsNutritionEstimate:value=>!value.includes('plain water'),
  scaleSavedMealPortion:()=>portionOnly?{...nutrients,calories:100}:null,
  mealPhotoPaths,photoMetadata,crypto:{randomUUID:()=> 'new-edit-revision'},
  prepareMemberAiConnection:async()=>{calls.push('preflight');if(!connection)throw new Error('Choose your beta AI connection');},
  saveOpenEditDrafts:()=>calls.push('preserveDraft'),toast:value=>messages.push(value),
  uploadMealPhotos:async()=>{calls.push('upload');return['synthetic-owner/new-photo.jpg'];},
  supabase:{from:()=>query,storage:{from:()=>({remove:async()=>({error:null})})}},
  draftNavigation:{close:()=>calls.push('closeDraft')},
  mealDrafts:{remove:async()=>{calls.push('removeDraft');if(cleanupFailure)throw new Error('Draft cleanup failed');}},
  loadLedger:async()=>{calls.push('refresh');if(refreshFailure)throw new Error('Refresh failed');},
  retryEstimateEntry:async(id,options)=>{assert.equal(id,entry.id);calls.push('estimate');retryOptions=options;}
 };
 vm.runInNewContext(helpers+'\n'+source.slice(start,end),context);
 await handler({preventDefault(){},target:{closest:()=>form}});
 assert.deepEqual(entry,original,'The original row remains unchanged until an authoritative reload/readback');
 return{calls,messages,payload,retryOptions,button,status,form,photo};
}

for(const options of [{},{description:'Original meal',analyze:true},{category:'Hydration',description:'16 oz coffee',files:false}]){
 const result=await exercise(options);
 assert.deepEqual(result.calls,['preflight','preserveDraft']);
 assert.equal(result.payload,undefined,'An unavailable connection cannot discard the saved estimate');
 assert.equal(result.button.disabled,false);
 assert.match(result.messages[0],/have not been saved/);
 if(options.files!==false)assert.equal(result.form.mealPhotoFiles[0],result.photo);
}
for(const options of [{cleanupFailure:true},{refreshFailure:true},{cleanupFailure:true,refreshFailure:true}]){
 const result=await exercise({connection:true,...options});
 assert.deepEqual(result.calls,['preflight','upload','update','closeDraft','removeDraft','refresh','estimate']);
 assert.equal(result.payload.status,'pending_estimate');
 assert.equal(result.retryOptions.savedEntry.status,'pending_estimate');
 assert.equal(result.retryOptions.savedEntry.description,'Changed meal');
 assert.equal(result.retryOptions.savedEntry.id,'synthetic-meal');
}
for(const options of [{portionOnly:true,files:false},{category:'Hydration',description:'16 oz plain water',files:false},{description:'Original meal',category:'Dinner',files:false}]){
 const result=await exercise(options);
 assert.equal(result.calls.includes('preflight'),false,'Portion, plain-water, and label-only edits do not need AI');
 assert.equal(result.calls.includes('estimate'),false);
 assert.equal(result.calls.filter(call=>call==='update').length,1);
 assert.notEqual(result.payload.status,'pending_estimate');
}
console.log('Entry edit recovery: connection-before-write, retained drafts, post-save failures, and non-AI edit exceptions passed.');

const breakfast = await exercise({description:'Original meal',category:'Breakfast',files:false});
assert.equal(breakfast.payload.meal_label,'Breakfast');
assert.ok(breakfast.messages.includes('Saved as Breakfast.'));
