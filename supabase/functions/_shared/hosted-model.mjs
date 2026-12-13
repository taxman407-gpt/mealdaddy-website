// Server-only model routing. Configuration is read on each hosted request.
export const SAFE_HOSTED_MODEL = "gpt-5.6-luna";
export const MODEL_FEATURES = ["default","meal_estimate","meal_planning","menu_photo","restaurant_search","restaurant_recommendation","recipe_recreation","analyze_saved_food","adjust_leftovers","summarize_feedback"];
export const MODEL_ENVIRONMENTS = ["production","beta"];
export function validModelId(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(value);
}
export async function hostedModel(admin, environment, feature) {
  if (!MODEL_ENVIRONMENTS.includes(environment) || !MODEL_FEATURES.includes(feature)) throw new Error("Invalid hosted AI route");
  try {
    const {data,error} = await admin.from("ai_model_routes").select("feature,model").eq("environment",environment).in("feature",["default",feature]);
    if (error || !Array.isArray(data)) throw new Error("Configuration unavailable");
    const specific = data.find(row=>row.feature===feature)?.model;
    const fallback = data.find(row=>row.feature==="default")?.model;
    return validModelId(specific) ? specific : validModelId(fallback) ? fallback : SAFE_HOSTED_MODEL;
  } catch {
    console.warn("Hosted model configuration unavailable; using safe default", environment, feature);
    return SAFE_HOSTED_MODEL;
  }
}
