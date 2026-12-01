// Included only in the private-beta build. No credentials are stored here.
const sources=new Set(['hosted_openai','sponsor_anthropic','sponsor_gemini','personal']);
const connectionError=(message,code='AI_CONNECTION_REQUIRED',status=422)=>Object.assign(new Error(message),{code,status});
export function betaSource(userId){try{const value=localStorage.getItem(`mealdaddy-beta-source:${userId}`);return sources.has(value)?value:null;}catch{return null;}}
export function saveBetaSource(userId,value){
 if(value!==''&&!sources.has(value))throw connectionError('Choose a beta AI connection.');
 try{
  if(value==='')localStorage.removeItem(`mealdaddy-beta-source:${userId}`);
  else localStorage.setItem(`mealdaddy-beta-source:${userId}`,value);
 }catch{throw connectionError('Your browser could not save the AI connection. Allow site storage, then choose again.','AI_CONNECTION_STORAGE_UNAVAILABLE',503);}
}
export function betaFunding(userId){
 const source=betaSource(userId);
 if(!source)throw connectionError('Choose your beta AI connection under More → Beta AI connection first.');
 if(source==='hosted_openai')return {storage:'beta_hosted',provider:'openai'};
 return source==='personal'?null:{storage:'beta_sponsor',provider:source==='sponsor_anthropic'?'anthropic':'gemini'};
}
