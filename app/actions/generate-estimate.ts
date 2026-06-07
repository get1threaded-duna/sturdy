'use server';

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
  transcript: string,
  textNotes: string
): Promise<{ estimate?: EstimateResult; error?: string }> {
  // DIAGNOSTIC: hardcoded response, no API call
  // If this works, the server action runs fine and the issue is with Anthropic
  console.log('generateEstimate called', { transcript: transcript?.slice(0, 50), textNotes });

  return {
    estimate: {
      project_summary: 'DIAGNOSTIC — server action is working',
      line_items: [
        { category: 'materials', description: 'AC blower motor replacement', quantity: 1, unit: 'ea', unit_cost: 185.00 },
        { category: 'materials', description: 'Capacitor (run/start)', quantity: 1, unit: 'ea', unit_cost: 45.00 },
        { category: 'labor', description: 'Diagnosis and motor swap', quantity: 2, unit: 'hr', unit_cost: 95.00 },
        { category: 'labor', description: 'System test and cleanup', quantity: 0.5, unit: 'hr', unit_cost: 95.00 },
      ],
      notes: 'Pricing assumes standard residential AC unit. Parts may vary by brand.',
    },
  };
}