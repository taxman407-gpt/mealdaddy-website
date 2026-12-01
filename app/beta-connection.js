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
export async function prepareBetaFunding(userId,readStatus){
 const funding=betaFunding(userId);
 if(!funding)return null;
 const providerName={openai:'OpenAI',anthropic:'Claude',gemini:'Gemini'}[funding.provider];
 const unavailableStatus=()=>connectionError(`${providerName} availability could not be verified. Check your connection and retry.`,'BETA_PROVIDER_READINESS_UNAVAILABLE',503);
 const actionable=error=>[401,403,429].includes(Number(error?.status||error?.context?.status));
 let result;
 try{result=await readStatus();}catch(error){if(actionable(error))throw error;throw unavailableStatus();}
 if(actionable(result?.error))throw result.error;
 const ready=result?.data?.providers?.[funding.provider];
 if(result?.error||result?.data?.ok!==true||typeof ready!=='boolean')throw unavailableStatus();
 if(!ready)throw connectionError(`${providerName} is not configured for this beta. Choose another connection or contact Steve before requesting an estimate.`,'BETA_PROVIDER_UNAVAILABLE',503);
 return funding;
}
