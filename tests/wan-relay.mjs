import http from 'node:http';
import {once} from 'node:events';
import {WebSocket,WebSocketServer} from 'ws';

// 仅绑定回环地址。HTTP 直接转发，WebSocket 消息在双向有序队列中施加延时、抖动和限速。
export const network={oneWayMs:90,jitterMs:[-18,6,18,-9,12,0],bytesPerSecond:128*1024};

export async function startTestRelay(gateway) {
  const server=http.createServer((req,res)=>{
    const upstream=http.request({hostname:'127.0.0.1',port:gateway,path:req.url,method:req.method,
      headers:{...req.headers,host:'127.0.0.1:'+gateway}},response=>{
      res.writeHead(response.statusCode,response.headers);response.pipe(res);
    });
    upstream.on('error',()=>{res.writeHead(502);res.end();});
    req.pipe(upstream);
  });
  const sockets=new WebSocketServer({noServer:true}),connections=new Set(),traffic=[];
  let downBlock=0;
  function forward(from,to,direction,pending) {
    let nextByte=0,lastDelivery=0,serial=0;
    from.on('message',(data,binary)=>{
      const now=performance.now();
      const bytes=data.byteLength;
      nextByte=Math.max(now,nextByte)+bytes*1000/network.bytesPerSecond;
      const jitter=network.jitterMs[serial++%network.jitterMs.length];
      lastDelivery=Math.max(lastDelivery+.01,nextByte+network.oneWayMs+jitter,
        direction==='down'?downBlock:0);
      const timer=setTimeout(()=>{
        pending.delete(timer);
        if(to.readyState!==WebSocket.OPEN)return;
        to.send(data,{binary});
        if(direction==='down') {
          const type=!binary && JSON.parse(data.toString()).type;
          traffic.push({type,bytes,at:performance.now()});
        }
      },Math.max(0,lastDelivery-now));
      pending.add(timer);
    });
  }
  server.on('upgrade',(req,socket,head)=>{
    const peer=new WebSocket('ws://127.0.0.1:'+gateway+req.url,{origin:'http://127.0.0.1:'+gateway});
    const pending=new Set();
    connections.add(peer);
    peer.once('error',()=>socket.destroy());
    peer.once('open',()=>sockets.handleUpgrade(req,socket,head,client=>{
      connections.add(client);
      forward(client,peer,'up',pending);forward(peer,client,'down',pending);
      const close=()=>{
        for(const timer of pending)clearTimeout(timer);
        pending.clear();peer.terminate();client.terminate();
        connections.delete(peer);connections.delete(client);
      };
      peer.once('close',close);client.once('close',close);client.on('error',()=>{});
    }));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  return {origin:'http://127.0.0.1:'+server.address().port,traffic,
    stall(ms){downBlock=performance.now()+ms;},
    disconnect(){for(const socket of connections)socket.terminate();},
    async close(){for(const socket of connections)socket.terminate();sockets.close();
      await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
  };
}
