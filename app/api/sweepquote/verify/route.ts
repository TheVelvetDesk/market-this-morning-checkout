import { getStripeClient } from "@/lib/stripe";

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number) => Response.json({ paid: status === 200 }, { status, headers });

// Only answer for the specific Sweepquote price. No customer details leave this route.
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > 512) return reply(400);
  const { session } = (await request.json().catch(() => null)) ?? {};
  if (typeof session !== "string" || !/^cs_live_[A-Za-z0-9]{24,140}$/.test(session)) return reply(400);
  const stripe = getStripeClient();
  if (!stripe) return reply(503);
  try {
    const s = await stripe.checkout.sessions.retrieve(session, { expand: ["line_items", "payment_intent.latest_charge"] });
    const lines = s.line_items;
    const pi = s.payment_intent;
    const charge = pi && typeof pi !== "string" && pi.latest_charge;
    if (!s.livemode || s.id !== session || s.status !== "complete" || s.payment_status !== "paid"
        || s.mode !== "payment" || s.currency !== "usd" || s.amount_total !== 2900
        || !lines || lines.has_more || lines.data.length !== 1 || lines.data[0].quantity !== 1
        || lines.data[0].price?.id !== "price_1Un0ro85dWAjSsrAxC37WeS1"
        || !charge || typeof charge === "string" || charge.refunded || charge.disputed || !charge.paid) return reply(403);
    return reply(200);
  } catch (error) {
    return reply((error as {code?:string})?.code === "resource_missing" ? 403 : 503);
  }
}
