/**
 * The smallest Airtable client that does what Sturdy needs.
 *
 * No SDK. Two verbs against one base, and a dependency that ships a whole
 * query builder to create a row is not worth the install.
 *
 * SYNC IS OPTIONAL AND SILENT WHEN OFF. `AIRTABLE_API_KEY` unset means the
 * Builder has not connected a base, which is the normal state for every
 * Builder except this one. `isAirtableConfigured()` is how every caller checks;
 * nothing throws, and intake keeps working exactly as it did.
 */

const API = 'https://api.airtable.com/v0';

export function isAirtableConfigured(): boolean {
  return Boolean(process.env.AIRTABLE_API_KEY && process.env.AIRTABLE_BASE_ID);
}

/** Airtable table ids, not names — a renamed table must not break the sync. */
export const AIRTABLE_TABLES = {
  leadIntake: 'tblsb67lmpmK0e47B',
  invoices: 'tbl33YmBWeSht1Q1U',
} as const;

type Fields = Record<string, unknown>;

async function request(path: string, init: RequestInit): Promise<Record<string, unknown> | null> {
  const key = process.env.AIRTABLE_API_KEY;
  const base = process.env.AIRTABLE_BASE_ID;
  if (!key || !base) return null;

  const response = await fetch(`${API}/${base}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
    // The Builder is waiting on a page, not on Airtable. A base that is slow or
    // down must not hold a lead open.
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    // Body, not just status: Airtable's 422 names the offending field, and
    // without it "422" is an afternoon of guessing which one.
    const detail = await response.text().catch(() => '');
    throw new Error(`Airtable ${response.status}: ${detail.slice(0, 300)}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

/** Create a row. Returns its record id, which the caller stores. */
export async function createRecord(tableId: string, fields: Fields): Promise<string | null> {
  // typecast lets Airtable coerce a string into a singleSelect option rather
  // than rejecting the whole write. A status value the base has not seen is
  // added as an option instead of failing the sync.
  const data = await request(tableId, {
    method: 'POST',
    body: JSON.stringify({ fields, typecast: true }),
  });
  return (data?.id as string | undefined) ?? null;
}

/** Update a row in place. */
export async function updateRecord(
  tableId: string,
  recordId: string,
  fields: Fields
): Promise<void> {
  await request(`${tableId}/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields, typecast: true }),
  });
}

/**
 * Drop keys with nothing in them.
 *
 * Airtable treats an explicit null as "clear this cell". A lead with no phone
 * number must not wipe a phone number the Builder typed in by hand — Sturdy
 * only knows what the homeowner submitted, and Airtable is where he adds what
 * he learns on the call.
 */
export function definedFields(fields: Fields): Fields {
  const out: Fields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined || value === '') continue;
    out[key] = value;
  }
  return out;
}
