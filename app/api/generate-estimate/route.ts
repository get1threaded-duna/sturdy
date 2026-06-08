import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';

export async function POST(req: NextRequest) {
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  try {
    const { transcript, textNotes } = await req.json();

    const jobDescription = [
      transcript && `Voice: ${transcript}`,
      textNotes && `Notes: ${textNotes}`,
    ].filter(Boolean).join('\n');

    if (!jobDescription.trim()) {
      return NextResponse.json({ error: 'Add a voice note or text description first' }, { status: 400 });
    }

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-5',
      max_tokens: 1000,
      messages: [{
        role: 'user',
        content: `You are a professional contractor estimator. Generate a realistic estimate.\n\nJob:\n${jobDescription}\n\nJSON only. Schema: {"project_summary":"one sentence","line_items":[{"category":"materials","description":"label","quantity":1,"unit":"ea","unit_cost":0.00}],"notes":"caveats"}\n\nRules: 5-10 items, realistic US pricing, raw JSON only.`,
      }],
    });

    const raw = response.content
      .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
      .map((b) => b.text).join('');

    const estimate = JSON.parse(raw.replace(/```json|```/g, '').trim());
    return NextResponse.json({ estimate });
  } catch (err) {
    console.error('Generate estimate error:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}