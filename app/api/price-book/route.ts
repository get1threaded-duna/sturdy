import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { createBookTask, type TaskInput } from '@/lib/pricing/book-admin';

// Add a task to the Builder's price book.
//
// Builder-authenticated. Ownership comes from the session, never the body: a
// builder_id in a request would let one contractor write prices into another's
// book, which is the most commercially sensitive thing they own.

export async function POST(request: Request) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to edit your prices.' }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as TaskInput;
  const result = await createBookTask(body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  return NextResponse.json({ ok: true, id: result.id });
}
