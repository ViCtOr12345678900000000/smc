export default function QualityScore({ q }) {
  if (!q) return null;
  const items = [['Location quality', q.location], ['Rejection', q.rejection], ['Displacement', q.displacement], ['Liquidity confirmation', q.liquidity], ['Lower-TF control', q.ltf], ['Higher-TF alignment', q.htf], ['Room to target', q.room], ['SR Confluence', q.sr]];
  const total = q.total ?? items.reduce((a, [, v]) => a + (v || 0), 0);
  const label = total >= 15 ? 'High-quality setup' : total >= 13 ? 'Valid setup' : total >= 11 ? 'Developing' : total >= 7 ? 'Not ready' : 'Avoid';
  const isGood = total >= 13;
  return (
    <div className="card p-5">
      <div className="flex items-end justify-between">
        <div><p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">Setup Quality Score</p><p className="text-[11px] text-zinc-500 mt-1">Rule-based score, not a probability of winning.</p></div>
        <div className="text-right"><span className="text-[32px] font-bold leading-none tracking-tight">{total}</span><span className="text-zinc-400"> / 16</span><p className={`text-[12px] font-semibold ${isGood?'text-zinc-900':'text-zinc-500'}`}>{label}</p></div>
      </div>
      <div className="mt-5 space-y-3">{items.map(([l, v]) => (
        <div key={l} className="flex items-center gap-3"><span className="w-[160px] text-[12px] text-zinc-500">{l}</span><div className="flex-1 h-1.5 bg-zinc-100 rounded-full overflow-hidden"><div className="h-full bg-black" style={{ width: `${(v || 0) / 2 * 100}%` }} /></div><span className="text-[12px] text-zinc-900 font-medium w-6 text-right tabular">{v || 0}/2</span></div>
      ))}</div>
    </div>
  );
}