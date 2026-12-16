/** Three-way matching for pseudonymous lines. Money is cents, quantities are eaches. */
export interface AuditRow {
  key: string;
  ordered: number | null;
  received: number | null;
  billed: number;
  net: number;
  expected: number | null;
  flag: number;
  issues: string[];
}

export interface AuditResult {
  total: number;
  rows: AuditRow[];
}

const maxLines = 2_000;
const maxUnits = 1_000_000;
const maxCents = 1_000_000_000;

function record(value: unknown, fields: string[], where: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length ||
      !fields.every(field => Object.prototype.hasOwnProperty.call(value, field))) {
    throw new Error(`${where} must contain exactly ${fields.join(', ')}.`);
  }
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function cents(value: number): number {
  if (!Number.isSafeInteger(value)) throw new Error('Amount too large for exact cent arithmetic.');
  return value;
}

interface Group {
  key: string;
  ordered: number | null;
  unit: number | null;
  received: number | null;
  billed: number;
  net: number;
  signatures: Set<string>;
  duplicate: boolean;
}

function summarize(group: Group): AuditRow {
  const { key, ordered, unit, received, billed, net } = group;
  const issues: string[] = [];
  if (ordered === null) issues.push('Missing PO');
  if (received === null) issues.push('Missing receipt');
  if (!billed) issues.push('Missing invoice');
  if (group.duplicate) issues.push('Possible duplicate invoice or credit line');

  if (ordered !== null && received !== null && received !== ordered) {
    issues.push(received < ordered ? 'Short receipt' : 'Received above PO quantity');
  }
  if (ordered !== null && billed > ordered) issues.push('Billed above PO quantity');
  if (received !== null && billed > received) issues.push('Billed above received quantity');
  if (received !== null && billed > 0 && billed < received) issues.push('Partially billed');
  if (net < 0) issues.push('Credits exceed charges');

  // A missing receipt is unknown, while a recorded zero is evidence of zero units.
  const expected = ordered === null || received === null || unit === null
    ? null
    : cents(Math.min(ordered, received, billed) * unit);
  if (unit !== null && billed > 0) {
    const contracted = cents(billed * unit);
    if (net > contracted) issues.push('Net price above PO');
    if (net >= 0 && net < contracted) issues.push('Net price below PO');
  }
  // One net variance per key. Duplicate notices never add a second dollar amount.
  const flag = expected !== null && net > expected ? net - expected : 0;
  return { key, ordered, received, billed, net, expected, flag, issues };
}

export function audit(input: unknown): AuditResult {
  const { orders, bills, receipts } = record(input, ['orders', 'bills', 'receipts'], 'Input');
  if (!Array.isArray(orders) || !Array.isArray(bills) || !Array.isArray(receipts)) {
    throw new Error('Orders, bills and receipts must all be arrays.');
  }
  const count = orders.length + bills.length + receipts.length;
  if (count < 1 || count > maxLines) throw new Error(`Submit 1 to ${maxLines} rows in total.`);
  const groups = new Map<string, Group>();
  function getGroup(key: unknown, where: string): Group {
    if (typeof key !== 'string' || !/^K(0|[1-9][0-9]{0,5})$/.test(key)) {
      throw new Error(`${where} requires a valid anonymous key.`);
    }
    const existing = groups.get(key);
    if (existing) return existing;
    const group: Group = {
      key, ordered: null, unit: null, received: null, billed: 0, net: 0,
      signatures: new Set(), duplicate: false,
    };
    groups.set(key, group);
    return group;
  }

  for (const [i, item] of orders.entries()) {
    const where = `Order ${i + 1}`;
    const row = record(item, ['key', 'qty', 'unit'], where);
    const group = getGroup(row.key, where);
    const price = integer(row.unit, 0, maxCents, `${where} unit price (cents)`);
    if (group.unit !== null && price !== group.unit) {
      throw new Error(`${where} has conflicting PO prices for ${group.key}. Split by PO line before matching.`);
    }
    group.unit = price;
    group.ordered = (group.ordered ?? 0) + integer(row.qty, 1, maxUnits, `${where} quantity`);
    cents(group.ordered * price);
  }
  for (const [i, item] of receipts.entries()) {
    const where = `Receipt ${i + 1}`;
    const row = record(item, ['key', 'qty'], where);
    const group = getGroup(row.key, where);
    group.received = (group.received ?? 0) + integer(row.qty, 0, maxUnits, `${where} quantity`);
  }
  for (const [i, item] of bills.entries()) {
    const where = `Bill ${i + 1}`;
    const row = record(item, ['key', 'doc', 'qty', 'amount'], where);
    const group = getGroup(row.key, where);
    if (typeof row.doc !== 'string' || !/^D(0|[1-9][0-9]{0,5})$/.test(row.doc)) {
      throw new Error(`${where} requires a valid anonymous document ID.`);
    }
    const amount = integer(row.amount, -maxCents, maxCents, `${where} amount (cents)`);
    const qty = integer(row.qty, 0, maxUnits, `${where} quantity`);
    if ((amount < 0) !== (qty === 0)) {
      throw new Error(`${where} requires zero units for a negative credit and positive units otherwise.`);
    }
    const line = `${row.doc}:${qty}:${amount}`;
    if (group.signatures.has(line)) group.duplicate = true;
    group.signatures.add(line);
    group.billed += qty;
    group.net += amount;
  }

  // At most 2,000 amounts of 10^9 cents, so net and total stay within 2^53.
  const rows = Array.from(groups.values(), summarize);
  return { total: rows.reduce((sum, row) => sum + row.flag, 0), rows };
}
