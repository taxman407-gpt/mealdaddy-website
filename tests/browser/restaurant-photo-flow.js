(async () => {
  const find = selector => document.querySelector(selector);
  const wait = async predicate => {
    for (let i=0;i<100;i++) {
      if (predicate()) return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error("Meal photo test timed out: "+predicate+"; "+find("#toast").textContent);
  };
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const key = "mealdaddy-draft:photo-fixture:quick";
  const draft = () => JSON.parse(localStorage.getItem(key));
  const openRestaurant = () => {
    find('[data-app-nav="plan"]').click();
    find("#restaurant-mode").click();
  };
  const attach = (selector, files) => {
    const transfer = new DataTransfer();
    for (const f of files) transfer.items.add(f);
    const input = find(selector);
    input.files = transfer.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 2;
  const blob = await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
  const photo = name => new File([blob],name+".png",{type:"image/png",lastModified:400});
  const before = photo("as-served"), side = photo("side");
  const receiver = "#restaurant-meal-photo";
  const confirm = find("#restaurant-photo-confirm");
  const logForm = find("#entry-form");

  openRestaurant();
  find("#coach-action-context").value = "Taco Bell";
  find("#run-coach-action").click();
  await wait(()=>find("[data-review-restaurant-option]"));
  find("[data-review-restaurant-option]").click();
  find("#quick-entry").value += ". my lunch notes";
  find("#meal-label").value = "Lunch";
  find("#entry-date").selectedIndex = 1;
  find("#entry-date").dispatchEvent(new Event("change",{bubbles:true}));
  attach("#photo-input",[before]);
  const original = draft();
  sessionStorage.expectedMealRequest = original.requestId;
  sessionStorage.expectedMealDate = original.date;
  openRestaurant();
  attach(receiver,[side]);
  check(confirm.open && find("#restaurant-photo-draft").textContent.includes("my lunch notes"),"Missing current meal confirmation");
  confirm.querySelector('[value="cancel"]').click();
  await wait(()=>!confirm.open);
  check(JSON.stringify(draft())===JSON.stringify(original),"Cancelling changed the draft");

  attach(receiver,[side,photo("third"),photo("fourth"),photo("fifth")]);
  confirm.querySelector('[value="attach"]').click();
  await wait(()=>find("#toast").textContent.includes("up to 4"));
  check(logForm.mealPhotoFiles.length===1,"The photo limit must preserve all existing files");

  attach('input[data-camera-for="restaurant-meal-photo"]',[side]);
  check(confirm.open,"Camera selection must offer the same choice as the file picker");
  confirm.querySelector('[value="attach"]').click();
  await wait(()=>document.body.dataset.appView==="log" && logForm.mealPhotoFiles.length===2);
  check(logForm.mealPhotoFiles[0].name===before.name && logForm.mealPhotoFiles[1].name===side.name,"Wrong photo order");
  const edited = draft();
  for (const field of ["description","category","date","requestId","restaurantContext"]) {
    check(JSON.stringify(edited[field])===JSON.stringify(original[field]),"Changed meal "+field);
  }
  check(!window.mealFixture.rows.length && !window.mealFixture.uploads.length,"Attaching photos submitted the draft");
  // Wait for the browser to commit both image blobs before exercising reload.
  const request = indexedDB.open("mealdaddy-device-drafts-v1");
  const db = await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  const persisted = await new Promise((resolve,reject)=>{
    const tx = db.transaction("drafts");
    const read = tx.objectStore("drafts").get(key);
    read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);
  });
  db.close();
  check(persisted.photos.length===2,"Device draft is missing the new image");
})()
