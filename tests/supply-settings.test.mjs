import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {DEFAULT_CONFIG} from '../engine/index.mjs';
import {supplies} from '../web/supplies.js';

const act=(page,action)=>page.locator('[data-act="'+action+'"]:visible').first();
const rateNames=['powerupBatch','powerupLimit','powerupSeconds'];
const rates=form=>Promise.all(rateNames.map(k=>form.locator('[name="'+k+'"]').inputValue().then(Number)));
async function until(fn,message) {
  for(let i=0;i<190;i++){if(await fn())return;await delay(55);}
  assert.fail(message);
}
test('补给密度、数值和种类可分别编辑，房内同步并实际分批刷新，旧版表单仅发其支持的字段',
  {timeout:75000},async()=>{
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/supply-settings'});
  await once(svc.server,'listening');
  const origin='http://127.0.0.1:'+svc.server.address().port;
  const executablePath=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium']
    .find(file=>file && existsSync(file));
  const errors=[];
  let browser;
  try {
    browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server','--disable-renderer-backgrounding']});
    const client=async(suffix='')=>{
      const page=await browser.newPage({viewport:{width:1200,height:920}});
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+suffix);await page.locator('#service.online').waitFor();return page;
    };
    const host=await client();
    await act(host,'mode-online').click();
    const form=host.locator('#config-form'),panel=form.locator('.supply-settings');
    const enabled=form.locator('[name="powerups"]'),picker=panel.locator('[name="supplyPreset"]');
    assert.ok(await panel.isHidden());
    await enabled.check();
    assert.ok(await panel.isVisible());
    assert.equal(await picker.inputValue(),'standard');
    assert.deepEqual(await rates(form),[1,4,5]);
    assert.equal(await panel.locator('[name^="pool-"]').count(),Object.keys(supplies).length);
    const chosen=['pulse','boost'];
    for(const k of Object.keys(supplies))
      await panel.locator('[name="pool-'+k+'"]').setChecked(chosen.includes(k));
    for(const [id,values] of [['sparse',[1,2,12]],['rich',[2,8,3]],['dense',[4,12,2]],['standard',[1,4,5]]]) {
      await picker.selectOption(id);
      assert.deepEqual(await rates(form),values);
      assert.equal(await panel.locator('[name="pool-pulse"]').isChecked(),true);
      assert.equal(await panel.locator('[name^="pool-"]:checked').count(),2);
    }
    await form.locator('[name="powerupBatch"]').fill('3');
    await form.locator('[name="powerupLimit"]').fill('5');
    await form.locator('[name="powerupSeconds"]').fill('1');
    assert.equal(await picker.inputValue(),'custom');
    await enabled.uncheck();await enabled.check();
    assert.deepEqual(await rates(form),[3,5,1]);
    await form.locator('[name="seed"]').fill('317');
    const evidence='docs/evidence/1.7';mkdirSync(evidence,{recursive:true});
    await panel.scrollIntoViewIfNeeded();
    await panel.screenshot({path:evidence+'/自定义补给设置.png'});
    await form.locator('[data-test="create-room"]').click();
    const code=(await host.locator('#room-code').innerText()).trim();
    const room=svc.rooms.rooms.get(code);
    assert.deepEqual(rateNames.map(k=>room.config[k]),[3,5,1]);
    assert.deepEqual([...room.config.powerupPool].sort(),[...chosen].sort());
    const guest=await client('/?room='+code);
    await guest.locator('#join-form [type="submit"]').click();
    await guest.locator('#room-code').waitFor();
    await act(host,'edit-config').click();
    assert.deepEqual(await rates(form),[3,5,1]);
    assert.equal(await picker.inputValue(),'custom');
    await picker.selectOption('rich');
    await form.locator('[name="powerupSeconds"]').fill('1');
    await panel.locator('[name="pool-pulse"]').uncheck();
    await form.locator('[data-test="create-room"]').click();
    for(const p of [host,guest]) {
      const settings=p.locator('.rule-list');
      await until(async()=>/每 1 秒 · 每批 2 件/.test(await settings.innerText()),'局内配置应广播');
      assert.match(await settings.innerText(),/8 件/);
      assert.match(await settings.innerText(),new RegExp(supplies.boost.name));
      assert.doesNotMatch(await settings.innerText(),new RegExp(supplies.pulse.name));
    }
    await act(guest,'ready').click();await act(host,'start').click();
    await until(()=>room.game?.items.length===2,'该局的首批必须落地两件');
    await until(()=>room.game?.items.length===8,'地面上限');
    assert.ok(room.game.items.every(it=>it.type==='boost'));
    assert.match(await guest.locator('.rule-list').innerText(),/每 1 秒 · 每批 2 件/);
    await act(host,'leave').click();

    // 同目录仍在服务的旧引擎也会提供最新静态网页，用其公布的旧规则发起加入。
    const legacy=await browser.newPage(),sent=[];
    const old={...DEFAULT_CONFIG,powerupPool:['shield','rapid','missile','rail','spread','mine','phase']};
    delete old.powerupBatch;delete old.powerupLimit;
    await legacy.route('**/api/info',r=>r.fulfill({json:{app:'tank-trouble-arena',release:'1.6.0',defaultConfig:old}}));
    legacy.on('websocket',ws=>ws.on('framesent',({payload})=>{const m=JSON.parse(payload);if(m.type==='create')sent.push(m.config);}));
    await legacy.goto(origin);await legacy.locator('#service.online').waitFor();
    await act(legacy,'mode-local').click();await legacy.locator('[name="powerups"]').check();
    assert.equal(await legacy.locator('[name^="pool-"]').count(),7);
    assert.equal(await legacy.locator('[name="powerupBatch"],[name="powerupLimit"],[name="supplyPreset"]').count(),0);
    await legacy.locator('[name="powerupSeconds"]').fill('7');
    await legacy.locator('[data-test="create-room"]').click();
    await legacy.locator('#room-code').waitFor();
    assert.equal(sent[0].powerupSeconds,7);
    assert.ok(!Object.hasOwn(sent[0],'powerupBatch') && !Object.hasOwn(sent[0],'powerupLimit'));
    assert.deepEqual(sent[0].powerupPool,old.powerupPool);
    assert.deepEqual(errors,[]);
  } finally {await browser?.close();await svc.close();}
});
