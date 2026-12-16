import {createHash} from 'node:crypto';
import {audit} from '@/lib/invoiceAudit';
import {getStripeClient} from '@/lib/stripe';

const origin='https://thevelvetdesk.org';
const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'private, no-store'};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers});
export function OPTIONS(){return new Response(null,{status:204,headers})}
const one='price_1Un7KB85dWAjSsrAHsFr1sjI',monthly='price_1Un7Na85dWAjSsrAbXsWZTgh';
const hits=new Map<string,number>();
let minute=0;
export async function POST(request:Request){
 if(request.headers.get('origin')!==origin||!request.headers.get('content-type')?.startsWith('application/json'))return reply({error:'Invalid source.'},403);
 if(Number(request.headers.get('content-length'))>400000)return reply({error:'Reduce the size of the batch.'},413);
 const now=Math.floor(Date.now()/60000);
 if(now!==minute){hits.clear();minute=now}
 const ip=request.headers.get('x-real-ip')||'unknown',n=(hits.get(ip)||0)+1;
 if(n>60)return reply({error:'Too many requests at once. Wait a minute and retry.'},429);
 hits.set(ip,n);
 const {input,session,action}=await request.json().catch(()=>null)??{};
 let result,hash='',remaining=0,plan=false,full=false,until=0,ending=false;
 if(input){
  try{result=audit(input)}catch(e){return reply({error:e instanceof Error?e.message:'Invalid input.'},400)}
  hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  full=result.total<=900;
 }
 if(session){
  if(typeof session!=='string'||!/^cs_live_[a-zA-Z0-9]{24,140}$/.test(session))return reply({error:'Invalid access link.'},403);
  const stripe=getStripeClient();
  if(!stripe)return reply({error:'Billing is temporarily unavailable.'},503);
  try{
   const s=await stripe.checkout.sessions.retrieve(session,{expand:['line_items','subscription','payment_intent.latest_charge']});
   const price=s.line_items?.data[0]?.price?.id;
   if(s.livemode&&s.status==='complete'&&s.currency==='usd'&&s.payment_status==='paid'&&s.line_items?.data.length===1&&s.line_items.data[0].quantity===1){
    if(s.mode==='subscription'&&price===monthly&&s.subscription&&typeof s.subscription!=='string'){
     const sub=s.subscription;
     const item=sub.items.data.find(i=>i.price.id===monthly);
     until=item?.current_period_end||0;
     if(item&&sub.status==='active'&&until>Date.now()/1000){
      if(action==='cancel'&&!sub.cancel_at_period_end) {
       const updated=await stripe.subscriptions.update(sub.id,{cancel_at_period_end:true});
       ending=updated.cancel_at_period_end;
      }else ending=sub.cancel_at_period_end;
      plan=true;
      // One record per slot, rotated each billing period. Store no invoice details.
      const prefix=String(until)+':';
      const slots=Array.from({length:30},(_,i)=>'ia_slot_'+i);
      const occupied=(meta:Record<string,string>)=>slots.filter(k=>meta[k]?.startsWith(prefix));
      const taken=occupied(sub.metadata);
      remaining=30-taken.length;
      if(input&&!full){
       if(taken.some(k=>sub.metadata[k]===prefix+hash))full=true;
       else if(remaining>0&&action==='redeem'){
        const slot=slots.find(k=>!taken.includes(k))!;
        // Requests racing for the same slot must use the same Stripe idempotency key.
        const updated=await stripe.subscriptions.update(sub.id,
          {metadata:{[slot]:prefix+hash}},
          {idempotencyKey:'ia-'+sub.id+'-'+until+'-'+slot});
        if(updated.metadata[slot]!==prefix+hash)return reply({error:'Please try again after refreshing your plan.'},409);
        remaining=30-occupied(updated.metadata).length;
        full=true;
       }
      }
     }
    }else if(s.mode==='payment'&&price===one&&s.amount_total===900&&s.client_reference_id===hash){
     const pi=s.payment_intent;
     const c=pi&&typeof pi!=='string'&&pi.latest_charge;
     if(c&&typeof c!=='string'&&c.paid&&!c.refunded&&!c.disputed)full=true;
    }
   }
  }catch(e){return reply({error:(e as {code?:string}).code==='resource_missing'?'Access link not found.':'Stripe verification is unavailable. Keep your link and retry shortly.'},503)}
  if(!plan&&!full)return reply({error:'Access could not be verified. Check the exact original batch, file order and mapping, or your subscription. Do not pay again.'},403);
 }
 if(!result)return reply({plan,until,ending,remaining});
 const rows=result.rows.sort((a,b)=>b.flag-a.flag||b.issues.length-a.issues.length);
 const issues=rows.filter(r=>r.issues.length);
 return reply({hash,plan,until,ending,remaining,full,total:result.total,count:rows.length,exceptions:issues.length,
  unmatched:rows.filter(r=>r.ordered===null||r.received===null||!r.billed).length,
  rows:full?rows:rows.slice(0,1)});
}
