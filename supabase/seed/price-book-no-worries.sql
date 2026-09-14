-- Price book seed — No Worries Home Improvements.
--
-- TENANT DATA, NOT SCHEMA. This is deliberately not a migration: it belongs to
-- one builder, and `supabase db reset` should not invent another business's
-- prices. Run it by hand, once, against the project that has that builder.
--
-- Every number below is transcribed from an invoice that a customer paid.
-- Nothing here is estimated, inferred, or rounded by anyone but the Builder.
--
-- Sources: invoices #747, #750, #751, #753, #755 (2025) and #787, #788, #789,
-- #790, #793, #794, #795, #796, #797, #798 (2025–2026).
--
-- Idempotent: re-running updates prices in place rather than stacking rows.

insert into public.builder_tasks
  (builder_id, name, description, kind, price_cents, unit, category, scope_note, source, source_ref, confidence)
select b.id, v.name, v.description, v.kind, v.price_cents, v.unit, v.category, v.scope_note, 'invoice_import', v.source_ref, v.confidence
from public.builders b
cross join (values
  -- ── FIXED: discrete tasks whose price travels between customers ────────────
  -- 2026 rates.
  ('Hung Pictures',                  'Mount wall decor or pictures',                                          'fixed',  4000, 'job', 'mounting',   null, '794', 'confirmed'),
  ('Floating Shelf Installation',    'Install floating shelves with wall anchors',                            'fixed',  7500, 'job', 'mounting',   null, '794', 'confirmed'),
  ('Light Fixture Installation',     'Install and test a light fixture',                                      'fixed',  7500, 'job', 'electrical', null, '797', 'confirmed'),
  ('Mirror Installation',            'Hang up to two wall mirrors',                                           'fixed',  8000, 'job', 'mounting',   null, '794', 'confirmed'),
  ('Furniture Assembly',             'Assemble a flat-pack cabinet or unit',                                  'fixed', 10000, 'job', 'assembly',   null, '794', 'confirmed'),
  ('Wall Cabinet Installation',      'Mount a wall cabinet securely',                                         'fixed', 10000, 'job', 'mounting',   null, '794', 'confirmed'),
  ('TV Mount',                       'Mount a TV to an existing or new wall bracket',                         'fixed', 12500, 'each','mounting',   null, 'builder-stated 2026', 'confirmed'),
  ('Front Gutter Repair',            'Re-secure downspout, secure straps and screws, inspect connection',     'fixed', 12500, 'job', 'exterior',   null, '798', 'confirmed'),
  ('Prep & Paint – Front Posts',     'Surface prep and exterior paint application to front posts',            'fixed', 15000, 'job', 'painting',   null, '795', 'confirmed'),
  -- $175, not $150. Seeded wrong the first time; #798 bills this at $175 and
  -- the customer paid it. Nothing else on that invoice was mis-transcribed.
  ('Exterior Storage Door Repair',   'Rehang door, adjust alignment, reinforce attachment points, replace hardware as needed', 'fixed', 17500, 'job', 'doors', null, '798', 'confirmed'),
  ('Exterior Door Prep & Paint',     'Clean, sand, prime exposed wood, two finish coats',                     'fixed', 17500, 'job', 'painting',   null, '798', 'confirmed'),
  ('Door Frame / Jamb Repair',       'Repair damaged lower door frame or jamb, reinforced PVC trim replacement, secure mounting area, patch/caulk/touch-up. Labour and materials included.', 'fixed', 32500, 'job', 'doors', null, '796', 'confirmed'),

  -- Older rates, still the best evidence available. Flagged so the Builder
  -- confirms rather than quietly quoting a price from before the 2026 rise.
  ('Smoke Detector Install',         'Change or replace a smoke detector',                                    'fixed',  5000, 'each','electrical', null, '751 (2025)', 'needs_review'),
  ('Bathroom Exhaust Fan',           'Check operation of existing fan, replace and install',                  'fixed',  8500, 'job', 'electrical', null, '751 (2025)', 'needs_review'),
  ('Door Handle Installation',       'Install and test knob or handle hardware',                              'fixed',  8500, 'job', 'doors',      null, '787 (2025)', 'needs_review'),
  ('Smart Lock Installation',        'Align, mount, secure client-supplied smart lock, test operation. Labour only.', 'fixed', 10000, 'job', 'doors', null, '787 (2025)', 'needs_review'),
  ('Winterization',                  'Winterize outdoor water lines, front and rear hose bibbs',              'fixed', 13500, 'job', 'plumbing',   null, '790 (2025)', 'needs_review'),
  ('Screen / Storm Door Installation','Unbox, mount, align, install closer and adjust',                       'fixed', 30000, 'job', 'doors',      null, '787 (2025)', 'needs_review'),

  -- ── COMPARABLE: real jobs, priced for that job. Anchors, never lookups. ────
  ('Interior drywall punchlist (whole house)', null, 'comparable', 57500, 'job', 'drywall',
   'Seven small repairs across several rooms — nail and anchor holes, torn drywall paper, stair rail bracket damage, damage above a doorway — then sand, prime and paint. Mostly minor damage, priced GENEROUSLY because it was a punchlist: many small items in one visit means repeated setup and drying time. Do not decompose this into per-hole pricing; that undercounts the day.',
   '798', 'confirmed'),
  ('Indoor painting — walk-in closet + ceiling', null, 'comparable', 30000, 'job', 'painting',
   'Sized to that closet. Painting scales with AREA — never reuse this as a flat price for a room.',
   '797', 'confirmed'),
  ('Exterior prep & paint — backstairs', null, 'comparable', 37500, 'job', 'painting',
   'Scraping, sanding, surface prep, spot priming, and porch/floor paint on a back staircase. Scales with area and how much prep the surface needs.',
   '795', 'confirmed'),
  ('Exterior pre-hung door replacement', null, 'comparable', 40000, 'job', 'doors',
   'Remove old door, set and level a new pre-hung unit, anchor and seal. Two workers, three hours. THE CEILING for door work — a door job priced above this needs a specific reason.',
   '787 (2025)', 'confirmed'),
  ('Garage door torsion spring replacement', null, 'comparable', 23500, 'job', 'doors',
   'One side replaced, spring supplied. A second side would be additional.',
   '750 (2025)', 'confirmed'),
  ('Multi-task punchlist across two visits', null, 'comparable', 35000, 'job', 'general',
   'Cabinet assembly and wall installation, mirror and shelves, weed treatment, plus a return visit. Homeowner supplied materials. Shows how a multi-visit punchlist is bundled rather than summed.',
   '793', 'confirmed')
) as v(name, description, kind, price_cents, unit, category, scope_note, source_ref, confidence)
where b.business_name = 'No Worries Home Improvements'
on conflict (builder_id, lower(name)) do update
set description = excluded.description,
    kind        = excluded.kind,
    price_cents = excluded.price_cents,
    unit        = excluded.unit,
    category    = excluded.category,
    scope_note  = excluded.scope_note,
    source_ref  = excluded.source_ref,
    confidence  = excluded.confidence,
    active      = true;
