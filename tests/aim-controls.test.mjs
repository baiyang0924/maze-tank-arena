import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';

const act=(page,name)=>page.locator('[data-act="'+name+'"]:visible').first();
const pressed=page=>act(page,'aim-toggle').getAttribute('aria-pressed');
const pixels=page=>page.locator('#game-board').evaluate(el=>el.toDataURL());
async function until(check,message) {
  for(let i=0;i<120;i++) {
    if(await check())return;
    await delay(45);
  }
  assert.fail(message);
}

test('实战仅在本机显示反弹辅助线，两种视角可原地开关；重连保留偏好并尊重改键', {timeout:65000}, async()=>{
  mkdirSync('.data/aim-ui',{recursive:true});
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:mkdtempSync('.data/aim-ui/run-')});
  await once(svc.server,'listening');
  const url='http://127.0.0.1:'+svc.server.address().port;
  const executablePath=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium']
    .find(p=>p && existsSync(p));
  const errors=[];
  let browser;
  try {
    browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
    async function client(invite='') {
      const page=await browser.newPage({viewport:{width:1320,height:880}});
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url+invite);
      await page.locator('#service.online').waitFor();
      return page;
    }
    const host=await client();
    await act(host,'mode-online').click();
    await host.locator('#config-form [name=seed]').fill('317');
    await host.click('[data-test=create-room]');
    const code=(await host.locator('#room-code').innerText()).trim();
    const guest=await client('/?room='+code);
    await guest.locator('#join-form [type=submit]').click();
    await act(guest,'ready').click();
    await act(host,'start').click();
    await act(host,'pause').click();
    for(const page of [host,guest]) {
      await page.waitForFunction(()=>document.querySelector('#field-status')?.innerText.includes('已暂停'));
      await page.evaluate(async()=>await (await import('/board-art.js')).artworkReady);
    }
    const room=svc.rooms.rooms.get(code),tick=room.game.tick;
    assert.equal(await pressed(host),'false');
    assert.equal(await act(host,'aim-toggle').getAttribute('aria-keyshortcuts'),'G');
    const flat=await pixels(host), other=await pixels(guest);
    await host.keyboard.down('KeyG');
    await host.keyboard.down('KeyG');
    await host.keyboard.up('KeyG');
    assert.equal(await pressed(host),'true','长按只切换一次');
    await until(async()=>await pixels(host)!==flat,'暂停时首次开启也应看到瞄准线');
    assert.equal(await pressed(guest),'false');
    assert.equal(await pixels(guest),other);
    const evidence='docs/evidence/1.6';
    mkdirSync(evidence,{recursive:true});
    await host.screenshot({path:path.join(evidence,'全图反弹瞄准线.png')});
    await act(host,'aim-toggle').click();
    assert.equal(await pixels(host),flat,'关闭后恢复同一帧原画面');
    await host.keyboard.press('KeyV');
    const chase=await pixels(host);
    await host.keyboard.press('KeyG');
    await until(async()=>await pixels(host)!==chase,'跟车视角也应画出辅助线');
    assert.equal(room.game.tick,tick);
    await host.screenshot({path:path.join(evidence,'跟车反弹瞄准线.png')});
    await host.reload();
    await act(host,'aim-toggle').waitFor();
    assert.equal(await pressed(host),'true');
    await act(host,'game-keys').click();
    await host.locator('#modal [data-keyrow="0"][data-keyact="back"]').click();
    await host.keyboard.press('KeyG');
    await host.locator('#modal-close').click();
    assert.equal(await act(host,'aim-toggle').getAttribute('aria-keyshortcuts'),'F9');
    await host.keyboard.press('KeyG');
    assert.equal(await pressed(host),'true','自定义驾驶键不应切换辅助线');
    await host.keyboard.press('F9');
    assert.equal(await pressed(host),'false');
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await svc.close();
  }
});
