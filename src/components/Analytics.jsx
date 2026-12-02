import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { EQUITY } from '../data/mock';

export default function Analytics(){
  return (
    <div className="card p-5">
      <h3 className="font-serif font-semibold tracking-tight text-[16px]">Equity Curve — Mock Backtest</h3>
      <p className="text-[11px] text-[#6B655A] mt-1">Use Backtest page for real engine results.</p>
      <div className="h-[280px] mt-4">
        <ResponsiveContainer>
          <AreaChart data={EQUITY}>
            <CartesianGrid stroke="#E8E0D3" vertical={false} />
            <XAxis dataKey="day" tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} />
            <YAxis tick={{fill:'#6B655A',fontSize:11}} axisLine={false} tickLine={false} width={60} />
            <Tooltip contentStyle={{background:'#fff',border:'1px solid #E8E0D3',borderRadius:12,boxShadow:'0 8px 24px rgba(26,24,21,0.08)'}} />
            <Area type="monotone" dataKey="equity" stroke="#1A1815" fill="#C6A664" fillOpacity={0.15} strokeWidth={2} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}