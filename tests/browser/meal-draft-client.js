// Browser-only test double. All member data, uploads and ledger records are local to the tab.
const user = {id:"photo-fixture",email:"fixture@example.invalid",user_metadata:{first_name:"Photo Tester"}};
export const requireSession = async () => ({user});
const fixture = window.mealFixture = {rows:[],uploads:[]};
export const supabase = {
  auth:{onAuthStateChange(){}, getSession:async()=>({data:{session:{user}}})},
  storage:{from:()=>({upload:async path=>{fixture.uploads.push(path);return {error:null};}})},
  from(table) {
    let value = null;
    if (table === "profiles") value = {onboarding_completed_at:"2026-01-01",onboarding_data:{name:"Photo Tester"}};
    if (table === "subscriptions") value = {plan_key:"core",status:"active"};
    const query = {
      select(){return this;}, eq(){return this;}, gte(){return this;}, lt(){return this;},
      lte(){return this;}, in(){return this;}, order(){return this;}, range(){return this;}, limit(){return this;},
      maybeSingle:async()=>({data:value}), single:async()=>({data:value}),
      then(resolve,reject){return Promise.resolve({data:[]}).then(resolve,reject);},
      insert(row) {
        if (table !== "ledger_entries") throw Error("Unexpected fixture write to "+table);
        fixture.rows.push(row); value = {id:"fixture-entry"}; return this;
      }
    };
    return query;
  }
};
export async function invokeAuthenticated(name) {
  if (name === "coach-action") return {data:{restaurantPlan:{restaurant:"Taco Bell",
    options:[{title:"Cantina Chicken Bowl",order:"Chicken bowl",substitutions:["No rice"]}]}}};
  return {data:{}};
}
