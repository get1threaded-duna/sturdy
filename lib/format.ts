// US numbers print as (571) 354-0654; anything else passes through as typed
export const formatPhone = (p: string) => {
  const d = (p || '').replace(/\D/g, '');
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  if (d.length === 11 && d[0] === '1') return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
  return (p || '').trim();
};
