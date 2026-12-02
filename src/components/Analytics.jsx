import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { EQUITY } from '../data/mock';

export default function Analytics(){
  return (
    <div className="card p-5">
      <h3 className="font-bold tracking-tight">Equity Curve — Mock Backtest</h3>
      <p className="text-[11px] text-zinc-500 mt-1">Use Backtest page for real engine results.</p>
      <div className="h-[280px] mt-4">
        <ResponsiveContainer>
          <AreaChart data={EQUITY}>
            <CartesianGrid stroke="#E4E4E7" vertical={false} />
            <XAxis dataKey="day" tick={{fill:'#71717A',fontSize:11}} axisLine={false} tickLine={false} />
            <YAxis tick={{fill:'#71717A',fontSize:11}} axisLine={false} tickLine={false} width={60} />
            <Tooltip contentStyle={{background:'#fff',border:'1px solid #E4E4E7',borderRadius:12,boxShadow:'0 8px 24px rgba(0,0,0,0.08)'}} />
            <Area type="monotone" dataKey="equity" stroke="#09090B" fill="#09090B" fillOpacity={0.08} strokeWidth={2} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}