import {advanceBubbleRound,BUBBLE_MODEL,bubbleMultiplier,bubblePayout,createBubbleRound,publicBubbleRound} from './bubbleRound.ts';
import {doc,getDoc,getDocumentStore,runTransaction} from './documentAdapter.ts';
import type {GameBetDB} from './db.ts';
import {advanceBlockRound,BLOCK_MODEL,blockPayout,createBlockRound,publicBlockRound} from './blockRound.ts';

const BLOCK_GAME_ID='g_block_puzzle';
const BUBBLE_GAME_ID='g_bubble_blast';
const documentDb=getDocumentStore();

export const blockSettlement={
  async start(bet: GameBetDB): Promise<number> {
    const bubble=bet.gameId===BUBBLE_GAME_ID;
    if(!bubble&&bet.gameId!==BLOCK_GAME_ID)throw new Error('Jogo inválido.');
    return runTransaction(documentDb, async transaction => {
      const userRef=doc(documentDb,'users',bet.userId),betRef=doc(documentDb,'gameBets',bet.id),configRef=doc(documentDb,'gameConfigs',bet.gameId);
      const user=(await transaction.get(userRef)).data();
      const previous=(await transaction.get(betRef)).data();
      if(!user||user.isBlocked||user.financialReviewHold||Number(user.financialDebt)>0)throw new Error('Conta indisponível para apostas enquanto houver conciliação financeira.');
      if(previous){
        if(previous.userId!==bet.userId||previous.gameId!==bet.gameId||previous.betAmount!==bet.betAmount)throw new Error('Aposta inválida ou já registrada.');
        return Number(user.balance);
      }
      const config=(await transaction.get(configRef)).data();
      if(config&&(config.status==='inactive'||config.maintenance))throw new Error('O jogo está em manutenção.');
      const balanceCents=Math.round(Number(user.balance)*100),amountCents=Math.round(Number(bet.betAmount)*100);
      if(!Number.isSafeInteger(balanceCents)||!Number.isSafeInteger(amountCents)||amountCents<=0||Math.abs(amountCents/100-bet.betAmount)>1e-8||amountCents>balanceCents)throw new Error('Saldo insuficiente ou aposta inválida.');
      if(config&&(amountCents<Math.round(Number(config.minBet||0)*100)||Number(config.maxBet)>0&&amountCents>Math.round(Number(config.maxBet)*100)))throw new Error('Aposta fora dos limites atuais do jogo.');
      const authority=bubble?createBubbleRound(bet,config):createBlockRound(bet,config,Boolean(user.isInfluencer));
      const balance=(balanceCents-amountCents)/100;
      if(authority)transaction.set(doc(documentDb,'roundAuthorities',bet.id),authority);
      transaction.update(userRef,{balance});transaction.set(betRef,bet);
      if(config){const wagered=Math.round((Number(config.totalWagered||0)+bet.betAmount)*100)/100;transaction.update(configRef,{totalWagered:wagered,totalBetsCount:Number(config.totalBetsCount||0)+1,ggr:Math.round((wagered-Number(config.totalPayout||0))*100)/100});}
      transaction.set(doc(documentDb,'transactions','stake_'+bet.id),{id:'stake_'+bet.id,userId:bet.userId,type:'bet',amount:bet.betAmount,status:'approved',paymentMethod:bubble?'BubbleWin':'BlockWin',description:'Entrada de jogo ('+bet.id+')',createdAt:bet.createdAt});
      return balance;
    });
  },

  async blockRoundState(betId:string,userId:string){
    const round=(await getDoc(doc(documentDb,'roundAuthorities',betId))).data();
    if(round?.model!==BLOCK_MODEL||round.userId!==userId)throw Object.assign(new Error('Rodada não encontrada.'),{status:404});
    return publicBlockRound(round as any);
  },

  async moveBlockRound(betId:string,userId:string,move:Parameters<typeof advanceBlockRound>[1]){
    return runTransaction(documentDb,async tx=>{
      const ref=doc(documentDb,'roundAuthorities',betId);
      const round=(await tx.get(ref)).data(),bet=(await tx.get(doc(documentDb,'gameBets',betId))).data();
      if(round?.model!==BLOCK_MODEL||round.userId!==userId||bet?.status!=='active')throw Object.assign(new Error('Rodada indisponível.'),{status:409});
      if (move.version !== round.version) return publicBlockRound(round as any);
      const next=advanceBlockRound(round as any,move);
      tx.set(ref,next);
      return publicBlockRound(next);
    });
  },

  async bubbleState(betId:string,userId:string){
    const round=(await getDoc(doc(documentDb,'roundAuthorities',betId))).data();
    if(round?.model!==BUBBLE_MODEL||round.userId!==userId)throw Object.assign(new Error('Rodada não encontrada.'),{status:404});
    return publicBubbleRound(round as any);
  },

  async shootBubble(betId:string,userId:string,move:Parameters<typeof advanceBubbleRound>[1]){
    return runTransaction(documentDb,async tx=>{
      const ref=doc(documentDb,'roundAuthorities',betId);
      const round=(await tx.get(ref)).data(),bet=(await tx.get(doc(documentDb,'gameBets',betId))).data();
      if(round?.model!==BUBBLE_MODEL||round.userId!==userId||bet?.status!=='active')
        throw Object.assign(new Error('Rodada indisponível.'),{status:409});
      if(move.version!==round.version)return publicBubbleRound(round as any);
      const next=advanceBubbleRound(round as any,move);
      tx.set(ref,next);
      return publicBubbleRound(next);
    });
  },

  async settle(betId:string,userId:string,blockVersion:unknown,gameId=BLOCK_GAME_ID,result?:unknown):Promise<number>{
    const bubble=gameId===BUBBLE_GAME_ID;
    return runTransaction(documentDb,async transaction=>{
      const betRef=doc(documentDb,'gameBets',betId),userRef=doc(documentDb,'users',userId);
      const bet=(await transaction.get(betRef)).data(),user=(await transaction.get(userRef)).data();
      if(!bet||bet.userId!==userId||!user||user.isBlocked||bet.gameId!==gameId)throw new Error('Aposta inválida.');
      if(bet.status!=='active')return Number(user.balance);
      const configRef=doc(documentDb,'gameConfigs',bet.gameId),config=(await transaction.get(configRef)).data();
      const authority=(await transaction.get(doc(documentDb,'roundAuthorities',betId))).data();
      if(authority?.model!==(bubble?BUBBLE_MODEL:BLOCK_MODEL)||authority.userId!==userId||authority.gameId!==gameId)
        throw Object.assign(new Error('Rodada anterior a esta versão. Consulte o suporte.'),{status:409});
      if(blockVersion!==authority.version)
        throw Object.assign(new Error('Atualize o tabuleiro antes de confirmar o resultado.'),{status:409});
      const payoutCents=bubble?bubblePayout(authority as any,result):blockPayout(authority as any),payout=payoutCents/100;
      const verifiedMultiplier=payout>0?(bubble?bubbleMultiplier(authority as any):authority.multiplier/100):0;
      const status=payout>0?'cashed_out':'lost';
      const balance=(Math.round(Number(user.balance)*100)+payoutCents)/100;
      transaction.update(userRef,{balance});transaction.update(betRef,{payoutAmount:payout,profitAmount:Math.round((payout-bet.betAmount)*100)/100,multiplier:verifiedMultiplier,status,settledAt:new Date().toISOString(),financialModel:'server-authoritative'});
      if(config){const paid=Math.round((Number(config.totalPayout||0)+payout)*100)/100;transaction.update(configRef,{totalPayout:paid,ggr:Math.round((Number(config.totalWagered||0)-paid)*100)/100});}
      if(payout>0)transaction.set(doc(documentDb,'transactions','game_'+betId),{id:'game_'+betId,userId,type:'win',amount:payout,status:'approved',paymentMethod:bubble?'BubbleWin':'BlockWin',description:'Prêmio de jogo ('+betId+')',createdAt:new Date().toISOString()});
      return balance;
    });
  }
};
