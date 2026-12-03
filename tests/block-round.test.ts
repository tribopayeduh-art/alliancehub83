import test from 'node:test';
import assert from 'node:assert/strict';
import {advanceBlockRound, blockPayout, createBlockRound, publicBlockRound} from '../server/blockRound.ts';

const round = (betAmount = 10) => createBlockRound(
  {userId:'test',gameId:'g_block_puzzle',betAmount,difficulty:'medium'},
  {maxMultiplier:3,initialMultiplier:1,minCashoutMultiplier:1.05},false);
const piece = {id:'single',shape:[[1 as const]],color:'green',glow:''};

test('a validated line changes the payable multiplier and the offer agrees with the credited amount',()=>{
  const start = round();
  start.multiplier = 128;
  start.board[0].fill('green',0,7);
  start.pieces = [piece,piece];
  const next = advanceBlockRound(start,{version:0,pieceIndex:0,row:0,col:7});
  assert.equal(publicBlockRound(next).multiplier,1.71);
  assert.equal(blockPayout(next),1710);
  assert.equal(publicBlockRound(next).payout,17.10);
  assert.equal(next.lines,1);
  assert.deepEqual(next.board[0],Array(8).fill(null));
  assert.equal(publicBlockRound({...next,lines:0}).eligible,false);
  assert.throws(()=>blockPayout({...next,lines:0}),/linha/);
});

test('invalid, replayed and early requests do not advance the round or provide a cashout',()=>{
  const start = round();
  start.pieces=[piece,piece];
  assert.throws(()=>blockPayout(start),/linha/);
  assert.throws(()=>advanceBlockRound(start,{version:0,pieceIndex:0,row:-1,col:0}));
  const next=advanceBlockRound(start,{version:0,pieceIndex:0,row:0,col:0});
  assert.throws(()=>advanceBlockRound(next,{version:0,pieceIndex:0,row:1,col:1}));
  assert.throws(()=>advanceBlockRound(next,{version:1,pieceIndex:0,row:0,col:0}));
  assert.equal(start.board[0][0],null);
});

test('payout rounds at currency precision; a terminal loss cannot pay',()=>{
  const game=round(10.01);
  game.multiplier=171;
  game.lines=1;
  assert.equal(blockPayout(game),1712);
  game.over=true;
  assert.equal(blockPayout(game),0);
  assert.equal(publicBlockRound(game).eligible,false);
});

test('the database credits exactly the displayed cashout once, ignoring client money', async (t)=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {readFileSync,readdirSync}=await import('node:fs');
  const {dbService,documentDb}=await import('../server/db.ts');
  const {blockSettlement}=await import('../server/blockSettlement.ts');
  const pg=new PGlite();
  t.after(()=>pg.close());
  await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  const dir=new URL('../supabase/migrations/',import.meta.url);
  await pg.exec(readFileSync(new URL(readdirSync(dir).find(n=>n.endsWith('_inex_authoritative_store.sql'))!,dir),'utf8'));
  t.mock.method(documentDb,'rpc',async(name:string,args:Record<string,unknown>)=>{
    const values=Object.values(args).map(v=>typeof v==='object'?JSON.stringify(v):v);
    const answer=await pg.query<{result:any}>(`select public.${name}(${values.map((_,i)=>'$'+(i+1)).join(',')}) result`,values as any[]);
    return answer.rows[0].result;
  });
  const gameId='g_block_puzzle',betId='test-block',userId='block-player';
  await documentDb.collection('users').doc(userId).set({balance:100,role:'user'});
  await documentDb.collection('gameConfigs').doc(gameId).set({minBet:1,maxBet:500,maxMultiplier:3,rtpPercent:95});
  const bet={id:betId,userId,gameId,betAmount:10,payoutAmount:0,multiplier:1,status:'active',difficulty:'medium',createdAt:new Date().toISOString()} as const;
  assert.equal(await blockSettlement.start(bet),90);
  const initial=round();
  initial.multiplier=128;
  initial.board[0].fill('green',0,7);
  initial.pieces=[piece,piece];
  await documentDb.collection('roundAuthorities').doc(betId).set({...initial,userId,gameId});
  const offer=await blockSettlement.moveBlockRound(betId,userId,{version:0,pieceIndex:0,row:0,col:7});
  assert.equal(offer.payout,17.10);
  await assert.rejects(blockSettlement.settle(betId,userId,0),/Atualize/);
  const settle=()=>blockSettlement.settle(betId,userId,offer.version);
  assert.deepEqual(await Promise.all([settle(),settle()]),[107.1,107.1]);
  const result=await dbService.getGameBetById(betId);
  assert.equal(result?.payoutAmount,17.10);
  assert.equal(result?.multiplier,1.71);
  assert.equal(result?.profitAmount,7.10);
});

test('Bubble settle credits the validated shot quote and ignores amounts sent by the browser',async t=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const {readFileSync,readdirSync}=await import('node:fs');
 const {dbService,documentDb}=await import('../server/db.ts');
 const {blockSettlement}=await import('../server/blockSettlement.ts');
 const {createBubbleRound}=await import('../server/bubbleRound.ts');
 const {settleBubble}=await import('../server/gameSync.ts');
 const pg=new PGlite();t.after(()=>pg.close());
 await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;');
 const dir=new URL('../supabase/migrations/',import.meta.url);
 await pg.exec(readFileSync(new URL(readdirSync(dir).find(n=>n.endsWith('_inex_authoritative_store.sql'))!,dir),'utf8'));
 t.mock.method(documentDb,'rpc',async(name:string,args:Record<string,unknown>)=>{
  const values=Object.values(args).map(v=>typeof v==='object'?JSON.stringify(v):v);
  return (await pg.query<{result:any}>(`select public.${name}(${values.map((_,i)=>'$'+(i+1)).join(',')}) result`,values as any[])).rows[0].result;
 });
 const user={id:'bubble-owner',balance:100,role:'user'} as any;
 const bet={id:'bubble-shots_test',gameId:'g_bubble_blast',userId:user.id,betAmount:10,payoutAmount:0,multiplier:1,status:'active',difficulty:'medium',createdAt:new Date().toISOString()} as const;
 await documentDb.collection('users').doc(user.id).set(user);
 assert.equal(await blockSettlement.start(bet),90);
 await documentDb.collection('roundAuthorities').doc(bet.id).set({...createBubbleRound(bet,{maxMultiplier:8}),grid:[{r:0,c:4,color:0},{r:0,c:5,color:0},{r:0,c:0,color:1}],shot:0,next:1});
 const cash=(version:number)=>settleBubble(dbService,user,{betId:bet.id,version,result:'cashout',score:1e9,payout:1e9});
 await assert.rejects(cash(0),/indisponível/);
 const move={betId:bet.id,action:'shoot',version:0,x:210,y:200};
 assert.equal((await settleBubble(dbService,user,move)).round?.payoutCents,1510);
 assert.equal((await settleBubble(dbService,user,move)).round?.version,1);
 for(const result of await Promise.all([cash(1),cash(1)])){assert.equal(result.payoutAmount,15.10);assert.equal(result.balanceCents,10510);}
});
