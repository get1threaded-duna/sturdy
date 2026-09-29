import { NextResponse } from 'next/server';
import { getCurrentBuilder } from '@/lib/subscription';
import { setBookTaskActive, updateBookTask, type TaskInput } from '@/lib/pricing/book-admin';

// Edit one price-book task, or retire it.
//
// PATCH edits. DELETE retires — it does NOT delete: an estimate drafted last
// month cites this task, and the invoice raised from it is a document a
// customer holds. "Where did $175 come from" must stay answerable.

export async function PATCH(request: Request, context: RouteContext<'/api/price-book/[id]'>) {
  const builder = await getCurrentBuilder();
  if (!builder) return NextResponse.json({ error: 'Sign in to edit your prices.' }, { status: 401 });

  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as TaskInput & { setActive?: unknown };

  // A bare {setActive} toggles without revalidating the whole task, so retiring
  // an entry that predates current validation cannot be blocked by it.
  if (typeof body.setActive === 'boolean' && body.name === undefined) {
    const toggled = await setBookTaskActive(id, body.setActive);
    if (!toggled.ok) return NextResponse.json({ error: toggled.error }, { status: toggled.status });
    return NextResponse.json({ ok: true, id: toggled.id });
  }

  const result = await updateBookTask(id, body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, id: result.id });
}
