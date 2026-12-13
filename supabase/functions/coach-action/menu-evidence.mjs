// Menu choices are keyed to items read from a location's menu or supplied by the diner.
export const menuUnavailable = "I couldn’t verify menu items for this location. Take a photo of the menu, choose a menu photo, or paste item names to get suggestions.";

function clean(value) {
  return String(value ?? "").replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code) => {
    const n = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
  }).replace(/&(amp|quot|apos|nbsp|lt|gt|rsquo);/gi, (_, name) =>
    ({amp:"&", quot:'"', apos:"'", nbsp:" ", lt:"<", gt:">", rsquo:"’"})[name.toLowerCase()]
  ).replace(/\s+/g, " ").trim();
}

function words(value) {
  return clean(value).toLowerCase().normalize("NFKD").replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function addressWords(value) {
  const short = { west:"w", east:"e", south:"s", north:"n", street:"st", road:"rd", avenue:"ave", boulevard:"blvd", drive:"dr", lane:"ln", highway:"hwy", suite:"ste" };
  // Some location directories print both the postal abbreviation and state name.
  const address = clean(value).replace(/\b([A-Z]{2})\s*\([A-Za-z ]+\)(?=\s*,?\s*\d{5}\b)/g, "$1");
  return words(address).replace(/ (?:usa|united states(?: of america)?)$/, "").split(" ").map(word => short[word] || word).join(" ");
}

function plain(html) {
  return clean(html.replace(/<[^>]+>/g, " "));
}

export function webMenu(html, branch, context) {
  const name = clean(branch.name), address = clean(branch.address);
  if (!name || !/^\d+\s+\S+/.test(address) || address.length > 240) return [];
  const zip = context.match(/^(\d{5})(?:-\d{4})?\b/);
  if (zip && !new RegExp("\\b" + zip[1] + "\\b").test(address)) return [];
  const shortRequest = zip && context.slice(zip[0].length).trim();
  if (shortRequest && /^[\p{L}\p{N} '&.-]{2,55}$/u.test(shortRequest) &&
      !/\b(near|nearby|find|restaurants|food|dinner|lunch|breakfast|options?|around|want|at|low|carb|where|healthy|pizza places)\b/i.test(shortRequest) &&
      !(" " + words(name) + " ").includes(" " + words(shortRequest) + " ") && !words(shortRequest).startsWith(words(name) + " ")) return [];

  const visible = html.replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const identity = [...visible.matchAll(/<(title|h1)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => words(plain(m[2])));
  const addressText = " " + addressWords(plain(visible)) + " ";
  const locationZips = new Set([...plain(visible).matchAll(/\b[A-Z]{2}[,\s]+(\d{5})(?:-\d{4})?\b/g)].map(m=>m[1]));
  const fullAddress = addressWords(address);
  if (locationZips.size > 1 || !identity.some(s => (" "+s+" ").includes(" "+words(name)+" ")) ||
      fullAddress.split(" ").length < 4 || !addressText.includes(" "+fullAddress+" ")) return [];

  const items = new Map();
  function add(title, description = "", nutrition = null) {
    const item = clean(title);
    if (item.length < 2 || item.length > 160 || items.size >= 200) return;
    items.set(words(item), {name: item, description: clean(description).slice(0,300), restaurant: name, address, url: branch.url, source: "web", nutrition:structuredNutrition(nutrition)});
  }
  function walk(node, depth = 0) {
    if (!node || typeof node !== "object" || depth > 24) return;
    if ([node["@type"]].flat().includes("MenuItem") && typeof node.name === "string") add(node.name, node.description, node.nutrition);
    else for (const child of Object.values(node)) walk(child, depth + 1);
  }
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(match[1])); } catch { /* Other markup can still supply named menu items. */ }
  }
  for (const match of visible.matchAll(/<([\w-]+)\b[^>]*\bclass=["'][^"']*\b(?:menu-item-name|menu-item-title|item-title|menuItemName)\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi)) {
    const title = plain(match[2]);
    if (!items.has(words(title))) add(title);
  }
  if (URL.canParse(branch.url) && new URL(branch.url).origin === "https://locations.tacobell.com") {
    // The verified location page links each named product to its own order store.
    const links = [];
    const stores = new Set();
    for (const match of visible.matchAll(/<a\b[^>]*?\shref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi)) {
      const href = clean(match[1]);
      if (!URL.canParse(href)) continue;
      const url = new URL(href);
      const store = url.searchParams.get("store");
      if (url.origin !== "https://www.tacobell.com" || !/^\d+$/.test(store || "")) continue;
      if (/^\/food\/?$/.test(url.pathname)) stores.add(store);
      const product = url.pathname.match(/^\/food\/[a-z0-9-]+\/([a-z0-9-]+)\/?$/);
      const title = plain(match[2]);
      if (product && words(title) === words(product[1])) links.push({store, title});
    }
    if (stores.size === 1) {
      for (const link of links) if (stores.has(link.store) && !items.has(words(link.title))) add(link.title);
    }
  }
  return [...items.values()];
}

export function suppliedMenu(names, restaurant, source) {
  if (!Array.isArray(names)) return [];
  return [...new Set(names.filter(n=>typeof n === "string").map(clean).filter(n=>n.length >= 2 && n.length <= 160))]
    .slice(0,100).map(name=>({name, restaurant: clean(restaurant).slice(0,160) || "Restaurant", address:"", url:"", source, description:""}));
}

// A restaurant name such as "Pizza King" alone leaves salads and other dishes eligible.
export function pizzaFocusedRequest(context, catalog) {
  let request = " " + words(context) + " ";
  for (const name of new Set(catalog.map(item => words(item.restaurant)).filter(Boolean))) {
    request = request.replaceAll(" " + name + " ", " ");
  }
  if (/\b(?:no|avoid|except|skip|without|other than|besides)\s+(?:the\s+)?pizza\b|\b(?:or|and)\s+(?:a |some )?(?:salads?|wings?|pasta|sandwiches|subs?)\b|\b(?:salads?|wings?|pasta)\s+(?:or|and)\s+pizza\b/.test(request)) return false;
  return /\b(?:any|only|order|eat|want|craving|recommend|suggest|of|some|which|what|a|cauliflower|cheese|pepperoni) pizzas?\b|\bpizzas? (?:only|portion|that|options?|choices?|fits?|slices?)\b/.test(request) || /^\s*(?:\d{5} )?pizzas?\s*$/.test(request);
}

export function pizzaMenuItems(catalog) {
  return catalog.filter(item =>
    /\bpizzas?\b/i.test(item.category || "") ||
    (/\b(?:pizzas?|margherita|quattro formaggi)\b/i.test(item.name + " " + (item.description || "")) &&
    !/\b(?:salads?|subs?|wings?|sticks?|dips?|wraps?|cookies?|sandwich(?:es)?)\b/i.test(item.name)));
}

const nutrientKeys = ["calories", "protein_g", "carbs_g", "net_carbs_g", "fat_g", "fiber_g"];

// The source amounts describe one reference serving. Apply the share once, including
// when the restaurant publishes nutrition per slice rather than per whole pizza.
function restaurantPortion(option, published) {
  const numerator = option.servings_numerator ?? 1;
  const denominator = option.servings_denominator ?? 1;
  if (![numerator, denominator].every(n => Number.isInteger(n) && n >= 1 && n <= 16)) return null;
  const factor = numerator / denominator;
  const source = published || option;
  const basis = clean(published?.serving || option.reference_serving || option.portion || "one order");
  const fraction = numerator + "/" + denominator;
  const common = { "1/2": "Half", "1/3": "One third", "1/4": "One quarter", "2/3": "Two thirds", "3/4": "Three quarters" };
  const serving = factor === 1 ? basis : factor < 1
    ? (common[fraction] || fraction) + " of " + basis
    : (denominator === 1 ? numerator : fraction) + " × " + basis;
  const amounts = {};
  for (const key of nutrientKeys) {
    if (Number.isFinite(source[key])) amounts[key] = Math.round(source[key] * factor * 10) / 10;
  }
  return { serving, amounts, netCarbs: source.net_carbs_g * factor };
}

export function matchChoices(options, catalog, remainingCarbs = null) {
  const used = new Set(), choices = [];
  for (const option of Array.isArray(options) ? options : []) {
    if (!Number.isInteger(option?.item_id)) continue;
    const item = catalog[option.item_id];
    if (!item) continue;
    const key = [item.restaurant, item.address, item.name].map(words).join("|");
    if (used.has(key)) continue;
    const published = option.substitutions?.length ? null : item.nutrition;
    const portion = restaurantPortion(option, published);
    if (!portion) continue;
    const uncertainCrust = !published && /(?:cauliflower|keto|low[- ]carb|gluten[- ]free)/i.test([item.name, item.description, ...(option.substitutions || [])].join(" ")) &&
      /(?:pizza|crust|flatbread)/i.test([item.name, item.description, ...(option.substitutions || [])].join(" "));
    if (Number.isFinite(remainingCarbs)) {
      if (remainingCarbs === 0 && !published) continue;
      if (!uncertainCrust && portion.netCarbs > remainingCarbs) continue;
    }
    used.add(key);
    choices.push({...option, ...portion.amounts, menu_checked_on:item.checked || "", serving:portion.serving,
      why: uncertainCrust ? "This is a portion to consider. The crust nutrition at this location is unconfirmed, and sauce and toppings also count. Check those values before counting this pizza toward a carb target." : option.why,
      carbs_unverified:uncertainCrust, title:item.name, order:item.name, restaurant_name:item.restaurant, address:item.address,
      source_url:item.url, menu_source:item.source, evidence_type:published ? "restaurant_published" : "restaurant_estimate"});
    if (choices.length === 5) break;
  }
  return choices;
}

// Re-read the branch listing on each request. Stored links are starting points, never stored menus.
export function greenfieldPizzaKing(context) {
  return /\bpizza\s+king\b/i.test(context) && /\b(?:46140|greenfield)\b/i.test(context);
}
export const greenfieldListing = {name:"Pizza King", address:"237 W Main St, Greenfield, IN 46140", url:"https://www.allmenus.com/in/greenfield/730012-pizza-king/menu/"};

// Greenfield's ordering menu renders in JavaScript. These names and the 10-inch modifier
// were read from the merchant checkout. Expire this fallback rather than treating it as a live lookup.
export const greenfieldOrderUrl = "https://pizzaking.orderexperience.net/66218edfc9643bc766086809/menu";
export function checkedGreenfieldMenu(context, now = Date.now()) {
  if (!greenfieldPizzaKing(context) || now < Date.parse("2026-12-06") || now >= Date.parse("2026-12-13")) return [];
  const names = ["Create Your Own Pizza","Royal Feast","Veggie Feast","Pepperoni Feast","Meat Feast","Chicken Ranch Feast","Hawaiian Feast","Side Salad","Chef's Salad","Pasta Salad","King's Wings","Bread Stix","Garlic Bread","8-inch Original Giant Sub","8-inch Chicken Sub","8-inch BLT Sub","Stromboli Wrap-Up","Sub Wrap-Up","Create Your Own Wrap-Up"];
  const items = names.map((name, index) => ({name, category: index < names.indexOf("Side Salad") ? "Pizza" : "", address:greenfieldListing.address, restaurant:"Pizza King", url:greenfieldOrderUrl, source:"web", checked:"2026-12-06", description:""}));
  items.push({...items[0],name:'Create Your Own Pizza — 10" with Cauliflower Crust',description:"10-inch base with the cauliflower crust option selected. Carb count for this location is unverified.",url:greenfieldOrderUrl + "/66fec1c28a44a2fdf10e6052?id=66fec1c28a44a2fdf10e6053#item"});
  return items;
}

// The ordering page may expose the pizza and its selectable crust on different screens.
export function greenfieldMenuForRequest(context, catalog, now = Date.now()) {
  const onlyGreenfield = catalog.length > 0 && catalog.every(item =>
    words(item.restaurant) === "pizza king" && addressWords(item.address) === addressWords(greenfieldListing.address));
  const checked = checkedGreenfieldMenu(onlyGreenfield ? "46140 Pizza King" : context, now);
  if (!checked.length) return catalog;
  const merchant = catalog.filter(item => item.url.startsWith(greenfieldOrderUrl));
  if (!merchant.length) return checked;
  const modifier = checked.find(item => item.name.includes("Cauliflower Crust"));
  const hasBase = merchant.some(item => words(item.name) === "create your own pizza");
  const hasModifier = merchant.some(item => /cauliflower/i.test(item.name));
  return hasBase && modifier && !hasModifier ? [...merchant, modifier] : merchant;
}

export function crustReference(context, catalog) {
  const merchantCrust = catalog.some(item => item.url.startsWith(greenfieldOrderUrl) && /cauliflower/i.test(item.name));
  if (!merchantCrust && !(greenfieldPizzaKing(context) && /cauliflower/i.test(context))) return null;
  return {url:"https://www.pizzaking.com/docs/Cauliflower-Crust-Nutritional-Information-1-1.pdf",
    label:"Pizza King’s 10-inch cauliflower crust label",
    text:"The published label for crust GF-SGCP10-24 lists 13 g total carbs and 1 g fiber per ⅙ crust. That is about 12 g net per serving and 72 g net per whole bare crust. Sauce and toppings are additional. The crust used at this location has not been confirmed."};
}

function structuredNutrition(nutrition) {
  if (!nutrition || !nutrition.servingSize) return null;
  function amount(key, units) {
    const match = String(nutrition[key] || "").trim().match(new RegExp("^(\\d+(?:\\.\\d+)?)\\s*(?:"+units+")$", "i"));
    return match ? Number(match[1]) : null;
  }
  const values = {calories:amount("calories","kcal|calories|cal"),protein_g:amount("proteinContent","g|grams"),carbs_g:amount("carbohydrateContent","g|grams"),
    fat_g:amount("fatContent","g|grams"),fiber_g:amount("fiberContent","g|grams")};
  if (Object.values(values).some(value=>value === null) || values.carbs_g < values.fiber_g) return null;
  return {...values,net_carbs_g:Math.round((values.carbs_g-values.fiber_g)*10)/10,serving:clean(nutrition.servingSize).slice(0,100)};
}
