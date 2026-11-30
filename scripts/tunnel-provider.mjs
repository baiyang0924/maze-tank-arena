import {fork} from 'node:child_process';
import {isIP} from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
import {WebSocket} from 'ws';

const agent='MazeTankArena-Connectivity/1.0';
const providers=[
  {name:'Cloudflare',host:/^[a-z0-9-]+\.trycloudflare\.com$/,waitMs:30000},
  {name:'Localtunnel',host:/^[a-z0-9-]+\.loca\.lt$/,waitMs:75000}
];

function worker(name,port,onExit){
  const process=fork(new URL('./tunnel-worker.mjs',import.meta.url),[name,String(port)],
    {windowsHide:true,execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
  const lost=new AbortController();
  let closing=false;
  const closed=new Promise(resolve=>process.once('close',resolve));
  const url=new Promise((resolve,reject)=>{
    function failed(reason){
      const error=new Error(reason);
      if(!lost.signal.aborted) lost.abort(error);
      reject(error);
    }
    process.on('message',m=>{
      if(typeof m?.url==='string') resolve(m.url);
      if(m?.error) failed(m.error);
    });
    process.once('error',err=>failed('隧道工作进程启动失败：'+err.message));
    process.once('close',()=>{
      failed(name+' 工作进程已退出');
      if(!closing) onExit(lost.signal.reason.message);
    });
  });
  async function close(){
    if(!closing) {
      closing=true;
      if(process.connected) process.send('stop',()=>{});
    }
    return closed;
  }
  return {url,signal:lost.signal,close};
}

function until(promise,signal){
  if(signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}

async function info(url,signal){
  const response=await fetch(url+'/api/info',{redirect:'error',signal,headers:{'User-Agent':agent,Accept:'application/json'}});
  if(!response.ok) throw Error('网页入口返回 HTTP '+response.status);
  const data=await response.json();
  if(data?.app!=='tank-trouble-arena' || !/^\d{6}$/.test(data?.sharedRoom??''))
    throw Error('入口没有返回房间专用的游戏信息');
  return data.sharedRoom;
}

function checkSocket(url,signal){
  return new Promise((resolve,reject)=>{
    if(signal.aborted) return reject(signal.reason);
    const ws=new WebSocket(url.replace(/^https:/,'wss:')+'/ws',
      {origin:url,handshakeTimeout:7500,headers:{'User-Agent':agent}});
    const abort=()=>{ws.terminate();reject(signal.reason);};
    signal.addEventListener('abort',abort,{once:true});
    ws.once('error',reject);
    ws.once('open',()=>{ws.close();resolve();});
    ws.once('close',()=>signal.removeEventListener('abort',abort));
  });
}

async function checkPublic(url,code,signal){
  while(!signal.aborted){
    try {
      const localDeadline=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
      if(await info(url,localDeadline)!==code) throw Error('公网返回了不同的房间');
      await checkSocket(url,localDeadline);
      return;
    } catch(error){
      signal.throwIfAborted();
      await sleep(700,undefined,{signal});
    }
  }
  signal.throwIfAborted();
}

async function visitorPassword(signal){
  const response=await fetch('https://loca.lt/mytunnelpassword',{redirect:'error',
    headers:{'User-Agent':agent,Accept:'text/plain'},signal:AbortSignal.any([signal,AbortSignal.timeout(9000)])});
  const password=(await response.text()).trim();
  if(!response.ok || !isIP(password)) throw Error('未取得备用线路的访客口令');
  return password;
}

export async function startPublicTunnel({port,signal=new AbortController().signal,onStatus=()=>{},onExit=()=>{}}){
  if(!Number.isInteger(port)||port<1||port>65535) throw Error('公网房间的本机端口无效');
  signal.throwIfAborted();
  const room=await info('http://127.0.0.1:'+port,AbortSignal.any([signal,AbortSignal.timeout(4000)]));
  const problems=[];
  for(const p of providers){
    signal.throwIfAborted();
    onStatus((problems.length?'主线路未连通，正在连接备用线路 ':'正在连接 ')+p.name);
    signal.throwIfAborted();
    let active=false;
    const w=worker(p.name,port,reason=>{if(active) onExit(reason);});
    const timeout=AbortSignal.timeout(p.waitMs);
    const checking=AbortSignal.any([signal,timeout,w.signal]);
    try{
      const address=new URL(await until(w.url,checking));
      if(address.protocol!=='https:'||!p.host.test(address.hostname)||address.port||address.username||address.password)
        throw Error('服务商返回了意外的分享地址');
      const url=address.origin;
      onStatus('正在从公网验证 '+p.name+' 的网页和游戏连接');
      await checkPublic(url,room,checking);
      const password=p.name==='Localtunnel'?await visitorPassword(checking):undefined;
      checking.throwIfAborted();
      active=true;
      const close=async()=>{active=false;signal.removeEventListener('abort',close);await w.close();};
      signal.addEventListener('abort',close,{once:true});
      return {url,close,provider:p.name,...(password?{visitorPassword:password}:{})};
    }catch(error){
      active=false;
      const reason=timeout.aborted?'公网检查超时':w.signal.reason?.message??error.message;
      await w.close();
      signal.throwIfAborted();
      problems.push(p.name+'：'+reason);
    }
  }
  throw Error('未能建立公网房间。'+problems.join('；')+'。可以稍后重试。');
}
