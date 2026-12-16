import { getStripeClient } from "@/lib/stripe";

const headers = { "Access-Control-Allow-Origin": "https://thevelvetdesk.org", "Access-Control-Allow-Methods":"POST, OPTIONS", "Access-Control-Allow-Headers":"Content-Type", "Cache-Control": "private, no-store" };
const reply = (status: number) => Response.json({ paid: status === 200 }, { status, headers });

export function OPTIONS(){return new Response(null,{status:204,headers})}
const catalog: Record<string,[number,string,string]> = {"fees":[1900,"price_1UnLwu85dWAjSsrAGj9AMK4R","plink_1UnLwz85dWAjSsrAVwePq21u"],"paint":[2900,"price_1UnLx385dWAjSsrAlVUGPafE","plink_1UnLx885dWAjSsrA2SrWY840"],"food":[1900,"price_1UnLxC85dWAjSsrA05Of1ENL","plink_1UnLxG85dWAjSsrAk8DRoZ7T"],"dup":[1900,"price_1UnLxJ85dWAjSsrAZa94vqsS","plink_1UnLxN85dWAjSsrAZL4ZZNUZ"],"floor":[2900,"price_1UnLxR85dWAjSsrAvJzlxxJy","plink_1UnLxY85dWAjSsrA8K0zYmUI"]};
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > 512) return reply(400);
  const { session, tool } = (await request.json().catch(() => null)) ?? {};
  if(request.headers.get('origin')!=='https://thevelvetdesk.org' || typeof tool!=='string' || !Object.hasOwn(catalog,tool))return reply(400);
  if (typeof session !== "string" || !/^cs_live_[A-Za-z0-9]{24,140}$/.test(session)) return reply(400);
  const [amount,price,link]=catalog[tool];
  const stripe = getStripeClient();
  if (!stripe) return reply(503);
  try {
    const s = await stripe.checkout.sessions.retrieve(session, { expand: ["line_items", "payment_intent.latest_charge"] });
    const lines = s.line_items;
    const pi = s.payment_intent;
    const charge = pi && typeof pi !== "string" && pi.latest_charge;
    if (!s.livemode || s.id !== session || s.status !== "complete" || s.payment_status !== "paid"
        || s.mode !== "payment" || s.currency !== "usd" || s.amount_total !== amount || s.payment_link !== link || !/^[a-f0-9]{64}$/.test(s.client_reference_id||'')
        || !lines || lines.has_more || lines.data.length !== 1 || lines.data[0].quantity !== 1
        || lines.data[0].price?.id !== price
        || !charge || typeof charge === "string" || charge.amount_refunded > 0 || charge.refunded || charge.disputed || !charge.paid) return reply(403);
    return Response.json({paid:true,key:s.client_reference_id},{headers});
  } catch (error) {
    return reply((error as {code?:string})?.code === "resource_missing" ? 403 : 503);
  }
}
