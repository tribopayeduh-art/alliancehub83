import test from 'node:test';
import assert from 'node:assert/strict';
import {advanceBubbleRound,bubblePayout,createBubbleRound,publicBubbleRound} from '../server/bubbleRound.ts';

const bet={gameId:'g_bubble_blast',userId:'bubble-owner',betAmount:10};

test('server traces a shot and derives the cashout from the score it awarded',()=>{
 const initial={...createBubbleRound(bet,{maxMultiplier:8}),grid:[{r:0,c:4,color:0},{r:0,c:5,color:0},{r:0,c:0,color:1}],shot:0,next:1};
 assert.throws(()=>bubblePayout(initial,'clear'),/indisponível/);
 const shot=advanceBubbleRound(initial,{x:210,y:200,version:0});
 assert.equal(shot.score,36);
 assert.deepEqual(shot.grid,[{r:0,c:0,color:1}]);
 assert.equal(publicBubbleRound(shot).multiplier,1.51);
 assert.equal(publicBubbleRound(shot).payoutCents,1510);
 assert.equal(bubblePayout(shot,'cashout'),1510);
 assert.equal(bubblePayout(shot,'lose'),0);
 assert.throws(()=>advanceBubbleRound(shot,{x:210,y:200,version:0}));
 assert.throws(()=>advanceBubbleRound(initial,{x:Infinity,y:200,version:0}));
});
