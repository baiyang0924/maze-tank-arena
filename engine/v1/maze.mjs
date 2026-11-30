// 迷宫与出生点使用独立种子。交换出生顺序、增加外观或采样 AI 都不会改变地图。
export const CELL = 64;
export const BODY_RADIUS = 12;
export const SHOT_RADIUS = 3;
export const WALL_HALF = 2;
const indexes = new WeakMap();

export function seedNumber(value) {
  let h = 2166136261;
  for (const c of String(value)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
export function randomStream(seed) {
  let s = seedNumber(seed);
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let v = Math.imul(s ^ s >>> 15, 1 | s);
    v = (v + Math.imul(v ^ v >>> 7, 61 | v)) ^ v;
    return ((v ^ v >>> 14) >>> 0) / 4294967296;
  };
}

export function makeMaze(cols, rows, seed) {
  const rng = randomStream(seed);
  const vertical = Array.from({length: rows}, () => Array(cols + 1).fill(true));
  const horizontal = Array.from({length: rows + 1}, () => Array(cols).fill(true));
  const start = Math.floor(rng() * cols * rows);
  const visited = new Set([start]), stack = [start];
  while (stack.length) {
    const current = stack.at(-1), x = current % cols, y = Math.floor(current / cols);
    const next = [[x-1,y], [x+1,y], [x,y-1], [x,y+1]].filter(([a,b]) =>
      a >= 0 && b >= 0 && a < cols && b < rows && !visited.has(b*cols+a));
    if (!next.length) { stack.pop(); continue; }
    const [a,b] = next[Math.floor(rng() * next.length)];
    if (a === x) horizontal[Math.max(y,b)][x] = false;
    else vertical[y][Math.max(x,a)] = false;
    visited.add(b*cols+a); stack.push(b*cols+a);
  }
  const walls = [];
  for (let y=0; y<rows; y++) for (let x=0; x<=cols; x++) {
    if (vertical[y][x] && (x===0 || x===cols || rng()>0.18)) {
      walls.push({x1:x*CELL,y1:y*CELL,x2:x*CELL,y2:(y+1)*CELL});
    }
  }
  for (let y=0; y<=rows; y++) for (let x=0; x<cols; x++) {
    if (horizontal[y][x] && (y===0 || y===rows || rng()>0.18)) {
      walls.push({x1:x*CELL,y1:y*CELL,x2:(x+1)*CELL,y2:y*CELL});
    }
  }
  return {cols,rows,cell:CELL,width:cols*CELL,height:rows*CELL,walls};
}

// 墙段放入相邻网格；射线只遍历其扫过的区域，寻路共用同一静态索引。
export function mazeIndex(maze) {
  let cache = indexes.get(maze);
  if (cache) return cache;
  const {cols,rows,cell} = maze;
  const buckets = Array.from({length: cols*rows}, () => []);
  const edges = Array.from({length: cols*rows}, () => []);
  const blocked = new Set();
  for (const wall of maze.walls) {
    const {x1,y1,x2,y2} = wall;
    const ax = Math.min(x1,x2), bx = Math.max(x1,x2), ay = Math.min(y1,y2), by = Math.max(y1,y2);
    for (let y = Math.max(0,Math.floor((ay-.01)/cell)); y <= Math.min(rows-1,Math.floor((by+.01)/cell)); y++) {
      for (let x = Math.max(0,Math.floor((ax-.01)/cell)); x <= Math.min(cols-1,Math.floor((bx+.01)/cell)); x++) {
        buckets[y*cols+x].push(wall);
      }
    }
    if (ax===bx) {
      for (let y = Math.floor(ay/cell); y<by/cell; y++) blocked.add('v'+(y* (cols+1) + ax/cell));
    } else {
      for (let x = Math.floor(ax/cell); x<bx/cell; x++) blocked.add('h'+(ay/cell*cols+x));
    }
  }
  for (let y=0; y<rows; y++) for (let x=0; x<cols; x++) {
    const i=y*cols+x;
    if (x>0 && !blocked.has('v'+(y*(cols+1)+x))) edges[i].push(i-1);
    if (x<cols-1 && !blocked.has('v'+(y*(cols+1)+x+1))) edges[i].push(i+1);
    if (y>0 && !blocked.has('h'+i)) edges[i].push(i-cols);
    if (y<rows-1 && !blocked.has('h'+(i+cols))) edges[i].push(i+cols);
  }
  cache={buckets,edges}; indexes.set(maze,cache);
  return cache;
}

export function wallsNear(maze,x,y,ex,ey,pad) {
  const {cols,rows,cell} = maze, {buckets} = mazeIndex(maze);
  const x0=Math.max(0,Math.floor((Math.min(x,ex)-pad)/cell));
  const x1=Math.min(cols-1,Math.floor((Math.max(x,ex)+pad)/cell));
  const y0=Math.max(0,Math.floor((Math.min(y,ey)-pad)/cell));
  const y1=Math.min(rows-1,Math.floor((Math.max(y,ey)+pad)/cell));
  if (x0===x1 && y0===y1) return buckets[y0*cols+x0];
  const result=new Set();
  for (let b=y0; b<=y1; b++) for(let a=x0; a<=x1; a++) {
    for (const wall of buckets[b*cols+a]) result.add(wall);
  }
  return result;
}

// 在所有格心中贪心选择距已有出生点最远的点，避免开局重叠。
export function spawnCells(maze,count,seed) {
  const random=randomStream(seed), cells=Array.from({length:maze.cols*maze.rows},(_,i)=>i);
  for(let i=cells.length-1; i>0; i--) {
    const j=Math.floor(random()*(i+1));
    [cells[i],cells[j]]=[cells[j],cells[i]];
  }
  const chosen=[cells[0]];
  const distance=i=>Math.min(...chosen.map(j => (i%maze.cols-j%maze.cols)**2 +
    (Math.floor(i/maze.cols)-Math.floor(j/maze.cols))**2));
  while(chosen.length<count) {
    let best=-1,bestDistance=-1;
    for(const i of cells) {
      const d=distance(i);
      if(d>bestDistance){best=i;bestDistance=d;}
    }
    chosen.push(best);
  }
  return chosen;
}
