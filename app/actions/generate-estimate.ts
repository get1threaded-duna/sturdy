'use server';

import Anthropic from '@anthropic-ai/sdk';

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

export type LineItem = {
  category: 'materials' | 'labor';
  description: string;
  quantity: number;
  unit: string;
  unit_cost: number;
};

export type EstimateResult = {
  project_summary: string;
  line_items: LineItem[];
  notes: string;
};

export async function generateEstimate(
  photos: string[],
  transcript: string,
  textNotes: string
): Promise<{ estimate?: EstimateResult; error?: string }> {
  const jobDescription = [
    transcript && `Voice: ${transcript}`,
    textNotes && `Notes: ${textNotes}`,
  ]
    .filter(Boolean)
    .join('\n');

  if (!jobDescription && photos.length === 0) {
    return { error: 'No job information provided' };
  }

  const content: Anthropic.Messages.MessageParam['content'] = [];

  for (const photo of photos.slice(0, 4)) {
    const base64Data = photo.split(',')[1];
    const mediaType = photo.startsWith('data:image/png')
      ? 'image/png'
      : ('image/jpeg' as const);
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: mediaType, data: base64Data },
    });
  }

  content.push({
    type: 'text',
    text: `Job info:\n${jobDescription || 'See photos above'}

Generate a contractor estimate as JSON only. No preamble. No markdown. Schema:
{"project_summary":"one sentence","line_items":[{"category":"materials","description":"short label","quantity":1,"unit":"sqft","unit_cost":0.00}],"notes":"optional caveats"}

Rules:
- 5-10 line items max
- Descriptions under 8 words
- Realistic US contractor pricing
- Output raw JSON only — no backticks, no explanation`,
  });

  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-5',
      max_tokens: 1000,
      messages: [{ role: 'user', content }],
    });

    const raw = response.content
      .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');

    const clean = raw.replace(/```json|```/g, '').trim();
    const estimate = JSON.parse(clean) as EstimateResult;

    return { estimate };
  } catch (err) {
    console.error('Claude error:', err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { error: `Estimate generation failed: ${message}` };
  }
}
