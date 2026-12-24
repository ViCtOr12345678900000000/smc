export const SMC_THEMES = [
  {id:'aurora',name:'Aurora'}, {id:'ivory',name:'Obsidian Gold'}, {id:'arctic',name:'Arctic'}, {id:'sage',name:'Midnight Emerald'}, {id:'rose',name:'Rose Quartz'}, {id:'classic-white',name:'Classic Light'}, {id:'classic-black',name:'Classic Dark'}, {id:'midnight',name:'Midnight Blue'}, {id:'amethyst',name:'Amethyst'}, {id:'ocean',name:'Abyss Ocean'}, {id:'copper',name:'Copper Luxe'}, {id:'graphite',name:'Graphite Steel'}, {id:'sunset',name:'Desert Sunset'}, {id:'cyber',name:'Cyber Mint'}
, {id:'sakura',name:'Sakura Blossom'},{id:'meadow',name:'Meadow Green'},{id:'sandstone',name:'Sandstone'},{id:'ice-lilac',name:'Ice Lilac'},{id:'nordic-slate',name:'Nordic Slate'},{id:'plum-night',name:'Plum Night'},{id:'forest-ember',name:'Forest Ember'}
];
const dayKey = () => { const d=new Date(); return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`; };
const randomIndex = () => { try { const a=new Uint32Array(1); crypto.getRandomValues(a); return a[0]%SMC_THEMES.length; } catch { return Math.floor(Math.random()*SMC_THEMES.length); } };
export function applyTheme(){
  try {
    const today=dayKey(); let savedDay=localStorage.getItem('smc-theme-day'); let theme=localStorage.getItem('smc-v7-theme');
    const userChose=localStorage.getItem('smc-theme-user')==='1' && SMC_THEMES.some(t=>t.id===theme);
    if(!userChose && (savedDay!==today || !SMC_THEMES.some(t=>t.id===theme))){ theme=SMC_THEMES[randomIndex()].id; localStorage.setItem('smc-v7-theme',theme);localStorage.setItem('smc-theme-day',today); }
    const mode=localStorage.getItem('smc-theme-mode')||'system';
    const gradient=localStorage.getItem('smc-gradient-preset')||String(randomIndex()+1);
    localStorage.setItem('smc-gradient-preset',gradient);
    const root=document.documentElement; root.dataset.smcTheme=theme;root.dataset.smcMode=mode;root.dataset.smcGradient=gradient;
    const sync=()=>root.classList.toggle('smc-dark',mode==='dark'||(mode==='system'&&matchMedia('(prefers-color-scheme: dark)').matches));
    sync(); syncTone(); if(mode==='system'){const mq=matchMedia('(prefers-color-scheme: dark)');mq.addEventListener?.('change',sync);}
  } catch {}
}
export function syncTone(){
  try{
    const root=document.documentElement;
    let h=getComputedStyle(root).getPropertyValue('--smc-surface').trim().replace('#','');
    if(h.length===3) h=h.split('').map(c=>c+c).join('');
    if(!/^[0-9a-f]{6}$/i.test(h)){ root.dataset.smcTone='light'; return; }
    const [r,g,b]=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255);
    const lum=0.2126*r+0.7152*g+0.0722*b;
    root.dataset.smcTone = lum<0.45 ? 'dark' : 'light';
  }catch{}
}
