import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

export async function POST(req: NextRequest) {
  try {
    const { transcript, textNotes } = await req.json();

    const jobDescription = [
      transcript && `Voice: ${transcript}`,
      textNotes && `Notes: ${textNotes}`,
    ]
      .filter(Boolean)
      .join('\n');

    if (!jobDescription.trim()) {
      return NextResponse.json({ error: 'No job information provided' }, { status: 400 });
    }

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-5',
      max_tokens: 1000,
      messages: [
        {
          role: 'user',
          content: `You are a professional contractor estimator. Generate a realistic estimate for this job.

Job description:
${jobDescription}

Respond with JSON only. No preamble. No markdown. Schema:
{"project_summary":"one sentence","line_items":[{"category":"materials","description":"short label","quantity":1,"unit":"ea","unit_cost":0.00}],"notes":"caveats"}

Rules: 5-10 line items, realistic US pricing, raw JSON only.`,
        },
      ],
    });

    const raw = response.content
      .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');

    const clean = raw.replace(/```json|```/g, '').trim();
    const estimate = JSON.parse(clean);

    return NextResponse.json({ estimate });
  } catch (err) {
    console.error('Generate estimate error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}