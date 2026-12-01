import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';

test('邀请页遇首次模块 502 自动恢复，连续失败只重试两次，手动重载保留邀请，已开战不受影响',{timeout:30000},async t=>{
  const server=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/invite-load'});
  await once(server.server,'listening');t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.server.address().port;
  const executablePath=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium']
    .find(file=>file&&existsSync(file));
  const browser=await chromium.launch({executablePath,headless:true});t.after(()=>browser.close());
  async function scenario(failCount) {
    const page=await browser.newPage(),url=base+'/?room=192837';
    let attempts=0;
    await page.route('**/board.js',route=>{
      attempts++;
      return attempts<=failCount?route.fulfill({status:502,contentType:'text/plain',body:'Bad Gateway'}):route.continue();
    });
    await page.goto(url,{waitUntil:'domcontentloaded'});
    return {page,url,count:()=>attempts};
  }
  const first=await scenario(1);
  await first.page.locator('#join-code').waitFor();
  assert.equal(first.count(),2);
  assert.equal(await first.page.locator('#join-code').inputValue(),'192837');
  assert.equal(first.page.url(),first.url);

  const repeated=await scenario(4),{page}=repeated;
  const manual=page.getByRole('button',{name:'重新加载游戏'});
  await manual.waitFor();assert.equal(repeated.count(),3);
  assert.match(await page.locator('#startup-recovery').innerText(),/请稍后重试/);
  // 第四次仍然 502，显式重试也不会重新获得两次自动重载的额度。
  await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),manual.click()]);
  await manual.waitFor();assert.equal(repeated.count(),4);
  await page.waitForTimeout(2400);assert.equal(repeated.count(),4);
  await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),manual.click()]);
  await page.locator('#join-code').waitFor();
  assert.equal(repeated.count(),5);
  assert.equal(page.url(),repeated.url);assert.equal(await page.locator('#join-code').inputValue(),'192837');

  await page.locator('#modal-close').click();
  await page.locator('[data-act="quick"]').click();
  await page.locator('#game-board').waitFor();
  await page.route('**/later-resource.js',route=>route.fulfill({status:502,body:'Bad Gateway'}));
  await page.evaluate(()=>new Promise(resolve=>{
    const script=document.createElement('script');
    script.onerror=()=>resolve();script.src='/later-resource.js';document.head.append(script);
  }));
  await page.waitForTimeout(1000);
  assert.ok(await page.locator('#game-board').isVisible());assert.equal(repeated.count(),5);
});
