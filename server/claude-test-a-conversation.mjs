// The one Claude session that keeps answering. Memory only: this object holds
// the waiting question and its code for a moment and never stores or logs them.
// Every method that changes it runs without awaiting, so no two requests can
// interleave inside one. If the object restarts, the session's next call
// rebuilds it from the stored answered question.
import {sameDigest} from "./claude-test-a-reply.mjs";
export const TIMINGS=Object.freeze({
  // The longest one next_question call waits. If Claude drops the call, a question sent
  // before it ends goes to nobody and is only asked again when the session calls back; so keep it short.
  holdMs:25_000,
  afterAnswerMs:10_000, // an answer arrived: the session should call within this
  afterHoldMs:25_000,   // a wait ended empty: the session should call again within this
  // The longest a new question waits for the session. The page gives up on a
  // launch after 15 s and starting a task may take 5 s, so this must stay short.
  handoverMs:8_000,
  idleMs:3_600_000,sessionMs:14_400_000,maxQuestions:100,
  codeMs:1_800_000      // a delivered question's code ends then (CODE_TTL_MS): so does the wait for its answer
});
const NONE=Object.freeze({kind:"none"}),ENDED=Object.freeze({kind:"ended"}),START=Object.freeze({delivered:false});
export function createConversation({now,timings={},schedule=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)}){
  const T={...TIMINGS,...timings};
  let c=null,closed=[];
  const usable=t=>c!==null&&t-c.answeredAt<T.idleMs&&t-c.startedAt<T.sessionMs&&c.turns<T.maxQuestions;
  const reachable=t=>usable(t)&&Boolean(c.sessionId)&&!c.delivered&&(c.waiter!==null||t<c.expectedUntil);
  // Its hashes are remembered a little longer, so the old session hears
  // "ended" rather than a refusal.
  function end(){
    const old=c;if(!old)return;
    c=null;closed=[...closed,old.hash,...(old.delivered?[old.delivered.hash]:[])].slice(-8);
    old.waiter?.done(ENDED);old.arrival?.giveUp();
  }
  // record: the ledger's record of the question that was just answered.
  function begin(hash,record,answeredAt,expectedUntil){
    c={hash,requestId:record.id,answeredAt,expectedUntil,startedAt:record.startedAt??record.createdAt,turns:record.turns??1,
      sessionId:record.sessionId??null,sessionUrl:record.sessionUrl??null,waiter:null,arrival:null,delivered:null};
  }
  return Object.freeze({
    end,
    state(){const t=now();if(c?.delivered&&t-c.deliveredAt>=T.codeMs)end();return {canContinue:reachable(t),open:reachable(t)||Boolean(c?.delivered)};},
    // An answer was accepted. A launch that is still pending gets its session
    // from launched(); one that ended without a session can't continue.
    answered(hash,record){
      const t=now();
      if(sameDigest(c?.delivered?.hash,hash)){
        c.hash=hash;c.requestId=record.id;c.delivered=null;c.answeredAt=t;c.expectedUntil=t+T.afterAnswerMs;return;
      }
      end();begin(hash,record,t,t+T.afterAnswerMs);
      if(record.state!=="launched"&&record.state!=="pending")end();
    },
    launched(id,result){
      if(c?.requestId!==id||c.sessionId)return;
      if(result.state==="launched"){c.sessionId=result.sessionId;c.sessionUrl=result.sessionUrl;}else end();
    },
    // null = this code opens nothing here. rebuild(hash) gives the stored
    // answered question after a restart; stillOpen(id) says whether a delivered
    // question can still be answered.
    next(hash,{until,rebuild,stillOpen}){
      const t=now();
      // A sign-in that has ended hears nothing, whatever its code opens.
      if((until??Infinity)<=t)return NONE;
      if(!c||!sameDigest(c.hash,hash)){
        if(closed.some(x=>sameDigest(x,hash)))return ENDED;
        const stored=rebuild(hash);
        if(!stored)return null;
        end();begin(hash,stored.record,stored.answeredAt,0);
        if(!["launched","pending"].includes(stored.record.state)){end();return ENDED;}
      }
      // The response that carried this question may have been lost.
      if(c.delivered){
        if(stillOpen(c.delivered.id))return {kind:"question",code:c.delivered.code,text:c.delivered.text};
        end();return ENDED;
      }
      if(!usable(t)){end();return ENDED;}
      c.waiter?.done(NONE);
      return new Promise(resolve=>{
        const mine=c,waiter={until:until??Infinity,done(value){cancel(waiter.timer);if(mine.waiter===waiter)mine.waiter=null;resolve(value);}};
        waiter.timer=schedule(()=>{
          if(mine.waiter!==waiter)return;
          const at=now();
          if(!usable(at)){end();return;}
          mine.expectedUntil=at+T.afterHoldMs;waiter.done(NONE);
        },Math.max(0,Math.min(T.holdMs,c.answeredAt+T.idleMs-t,c.startedAt+T.sessionMs-t,(until??Infinity)-t)));
        mine.waiter=waiter;
        mine.arrival?.deliver();
      });
    },
    // The new question has won its claim. {delivered:true,...} means the open
    // session has it; {delivered:false} means it never will, so a task may start.
    // commit({startedAt,turns}) records the turn and throws if the claim is gone.
    handover(question,{fresh,until,commit}){
      const t=now();
      if(fresh||!reachable(t)){end();return START;}
      const mine=c;
      // A timer can run late, so the sign-in's end is checked again here: a
      // waiter past it gets nothing, and the question waits for the next call.
      if(c.waiter&&c.waiter.until<=t){c.expectedUntil=t+T.afterHoldMs;c.waiter.done(NONE);}
      const deliver=()=>{
        commit({startedAt:mine.startedAt,turns:mine.turns+1});
        mine.turns++;mine.delivered=question;mine.deliveredAt=now();
        mine.waiter.done({kind:"question",code:question.code,text:question.text});
        return {delivered:true,sessionId:mine.sessionId,sessionUrl:mine.sessionUrl};
      };
      if(c.waiter)return deliver();
      return new Promise((resolve,reject)=>{
        const settle=fn=>{cancel(timer);mine.arrival=null;fn();};
        const timer=schedule(()=>{if(mine.arrival)end();},Math.max(0,Math.min(T.handoverMs,mine.expectedUntil-t,until-t)));
        mine.arrival={
          deliver:()=>settle(()=>{try{resolve(deliver());}catch(e){reject(e);}}),
          giveUp:()=>settle(()=>resolve(START))
        };
      });
    }
  });
}
