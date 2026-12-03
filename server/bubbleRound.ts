import {randomInt} from 'node:crypto';
import {MAX_SHOTS,MIN_CASHOUT_SCORE,multiplier} from '../public/bubbleblast/game-core.mjs';

export const BUBBLE_MODEL='bubble-shots-v1';
const W=420,R=19,D=38,ROWS=15,COLS=10,SHOT_Y=655,FAIL_Y=532;
type Bubble={r:number;c:number;color:number};
const key=(r:number,c:number)=>r*COLS+c;
const cell=(r:number,c:number)=>({x:R+D*c+(r%2?R:0),y:145+33*r});
const neighbors=Array.from({length:ROWS*COLS},(_,i)=>{
 const p=cell(Math.floor(i/COLS),i%COLS);
 return Array.from({length:ROWS*COLS},(_,j)=>j).filter(j=>{const q=cell(Math.floor(j/COLS),j%COLS);return i!==j&&Math.hypot(p.x-q.x,p.y-q.y)<D+3;});
});
function choose(grid:Bubble[]){const colors=[...new Set(grid.map(b=>b.color).filter(c=>c<6))];return colors.length?colors[randomInt(colors.length)]:randomInt(6);}
export function createBubbleRound(bet:{gameId:string;userId:string;betAmount:number},config:any){
 const grid:Bubble[]=[];
 for(let r=0;r<5;r++)for(let c=0;c<COLS;c++)if(!(r>=2&&c>=4&&c<=6||r>=4&&c>=3&&c<=7))grid.push({r,c,color:r===3&&(c===2||c===3)?6:randomInt(6)});
 const cap=Number(config?.maxMultiplier);
 return {model:BUBBLE_MODEL,userId:bet.userId,gameId:bet.gameId,stakeCents:Math.round(bet.betAmount*100),
  grid,shot:choose(grid),next:choose(grid),score:0,streak:0,version:0,max:Number.isFinite(cap)&&cap>=1?Math.min(8,Math.round(cap*100)/100):8,outcome:'active' as 'active'|'clear'|'lose'};
}
type Round=ReturnType<typeof createBubbleRound>;
const fail=(msg:string)=>Object.assign(new Error(msg),{status:409});
export function bubbleMultiplier(round:Round){return Math.min(round.max,multiplier(round.score));}
export function bubblePayout(round:Round,result:unknown){
 if(round.outcome==='lose'||(round.outcome==='active'&&result==='lose'))return 0;
 if(round.outcome!=='clear'&&(result!=='cashout'||round.score<MIN_CASHOUT_SCORE))throw fail('Prêmio ainda indisponível.');
 return Math.round(round.stakeCents*bubbleMultiplier(round));
}
export function publicBubbleRound(round:Round){
 const eligible=round.outcome==='clear'||(round.outcome==='active'&&round.score>=MIN_CASHOUT_SCORE);
 return {grid:round.grid,shot:round.shot,next:round.next,score:round.score,version:round.version,outcome:round.outcome,
  multiplier:bubbleMultiplier(round),eligible,payoutCents:eligible?bubblePayout(round,'cashout'):0};
}
export function advanceBubbleRound(round:Round,move:{x:number;y:number;version:number}){
 if(move.version!==round.version||round.outcome!=='active')throw fail('Rodada indisponível.');
 if(!Number.isFinite(move.x)||!Number.isFinite(move.y)||move.x<0||move.x>W||move.y<0||move.y>700)throw fail('Mira inválida.');
 const grid=new Map(round.grid.map(b=>[key(b.r,b.c),b]));
 let x=W/2,y=SHOT_Y,dx=move.x-x,dy=Math.min(-10,move.y-y);
 const length=Math.hypot(dx,dy);let vx=dx/length*570,vy=dy/length*570;
 for(let i=0;i<4200;i++){
  x+=vx/120;y+=vy/120;
  if(x<R){x=R;vx=Math.abs(vx);}if(x>W-R){x=W-R;vx=-Math.abs(vx);}
  if(y<=R+4||[...grid.values()].some(b=>{const p=cell(b.r,b.c);return Math.hypot(p.x-x,p.y-y)<D-2;}))break;
 }
 let target=-1,distance=Infinity;
 for(let i=0;i<ROWS*COLS;i++){
  if(grid.has(i)||i>=COLS&&!neighbors[i].some(n=>grid.has(n)))continue;
  const p=cell(Math.floor(i/COLS),i%COLS),d=Math.hypot(p.x-x,p.y-y);if(d<distance){target=i;distance=d;}
 }
 const out={...round,version:round.version+1};
 if(target===-1)return {...out,outcome:'lose' as const};
 grid.set(target,{r:Math.floor(target/COLS),c:target%COLS,color:round.shot});
 function connected(seeds:number[],sameColor:boolean){
  const seen=new Set(seeds);for(const i of seen)for(const j of neighbors[i])if(grid.has(j)&&(!sameColor||grid.get(j)?.color===round.shot))seen.add(j);return seen;
 }
 const matched=connected([target],true);
 out.streak=0;
 if(matched.size>=3){
  for(const i of matched)grid.delete(i);
  const anchored=connected([...grid.keys()].filter(i=>i<COLS),false);
  let dropped=0;for(const i of grid.keys())if(!anchored.has(i)){grid.delete(i);dropped++;}
  out.streak=round.streak+1;out.score+=matched.size*12+dropped*18+Math.min(out.streak-1,4)*10;
 }
 if(!grid.size||bubbleMultiplier(out)>=Math.min(5,round.max)&&out.score>=MIN_CASHOUT_SCORE)out.outcome='clear';
 else if(out.version>=MAX_SHOTS)out.outcome='lose';
 if(out.outcome==='active'&&out.version%6===0){
  const saved=[...grid.values()];grid.clear();for(const b of saved)if(b.r+1<ROWS)grid.set(key(b.r+1,b.c),{...b,r:b.r+1});
  for(let c=0;c<COLS;c++)grid.set(c,{r:0,c,color:randomInt(6)});
 }
 out.grid=[...grid.values()];
 if(out.outcome==='active'&&out.grid.some(b=>cell(b.r,b.c).y>=FAIL_Y))out.outcome='lose';
 out.shot=round.next;out.next=choose(out.grid);
 return out;
}
