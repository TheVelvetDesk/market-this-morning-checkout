import {getCache} from '@vercel/functions'
import {verify} from 'node:crypto'
export const dynamic='force-dynamic'
export const preferredRegion='iad1'
const origin='https://thevelvetdesk.org'
const headers={'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'}
const products=new Set<string>(["credit-card-processing-fee-calculator", "painting-estimate-calculator", "food-cost-calculator", "duplicate-payment-finder", "flooring-takeoff-software", "electrical-takeoff", "plumbing-takeoff", "hvac-takeoff", "fire-sprinkler-takeoff", "invoice-auditor", "blueprint-compare", "cleaning-estimate", "podcast-sync", "electrical-material-takeoff-spreadsheet", "plumbing-fixture-count-calculator", "hvac-ductwork-material-calculator", "sprinkler-head-quantity-estimator", "flooring-waste-calculator", "interior-painting-labor-calculator", "construction-change-order-template", "contractor-invoice-checklist", "bank-statement-to-excel", "wh-347-certified-payroll", "food-cost-spreadsheet", "construction-takeoff-template", "painting-estimate-template"])
const events=new Set(['view','use','inputFile','result','checkout','error','tour','example','download'])
const today=(i=0)=>new Date(Date.now()-i*86400000).toISOString().slice(0,10)
type Counts=Record<string,number>
const cache=()=>getCache({namespace:'tool-counts-v1'})
export async function POST(req:Request){
 if(req.headers.get('origin')!==origin||!req.headers.get('content-type')?.startsWith('text/plain')||Number(req.headers.get('content-length')||0)>100)return new Response(null,{status:403})
 const raw=await req.text()
 const [tool,event]=raw.split('/')
 if(!products.has(tool)||!events.has(event)||raw!==tool+'/'+event)return new Response(null,{status:400})
 const key=today()+':'+tool,c=cache()
 const counts=(await c.get(key) as Counts|null)||{}
 counts[event]=(counts[event]||0)+1
 await c.set(key,counts,{ttl:8*86400})
 console.info('tool-event',tool,event)
 return new Response(null,{status:204,headers})
}
const pub=`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAQKeeVb67WqnGFNMhI6kWosy1+Cn+W592N/teC5hwFxk=
-----END PUBLIC KEY-----`
export async function GET(req:Request){
 const time=req.headers.get('x-time')||'',sig=req.headers.get('x-proof')||''
 if(!/^\d{13}$/.test(time)||Math.abs(Number(time)-Date.now())>90000||!verify(null,Buffer.from('velvet-counts:'+time),pub,Buffer.from(sig,'base64')))return new Response(null,{status:403})
 const c=cache(),days=[]
 for(let i=0;i<7;i++){
  const day=today(i)
  const rows=await Promise.all([...products].map(async tool=>[tool,await c.get(day+':'+tool)]))
  days.push({day,rows:Object.fromEntries(rows.filter(x=>x[1]))})
 }
 return Response.json({days},{headers:{'Cache-Control':'no-store'}})
}
