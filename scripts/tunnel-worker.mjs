// 每个工作进程只持有一个房间的隧道。父游戏进程被结束时，IPC 断开也会回收它。
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import dns from 'node:dns';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const [provider,rawPort]=process.argv.slice(2);
const port=Number(rawPort);
if (!process.send || !Number.isInteger(port) || port<1 || port>65535) process.exit(2);
const root=fileURLToPath(new URL('../',import.meta.url));
let daemon, client, closing=false;
function stop(){
  if (closing) return;
  closing=true;
  client?.close();
  if (!daemon || daemon.exitCode!==null || daemon.signalCode!==null) return process.exit(0);
  daemon.kill();
  // Unix 先等短暂的优雅退出；Windows 的 ChildProcess.kill 直接结束指定子进程。
  setTimeout(()=>daemon.kill('SIGKILL'),1200).unref();
}
function fail(message){
  if (closing) return;
  if (process.connected) process.send({error:message},()=>stop());
  else stop();
}
process.on('disconnect',stop);
process.on('message',message=>{if (message==='stop') stop();});
process.on('SIGTERM',stop);
process.on('SIGINT',stop);

async function cloudflare(){
  const exe=process.platform==='win32'?path.join(root,'runtime/tunnel/cloudflared.exe'):'cloudflared';
  // 独立的空配置和显式本地来源，避免继承机器上的已有命名隧道、令牌或转发表。
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(PATH|SystemRoot|SystemDrive|USERPROFILE|TEMP|TMP|HOME|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|ALL_PROXY|GODEBUG)$/i.test(key)));
  daemon=spawn(exe,['tunnel','--config',path.join(root,'scripts/tunnel-deps/quick-tunnel.yml'),
    '--no-autoupdate','--metrics','127.0.0.1:0','--grace-period','1s','--url','http://127.0.0.1:'+port],
    {windowsHide:true,env,stdio:['ignore','pipe','pipe']});
  let reason='服务商进程已结束';
  for (const stream of [daemon.stdout,daemon.stderr]) {
    createInterface({input:stream}).on('line',line=>{
      const url=line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)?.[0];
      if (url && process.connected && !closing) process.send({url});
      if (/no such host|couldn't resolve|DNS lookup/i.test(line)) reason='网络无法解析 Cloudflare 边缘节点';
      else if (/\b429\b|too many requests|rate.?limit/i.test(line)) reason='Cloudflare 暂时限制免账号申请频率';
      else if (/connect:|timed out|timeout/i.test(line)) reason='Cloudflare 边缘连接超时';
    });
  }
  daemon.once('error',()=>fail('Cloudflare 组件无法启动'));
  daemon.once('close',()=>closing?process.exit(0):fail(reason));
}

async function localtunnel(){
  // 用库的默认 localhost 以保留浏览器发送的原始 Host。只允许回环地址并优先 IPv4。
  dns.setDefaultResultOrder('ipv4first');
  const locals=await dns.promises.lookup('localhost',{all:true});
  if (!locals.some(a=>a.address==='127.0.0.1') || locals.some(a=>a.address!=='127.0.0.1' && a.address!=='::1'))
    throw Error('本机 localhost 没有解析到预期的回环地址');
  const require=createRequire(path.join(root,'runtime/tunnel/lt/package.json'));
  const connect=require('localtunnel');
  client=connect({port,host:'https://localtunnel.me'},(err,instance)=>{
    if (err) return fail('Localtunnel 未分配地址');
    if (!closing && process.connected) process.send({url:instance.url});
  });
  client.on('error',()=>fail('Localtunnel 数据通道未连通'));
  client.on('close',()=>{if(!closing) fail('Localtunnel 已断开');});
}

try {
  if (provider==='Cloudflare') await cloudflare();
  else if (provider==='Localtunnel') await localtunnel();
  else throw Error('未知的公网服务商');
} catch(error) { fail(error.code==='MODULE_NOT_FOUND'?'备用隧道组件不完整':error.message); }
