// Reapply saved, user-confirmed component percentages to a fresh full-portion estimate.
export const reviewedNutrients = ["calories","protein_g","carbs_g","net_carbs_g","fat_g","fiber_g","sodium_mg","added_sugar_g","saturated_fat_g","hydration_ounces"];
const clone = value => JSON.parse(JSON.stringify(value));
const key = value => String(value || "").replace(/\s*\([\d.]+% eaten\)\s*$/i,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const valid = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const round = value => Math.round(value * 10000) / 10000;
export function reviewedPortionContext(snapshot, decisions = []) {
  if (!snapshot) return null;
  const overall = snapshot.overall_percent_eaten;
  if (!valid(overall)) throw new Error("The saved meal portion needs review.");
  const base = Array.isArray(snapshot.original_estimate?.components) ? snapshot.original_estimate.components : [];
  const indexes = Array.isArray(snapshot.component_percentages) ? snapshot.component_percentages : [];
  const prior = base.map((c,i)=>{
    const row = indexes.find(p=>p.component_index === i);
    const percent = row ? row.percent_eaten : overall;
    if (!valid(percent) || !key(c.name)) throw new Error("A saved food portion needs review.");
    return {name:String(c.name).slice(0,200),percent};
  });
  const reviewed = (Array.isArray(decisions) ? decisions : []).filter(d=>d&&["add","exclude","correct"].includes(d.choice)).slice(0,30);
  return {overall,prior,reviewed};
}
export function applyReviewedPortions(estimate, context) {
  if (!context) return estimate;
  const {overall,prior,reviewed}=context;
  const base=clone(estimate);
  delete base.leftover_adjustment;
  delete base.portion_review_pending;
  delete base.portion_review_needed;
  const items=Array.isArray(base.components)?base.components:[];
  const used=new Set(), uncertain=[];
  const percentages=items.map((item,index)=>{
    const name=key(item.name);
    const direct=prior.filter(p=>key(p.name)===name);
    const decision=reviewed.find(d=>d.choice!=="exclude"&&key(d.choice==="correct"?d.correction:d.name)===name);
    const corrected=decision?.choice==="correct"?prior.filter(p=>key(p.name)===key(decision.name)):[];
    const candidates=direct.length?direct:corrected;
    let percent;
    if (valid(decision?.percent_eaten)) percent=decision.percent_eaten;
    else if(candidates.length===1){percent=candidates[0].percent;}
    else {
      percent=overall;
      uncertain.push(String(item.name));
    }
    if(candidates.length===1)used.add(candidates[0]);
    return {component_index:index,percent_eaten:percent};
  });
  for(const p of prior) if(!used.has(p)&&p.percent!==overall&&!reviewed.some(d=>d.choice==="exclude"&&key(d.name)===key(p.name)))uncertain.push(p.name);
  estimate.components=items.map((item,i)=>{
    const result={...item};
    const factor=percentages[i].percent_eaten/100;
    for(const field of reviewedNutrients)if(typeof item[field]==="number")result[field]=round(item[field]*factor);
    return result;
  });
  for(const field of reviewedNutrients){
    estimate[field]=items.length?round(estimate.components.reduce((sum,c)=>sum+Number(c[field]||0),0)):round(Number(base[field]||0)*overall/100);
  }
  const scored=estimate.components.filter((c,i)=>percentages[i].percent_eaten>0&&typeof c.inflammation_score==="number"&&c.inflammation_score>=1&&c.inflammation_score<=10);
  if(!estimate.photo_review?.length&&scored.length){
    const total=scored.reduce((sum,c)=>sum+Math.max(1,c.calories||0),0);
    estimate.inflammation_score=Math.round(scored.reduce((sum,c)=>sum+c.inflammation_score*Math.max(1,c.calories||0),0)/total*10)/10;
    estimate.inflammation_summary="Composition reflects the reviewed portions of the meal.";
  }
  if(!estimate.components.some((c,i)=>percentages[i].percent_eaten>0)&&overall===0){estimate.consumed_fraction=0;delete estimate.inflammation_score;}
  estimate.calculation_method="sum_of_reviewed_portion_components";
  estimate.portion_calculation="reviewed_item_percentages_applied_once";
  estimate.leftover_adjustment={version:1,overall_percent_eaten:overall,component_percentages:percentages,confidence:uncertain.length?"low":"medium",summary:"Saved food percentages reapplied after recalculation.",adjusted_at:new Date().toISOString(),original_estimate:base};
  if(uncertain.length){
    estimate.portion_review_needed=[...new Set(uncertain)].slice(0,15);
    estimate.confidence="low";
    estimate.note=("Review portions for new or renamed foods: "+estimate.portion_review_needed.join(", ")+". The reviewed overall percentage was used where no item percentage matched. "+(estimate.note||"")).slice(0,500);
  }
  return estimate;
}
