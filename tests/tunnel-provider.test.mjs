import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {startPublicTunnel} from '../scripts/tunnel-provider.mjs';

test('公网提供方仅接受专用房间入口；取消后不会尝试申请外部地址',async t=>{
  const controller=new AbortController();
  let announce=0, scoped=false;
  const local=createServer((req,res)=>{
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({app:'tank-trouble-arena',sharedRoom:scoped?'123456':null}));
  });
  local.listen(0,'127.0.0.1');
  await once(local,'listening');
  t.after(()=>new Promise(resolve=>{local.close(resolve);local.closeAllConnections();}));
  const options={port:local.address().port,signal:controller.signal,
    onStatus(){announce++;controller.abort(Error('测试取消'));}};
  await assert.rejects(startPublicTunnel(options),/房间专用/);
  assert.equal(announce,0);
  scoped=true;
  await assert.rejects(startPublicTunnel(options),/测试取消/);
  assert.equal(announce,1);
  await assert.rejects(startPublicTunnel({...options,port:-3}),/端口/);
});
