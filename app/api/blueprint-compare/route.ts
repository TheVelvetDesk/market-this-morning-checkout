import { getStripeClient } from "@/lib/stripe";

const headers = { "Access-Control-Allow-Origin": "https://thevelvetdesk.org", "Access-Control-Allow-Methods":"POST, OPTIONS", "Access-Control-Allow-Headers":"Content-Type", "Cache-Control": "private, no-store" };
const reply = (status: number) => Response.json({ paid: status === 200 }, { status, headers });

export function OPTIONS(){return new Response(null,{status:204,headers})}
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > 512) return reply(400);
  const { session, fingerprint } = (await request.json().catch(() => null)) ?? {};
  if(request.headers.get('origin')!=='https://thevelvetdesk.org' || typeof fingerprint!=='string' || !/^[a-f0-9]{64}$/.test(fingerprint))return reply(400);
  if (typeof session !== "string" || !/^cs_live_[A-Za-z0-9]{24,140}$/.test(session)) return reply(400);
  const stripe = getStripeClient();
  if (!stripe) return reply(503);
  try {
    const s = await stripe.checkout.sessions.retrieve(session, { expand: ["line_items", "payment_intent.latest_charge"] });
    const lines = s.line_items;
    const pi = s.payment_intent;
    const charge = pi && typeof pi !== "string" && pi.latest_charge;
    if (!s.livemode || s.id !== session || s.status !== "complete" || s.payment_status !== "paid"
        || s.mode !== "payment" || s.currency !== "usd" || s.amount_total !== 1900 || s.client_reference_id !== fingerprint
        || !lines || lines.has_more || lines.data.length !== 1 || lines.data[0].quantity !== 1
        || lines.data[0].price?.id !== "price_1Un7bU85dWAjSsrAhJjUkrTf"
        || !charge || typeof charge === "string" || charge.amount_refunded > 0 || charge.refunded || charge.disputed || !charge.paid) return reply(403);
    return reply(200);
  } catch (error) {
    return reply((error as {code?:string})?.code === "resource_missing" ? 403 : 503);
  }
}
