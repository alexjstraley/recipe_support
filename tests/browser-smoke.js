const playwright = require(process.env.PLAYWRIGHT_PATH || "playwright");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const server = spawn(process.execPath, ["local-server.js"], { cwd: require("node:path").join(__dirname,".."), env: { ...process.env, PORT: "4174", NO_OPEN: "1" }, stdio: "pipe" });
(async () => {
  await new Promise((resolve, reject) => { server.stdout.once("data", resolve); server.once("error", reject); });
  const browser = await playwright[process.env.BROWSER || "chromium"].launch({ ...(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL}:{}), headless: true });
  try {
    const mobile = process.env.MOBILE === "1";
    const page = await browser.newPage(mobile ? {viewport:{width:375,height:812},isMobile:true,hasTouch:true,deviceScaleFactor:2} : {});
    const errors = []; page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        constructor() { window.testRecognition = this; }
        start() { this.starts = (this.starts || 0) + 1; this.onstart?.(); }
        stop() { this.onend?.(); }
        abort() { this.aborted = true; this.onend?.(); }
      };
    });
    const user = { id: "11111111-1111-4111-8111-111111111111", email: "test@example.com", email_confirmed_at: "2026-01-01", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
    const token = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url")+"."+Buffer.from(JSON.stringify({ sub:user.id, exp: Math.floor(Date.now()/1000)+3600 })).toString("base64url")+".test";
    let workspace = { recipes: [], lists: [], tags: {}, profile: null };
    let failSave = false;
    let requireServings = false;
    let servingsRejections = 0;
    await page.route("https://gsxjvjrzcqlldfgdzsjm.supabase.co/**", async route => {
      const url = route.request().url();
      let body = {};
      let status = 200;
      if (url.includes("/auth/v1/token")) body = { access_token: token, refresh_token: "test-refresh", expires_in: 3600, token_type: "bearer", user };
      else if (url.includes("/auth/v1/user")) body = user;
      else if (url.includes("/rpc/load_workspace")) body = workspace;
      else if (url.includes("/rpc/save_workspace")) {
        if (requireServings && route.request().postDataJSON().changes.some(c =>
          c.kind === "recipe" && c.operation === "save" && c.data.servings == null)) {
          servingsRejections++;
          status = 400;
          body = { code: "23502", message: 'null value in column "servings" of relation "recipes" violates not-null constraint' };
        } else if (failSave) { status = 400; body = { message: "Simulated save failure", code: "P0001" }; }
        else {
          for (const c of route.request().postDataJSON().changes) {
            if (c.kind === "list") {
              workspace.lists = workspace.lists.filter(l => l.id !== c.id);
              if (c.operation !== "delete") workspace.lists.push({ id:c.id, owner_id:user.id, name:c.data.name, shares:c.data.sharedWith, created_at:new Date().toISOString(), updated_at:new Date().toISOString(), items:c.data.items.map(i=>({...i,checked:i.done})) });
            } else if (c.kind === "recipe") {
              workspace.recipes = workspace.recipes.filter(r => r.id !== c.id);
              if (c.operation !== "delete") workspace.recipes.push({ id:c.id, owner_id:user.id, title:c.data.title, servings:c.data.servings, instructions:c.data.instructions, shares:c.data.sharedWith, created_at:new Date().toISOString(), updated_at:new Date().toISOString(), ingredients:c.data.ingredients });
            } else if (c.kind === "preferences") {
              workspace.profile = { preferences: c.data.preferences, updated_at: new Date().toISOString() };
              workspace.tags = c.data.tags;
            }
          }
          body = workspace;
        }
      }
      await route.fulfill({ status, contentType:"application/json", body:JSON.stringify(body) });
    });
    await page.goto("http://127.0.0.1:4174");
    const headers = (await page.request.get("http://127.0.0.1:4174")).headers();
    assert.match(headers["content-security-policy"],/frame-ancestors 'none'/);
    assert.match(headers["content-security-policy"],/script-src 'self'/);
    assert.equal(headers["referrer-policy"],"no-referrer");
    assert.equal((await page.request.post("http://127.0.0.1:4174/app.js")).status(),405);
    assert.equal((await page.request.get("http://127.0.0.1:4174",{headers:{Host:"attacker.example"}})).status(),400);
    await page.locator("#auth-email").fill(user.email);
    await page.locator("#auth-password").fill("test-password-123");
    await page.locator("#auth-submit").click();
    await page.locator("#app-screen").waitFor({state:"visible"});
    if (mobile) assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Mobile workspace overflows horizontally");
    await page.evaluate(() => startNewList());
    await page.locator("#detail-list-name").fill("Cloud shopping");
    await page.locator("#list-details-form button[type=submit]").click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.equal(workspace.lists[0].name,"Cloud shopping");
    await page.reload();
    await page.locator("#app-screen").waitFor({state:"visible"});
    await page.locator("#open-add-item").click();
    await page.locator("#list-item").fill("car");
    const carrotSuggestion = page.locator('.typeahead-option[data-item-name="Carrots"]');
    await carrotSuggestion.waitFor({state:"visible"});
    await carrotSuggestion.dispatchEvent("pointerdown", {button:0, pointerType:mobile ? "touch" : "mouse"});
    assert.equal(await page.locator("#list-item").inputValue(), "Carrots", "A suggestion should select on the first pointer contact");
    assert.equal(await page.locator("#list-quantity").evaluate(element => element === document.activeElement), true);
    assert.equal(await page.locator("#item-suggestions").getAttribute("class"), "typeahead-results hidden");
    await page.locator("#clear-list").click();
    await page.locator('[data-voice-field="list-item"]').click();
    assert.equal(await page.evaluate(() => testRecognition.continuous), true);
    await page.evaluate(() => {
      testRecognition.onerror({error:"no-speech"});
      testRecognition.onend();
    });
    await page.waitForFunction(() => testRecognition.starts === 2);
    assert.equal(await page.locator('[data-voice-field="list-item"]').getAttribute("aria-pressed"), "true");
    await page.evaluate(() => {
      const interim = Object.assign([{transcript:"brocc"}], {isFinal:false});
      testRecognition.onresult({results:[interim]});
    });
    assert.equal(await page.locator("#list-item").inputValue(), "");
    assert.match(await page.locator("#voice-status").textContent(), /Hearing: brocc/);
    await page.evaluate(() => {
      const result = Object.assign([{transcript:"Broccoli"}], {isFinal:true});
      testRecognition.onresult({results:[result]});
      testRecognition.onend();
    });
    assert.equal(await page.locator("#list-item").inputValue(), "Broccoli");
    await page.locator('[data-voice-field="list-item"]').click();
    assert.equal(await page.locator("[data-voice-field]").count(), 1);
    assert.equal(await page.locator('[data-voice-field="list-item"]').getAttribute("aria-label"), "Start voice entry");
    await page.locator("#list-quantity").fill("2 heads");
    assert.equal(await page.locator("#list-quantity").inputValue(), "2 heads");
    await page.locator('[data-voice-field="list-item"]').click();
    await page.evaluate(() => {
      testRecognition.onerror({error:"not-allowed"});
      testRecognition.onend();
    });
    assert.match(await page.locator("#voice-status").textContent(), /denied/);
    assert.equal(await page.locator("#list-item").inputValue(), "Broccoli");
    await page.locator('[data-voice-field="list-item"]').click();
    await page.locator("#clear-list").click();
    await page.evaluate(() => testRecognition.onresult({results:[Object.assign([{transcript:"Late result"}], {isFinal:true})]}));
    assert.equal(await page.locator("#list-item").inputValue(), "");
    assert.equal(await page.evaluate(() => testRecognition.aborted), true);
    await page.locator('[data-voice-field="list-item"]').click();
    await page.evaluate(() => testRecognition.onresult({results:[Object.assign([{transcript:"carrots"}], {isFinal:false})]}));
    await page.locator('[data-voice-field="list-item"]').click();
    assert.equal(await page.locator("#list-item").inputValue(), "carrots");
    assert.equal(await page.locator('[data-voice-field="list-item"]').isEnabled(), true);
    await page.locator('[data-voice-field="list-item"]').click();
    await page.evaluate(() => {
      testRecognition.onresult({results:[Object.assign([{transcript:"carrots"}], {isFinal:true})]});
      testRecognition.onend();
    });
    await page.waitForFunction(() => testRecognition.starts === 2);
    await page.evaluate(() => testRecognition.onresult({results:[Object.assign([{transcript:"and broccoli"}], {isFinal:true})]}));
    await page.locator('[data-voice-field="list-item"]').click();
    assert.equal(await page.locator("#list-item").inputValue(), "carrots, broccoli");
    await page.locator("#clear-list").click();
    await page.locator('[data-voice-field="list-item"]').click();
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => testRecognition.aborted), true);
    assert.match(await page.locator("#active-list-title").textContent(),/Cloud shopping/);
    await page.locator("#open-add-item").click();
    await page.locator("#list-item").fill(" , carrots, broccoli, , ");
    await page.locator("#list-quantity").fill("2");
    await page.locator('#list-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.deepEqual(workspace.lists[0].items.map(item => item.name), ["carrots", "broccoli"]);
    assert.deepEqual(workspace.lists[0].items.map(item => item.quantity), ["2", "2"]);
    await page.locator("#open-add-item").click();
    await page.locator('[data-voice-field="list-item"]').click();
    await page.evaluate(() => {
      testRecognition.onresult({results:[Object.assign([{transcript:"Add carrots and broccoli."}], {isFinal:true})]});
      testRecognition.onend();
    });
    assert.equal(await page.locator("#list-item").inputValue(), "carrots, broccoli");
    await page.locator('#list-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.deepEqual(workspace.lists[0].items.map(item => item.name), ["carrots", "broccoli", "carrots", "broccoli"]);
    await page.reload();
    await page.locator("#app-screen").waitFor({state:"visible"});
    assert.equal(await page.locator("[data-shopping-item]").count(), 4);
    await page.locator("#profile-toggle").click();
    await page.locator('.settings-panel:has(#label-settings-list) summary').click();
    await page.locator('[data-label-name="green"]').fill("Produce");
    await page.locator('[data-label-name="green"]').press("Tab");
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    await page.locator('[data-move-label="red"][data-direction="-1"]').click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.deepEqual(workspace.profile.preferences.tagOrder.slice(0, 3), ["green", "red", "orange"]);
    assert.equal(workspace.profile.preferences.tagLabels.green, "Produce");
    await page.locator("#profile-close").click();
    await page.locator("#open-add-item").click();
    assert.deepEqual(await page.locator("#list-tag-picker [data-list-tag]").evaluateAll(buttons => buttons.slice(0, 3).map(button => button.textContent)), ["Produce", "Protein", "Dry"]);
    await page.locator("#close-add-item").click();
    await page.evaluate(() => {
      state.lists[0].items = [
        { id:"orange-item", name:"Orange group", quantity:"", tag:"orange", done:false },
        { id:"green-item", name:"Green group", quantity:"", tag:"green", done:false },
        { id:"red-item", name:"Red group", quantity:"", tag:"red", done:false }
      ];
      render();
    });
    assert.deepEqual(await page.locator("#active-list-items .item-name").allTextContents(), ["Green group", "Red group", "Orange group"]);
    await page.evaluate(() => { state.lists[0].items = []; saveState(); render(); });
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    await page.evaluate(() => { addGroceryItem(state.lists[0],"Beans","1/2 cup","green"); saveState(); render(); });
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.equal(workspace.lists[0].items.length,1);
    await page.locator("[data-shopping-item]").click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.equal(workspace.lists[0].items[0].checked,true);
    await page.locator('[data-view="recipes"]').click();
    assert.equal(await page.locator("#recipe-ingredient-item:focus").count(), 1);
    await page.locator("#new-recipe").click();
    await page.locator("#recipe-import-text").fill("Vegan mac and cheese\nIngredients\nFor the Sauce\n```java\n½ cup nutritional yeast\n1 cup canned white beans (cannellini or Great Northern), rinsed and drained\n```\nInstructions\n```vbnet\nBlend until smooth.\n```");
    await page.locator('#recipe-text-import-form button[type="submit"]').click();
    assert.equal(await page.locator("#recipe-ingredients-list .item-row").count(), 2);
    assert.equal(await page.locator("#recipe-ingredients-list .item-name").first().textContent(), "nutritional yeast");
    assert.equal(await page.locator("#recipe-ingredients-list .item-quantity").first().textContent(), "½ cup");
    assert.deepEqual(await page.locator("#recipe-ingredients-list .card-actions button").allTextContents(), ["Manage ingredients"]);
    assert.equal(await page.locator("#recipe-instructions").inputValue(), "Blend until smooth.");
    assert.deepEqual(await page.evaluate(() => draftRecipeIngredients.map(({name, quantity}) => ({name, quantity}))), [
      {name: "nutritional yeast", quantity: "½ cup"}, {name: "canned white beans", quantity: "1 cup"}
    ]);
    const beans = page.locator("[data-edit-recipe-ingredient]").nth(1);
    await beans.dispatchEvent("pointerdown", {button:0, clientX:20, clientY:20});
    await beans.dispatchEvent("pointermove", {clientX:20, clientY:60});
    await page.waitForTimeout(650);
    assert.equal(await page.evaluate(() => editingRecipeIngredientRef), null, "Scrolling should cancel editing");
    await beans.dispatchEvent("pointerdown", {button:0, clientX:20, clientY:20});
    await page.waitForFunction(() => editingRecipeIngredientRef !== null);
    assert.equal(await page.locator("#edit-ingredient-name").inputValue(), "canned white beans");
    const beansId = await page.evaluate(() => editingRecipeIngredientRef);
    await page.locator("#edit-ingredient-name").fill("canned cannellini beans");
    assert.equal(await page.locator("#edit-ingredient-dialog").evaluate(dialog => dialog.matches(":modal")), true);
    await page.locator("#edit-ingredient-form button[type=submit]").click();
    assert.deepEqual(await page.evaluate(() => draftRecipeIngredients[1]), {id:beansId, name:"canned cannellini beans", quantity:"1 cup", tag:await page.evaluate(() => draftRecipeIngredients[1].tag)});
    assert.equal(await page.locator("#recipe-ingredients-list .item-row").count(), 2);
    await page.waitForFunction(() => !busy);
    await page.locator("[data-edit-recipe-ingredient]").nth(1).focus();
    await page.keyboard.press("Enter");
    await page.locator("#edit-ingredient-name").fill("Cancel this change");
    await page.locator("#edit-ingredient-dialog button[value=cancel]").click();
    assert.equal(await page.locator("#recipe-ingredients-list .item-name").nth(1).textContent(), "canned cannellini beans");
    const selectIngredients = page.locator("#select-ingredients");
    await selectIngredients.click();
    await page.locator("[data-select-ingredient]").last().check();
    await page.locator("#edit-selected-ingredient").click();
    assert.equal(await page.locator("#edit-ingredient-name").inputValue(), "canned cannellini beans");
    await page.locator("#edit-ingredient-dialog button[value=cancel]").click();
    await page.locator("#select-all-ingredients").click();
    assert.equal(await page.locator("#edit-selected-ingredient").isVisible(), false);
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#remove-selected-ingredients").click();
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#new-recipe").click();
    await page.keyboard.type("Carrots, broccoli, ,");
    assert.equal(await page.locator("#recipe-ingredient-item").inputValue(), "Carrots, broccoli, ,");
    await page.locator("#recipe-name").fill("Cloud soup");
    assert.equal(await page.getByLabel("Servings (optional)").isVisible(), true);
    assert.equal(await page.locator("#recipe-servings").inputValue(), "");
    await page.locator("#recipe-instructions").fill("Simmer until ready.");
    await page.locator("#recipe-ingredient-quantity").fill("1 cup");
    await page.locator("#add-recipe-ingredient").click();
    assert.deepEqual(await page.locator("#recipe-ingredients-list .item-name").allTextContents(), ["Carrots", "broccoli"]);
    assert.deepEqual(await page.locator("#recipe-ingredients-list .item-quantity").allTextContents(), ["1 cup", "1 cup"]);
    await page.locator("#recipe-ingredient-item:focus").waitFor();
    await page.keyboard.type("Salt");
    await page.locator("#recipe-ingredient-quantity").click();
    await page.keyboard.press("Enter");
    await page.locator("#recipe-ingredient-item:focus").waitFor();
    assert.equal(await page.locator("#recipe-ingredients-list .item-name").last().textContent(), "Salt");
    const rows = page.locator("#recipe-ingredients-list .item-row");
    await selectIngredients.click();
    assert.equal(await page.locator("#remove-selected-ingredients").isDisabled(), true);
    await page.locator("#select-all-ingredients").click();
    await rows.last().locator(".item-name").click();
    assert.equal(await page.locator("#ingredient-count").textContent(), "2 selected");
    await page.locator("#bulk-ingredient-tag").selectOption("purple");
    await page.locator("#apply-ingredient-tag").click();
    assert.equal(await page.locator("#recipe-ingredients-list .item-row.tag-purple").count(), 2);
    await selectIngredients.click();
    await page.locator("#select-all-ingredients").click();
    await page.locator("#apply-ingredient-tag").click();
    assert.equal(await page.locator("#recipe-ingredients-list .tag-pill").count(), 0);
    await selectIngredients.click();
    await page.locator("#select-all-ingredients").click();
    page.once("dialog", dialog => dialog.dismiss());
    await page.locator("#remove-selected-ingredients").click();
    assert.equal(await rows.count(), 3);
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#remove-selected-ingredients").click();
    assert.equal(await rows.count(), 0);
    await page.locator("#recipe-ingredient-item").fill("Lentils");
    await page.locator("#recipe-ingredient-quantity").fill("1 cup");
    await page.locator("#add-recipe-ingredient").click();
    await page.waitForFunction(() => !busy);
    assert.equal(await page.locator("#recipe-name").inputValue(),"Cloud soup");
    assert.equal(await page.evaluate(() => draftRecipeIngredients.length),1);
    failSave = true;
    await page.locator("#recipe-name").fill("Draft soup");
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => !busy && document.querySelector("#sync-status").textContent.includes("Simulated save failure"));
    assert.equal(workspace.recipes.length, 0);
    assert.equal(await page.locator("#recipe-name").inputValue(), "Draft soup");
    assert.equal(await page.locator("#recipe-instructions").inputValue(), "Simmer until ready.");
    assert.equal(await page.locator("#recipe-ingredients-list .item-name").first().textContent(), "Lentils");
    await page.locator("#recipe-name").fill("Cloud soup");
    failSave = false;
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.equal(workspace.recipes[0].title,"Cloud soup");
    assert.equal(await page.locator("#download-unsaved").isHidden(), true);
    const soupId = workspace.recipes[0].id;
    assert.equal(workspace.recipes[0].servings, null);
    assert.equal(workspace.recipes[0].ingredients[0].quantity,"1 cup");
    await page.locator("[data-edit-recipe-ingredient]").first().focus();
    await page.keyboard.press("Enter");
    await page.locator("#edit-ingredient-name").fill("Red lentils");
    await page.locator("#edit-ingredient-quantity").fill("2 cups");
    await page.locator("#edit-ingredient-form button[type=submit]").click();
    await page.locator("#recipe-servings").fill("6");
    failSave = true;
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => !busy && document.querySelector("#sync-status").textContent.includes("Simulated save failure"));
    assert.equal(workspace.recipes[0].ingredients[0].name, "Lentils");
    assert.equal(await page.locator("#recipe-servings").inputValue(), "6");
    assert.equal(await page.locator("#recipe-ingredients-list .item-name").first().textContent(), "Red lentils");
    failSave = false;
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    assert.equal(workspace.recipes.length, 1);
    assert.equal(workspace.recipes[0].id, soupId);
    assert.equal(workspace.recipes[0].servings, 6);
    assert.match(await page.locator("#recipes-list").textContent(), /6 servings/);
    assert.equal(await page.locator("#download-unsaved").isHidden(), true);
    assert.equal(workspace.recipes[0].ingredients.length, 1);
    assert.equal(workspace.recipes[0].ingredients[0].name, "Red lentils");
    assert.equal(workspace.recipes[0].ingredients[0].quantity, "2 cups");
    await page.locator("#new-recipe").click();
    await page.locator("#recipe-name").fill("Second soup");
    await page.locator("#recipe-instructions").fill("Simmer the carrots.");
    await page.locator("#recipe-ingredient-item").fill("Carrots");
    failSave = true;
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => !busy && document.querySelector("#sync-status").textContent.includes("Simulated save failure"));
    assert.equal(await page.locator("#recipe-name").inputValue(), "Second soup");
    assert.equal(await page.locator("#delete-recipe").isDisabled(), true);
    await page.reload();
    await page.locator("#recipe-name").waitFor({state:"visible"});
    assert.equal(await page.locator("#recipe-name").inputValue(), "Second soup");
    assert.equal(await page.locator("#recipe-instructions").inputValue(), "Simmer the carrots.");
    assert.equal(workspace.recipes.length, 1);
    requireServings = true;
    failSave = false;
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => !busy);
    assert.equal(servingsRejections, 1);
    assert.equal(workspace.recipes.length, 1, "Never silently substitute a serving count");
    assert.equal(await page.locator("#recipe-servings").inputValue(), "");
    requireServings = false;
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => !busy);
    assert.equal(workspace.recipes.length, 2);
    assert.equal(workspace.recipes.find(recipe => recipe.title === "Second soup").servings, null);
    assert.equal(workspace.recipes.find(recipe => recipe.id === soupId).title, "Cloud soup");
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#delete-recipe").click();
    await page.waitForFunction(() => !busy);
    await page.reload();
    await page.locator("#app-screen").waitFor({state:"visible"});
    await page.locator('[data-view="recipes"]').click();
    assert.equal(await page.locator("#recipe-name").inputValue(),"Cloud soup");
    assert.equal(await page.locator("#recipe-servings").inputValue(), "6");
    await page.locator("#recipe-servings").fill("");
    await page.locator("#save-recipe").click();
    await page.waitForFunction(() => !busy);
    assert.equal(workspace.recipes[0].servings, null);
    await page.reload();
    await page.locator('[data-view="recipes"]').click();
    assert.equal(await page.locator("#recipe-name").inputValue(), "Cloud soup");
    assert.equal(await page.locator("#recipe-servings").inputValue(), "");
    await page.locator('[data-view="groceries"]').click();
    // Stored content stays text even when it looks like HTML.
    // A custom item learned through the normal add flow remains useful for voice matching.
    await page.locator("#open-add-item").click();
    await page.locator("#list-item").fill("Shiitake mushrooms");
    await page.locator('#list-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "Saved to Supabase");
    await page.reload();
    await page.locator("#app-screen").waitFor({state:"visible"});
    await page.locator("#open-add-item").click();
    await page.locator('[data-voice-field="list-item"]').click();
    await page.evaluate(() => testRecognition.onresult({results:[Object.assign([{transcript:"two bags of shiitake mushroms"}], {isFinal:true})]}));
    await page.locator('[data-voice-field="list-item"]').click();
    assert.equal(await page.locator("#list-item").inputValue(), "Shiitake mushrooms");
    assert.equal(await page.locator("#list-quantity").inputValue(), "2 bags");
    await page.locator("#clear-list").click();
    await page.locator('[data-voice-field="list-item"]').click();
    await page.evaluate(() => testRecognition.onresult({results:[Object.assign([{transcript:"two heads of brocoli"}], {isFinal:true})]}));
    assert.match(await page.locator("#list-item").inputValue(), /^broccoli$/i);
    assert.equal(await page.locator("#list-quantity").inputValue(), "2 heads");
    // Typing cancels recognition and protects both fields against late callbacks.
    await page.locator("#list-item").fill("purple broccoli");
    await page.evaluate(() => testRecognition.onresult({results:[Object.assign([{transcript:"three carrots"}], {isFinal:true})]}));
    assert.equal(await page.locator("#list-item").inputValue(), "purple broccoli");
    assert.equal(await page.locator("#list-quantity").inputValue(), "2 heads");
    await page.locator("#close-add-item").click();
    await page.evaluate(() => { state.lists[0].items[0].name = '<img src=x onerror="window.xss=true">'; render(); });
    assert.equal(await page.locator("#active-list-items img").count(),0);
    assert.equal(await page.evaluate(()=>window.xss),undefined);
    if (mobile) assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Mobile item layout overflows");
    failSave = true;
    const failureItemId = await page.locator('[data-shopping-item][aria-pressed="false"]').first().getAttribute("data-shopping-item");
    const failureItem = page.locator(`[data-shopping-item="${failureItemId}"]`);
    await failureItem.click();
    await page.waitForFunction(() => document.querySelector("#sync-status").textContent.includes("Save failed"));
    assert.equal(await failureItem.getAttribute("aria-pressed"),"false", "A failed save restores the last saved state");
    assert.equal(await page.evaluate(value => {
      const [listId, itemId] = value.split(":");
      return failedDraft.lists.find(list => list.id === listId).items.find(item => item.id === itemId).done;
    }, failureItemId), true, "The recovery draft retains the attempted change");
    await page.locator("#download-unsaved").waitFor({state:"visible"});
    // Recovery survives a mobile tab reload without automatically replaying the failed mutation.
    await page.reload();
    await page.locator("#app-screen").waitFor({state:"visible"});
    await page.locator("#download-unsaved").waitFor({state:"visible"});
    if (process.env.SCREENSHOT_PATH) await page.screenshot({path:process.env.SCREENSHOT_PATH,fullPage:true});
    await page.locator("#profile-toggle").click();
    await page.locator("#sign-out").click();
    await page.locator("#auth-screen").waitFor({state:"visible"});
    assert.equal(await page.evaluate(() => sessionUser),null);
    assert.equal(await page.locator("#active-list-items").textContent(),"");
    assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith("recipe-support-draft:")).length),0);
    assert.equal((await page.request.get("http://127.0.0.1:4174/.env.local")).status(),404);
    assert.deepEqual(errors,[]);
    console.log("PASS: "+(mobile?"mobile":"desktop")+" auth, list/recipe saves, draft retention, reload recovery, stored-XSS rendering, sign-out cleanup, security headers and private-file blocking");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; }).finally(() => server.kill());
