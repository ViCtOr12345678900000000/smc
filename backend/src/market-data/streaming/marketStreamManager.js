import { EventEmitter } from 'node:events';
import { CandleBuilder } from './candleBuilder.js';
import { FeedReliabilityMonitor, reconnectDelay } from './reliability.js';

const CRYPTO = /^(BTC|ETH|BNB|SOL|XRP|ADA|DOGE|LTC|LINK|AVAX|DOT|TRX|BCH|TON)(USD|USDT)$/i;
const clean = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const toBinance = s => { const n = clean(s); return n.endsWith('USD') ? `${n.slice(0,-3)}USDT` : n; };

/** Native-WebSocket streaming adapter. No fabricated ticks or quotes; missing WebSocket support is surfaced as unavailable. */
export class MarketStreamManager extends EventEmitter {
  constructor({ instruments = [], timeframes = ['1m','5m','15m'], WebSocketImpl = globalThis.WebSocket, twelveDataApiKey = process.env.TWELVEDATA_API_KEY, oandaProvider = null, reconnectMs = 1000, maxReconnectMs = 60000, heartbeatTimeoutMs = 45000, now = () => Date.now(), random = Math.random } = {}) {
    super(); this.instruments = instruments; this.timeframes = timeframes; this.WebSocketImpl = WebSocketImpl; this.twelveDataApiKey = twelveDataApiKey; this.oandaProvider=oandaProvider; this.reconnectMs = reconnectMs; this.maxReconnectMs = maxReconnectMs; this.now = now; this.random = random; this.reconnectAttempts = new Map(); this.reliability = new FeedReliabilityMonitor({ heartbeatTimeoutMs, now }); this.lastReconnectAt = {}; this.heartbeatTimer = null;
    this.connections = new Map(); this.reconnectTimers = new Map(); this.started = false; this.lastMessageAt = {}; this.errors = [];
    this.candleBuilder = new CandleBuilder({ timeframes, onClosed: (candle, timeframe) => this.emit('candle', { ...candle, timeframe }), onUpdate: (candle,timeframe)=>this.emit('candle',{...candle,timeframe}) });
  }
  start() { if (this.started) return this.status(); this.started = true; this.heartbeatTimer = setInterval(() => this.checkHeartbeats(), Math.max(1000, Math.floor(this.reliability.heartbeatTimeoutMs / 3))); this.heartbeatTimer.unref?.();
    const crypto = this.instruments.filter(s => CRYPTO.test(clean(s)));
    const other = this.instruments.filter(s => !CRYPTO.test(clean(s)));
    if (crypto.length) this.connectBinance(crypto);
    if (other.length && this.oandaProvider?.apiKey && this.oandaProvider?.accountId) this.connectOanda(other);
    else if (other.length && this.twelveDataApiKey) this.connectTwelveData(other);
    else if (other.length) this.recordError('oanda','OANDA_STREAM_CREDENTIALS_NOT_CONFIGURED');
    return this.status();
  }
  connect(url, key, onMessage, provider) {
    if (!this.WebSocketImpl) { this.recordError(provider, 'NATIVE_WEBSOCKET_UNAVAILABLE'); return; }
    try {
      const ws = new this.WebSocketImpl(url); this.connections.set(key, { ws, provider, connectedAt: null, status: 'CONNECTING' });
      ws.addEventListener?.('open', () => { const c=this.connections.get(key); if(c){c.status='CONNECTED';c.connectedAt=this.now();} this.reconnectAttempts.set(key,0); this.reliability.connected(provider); this.emit('connection', { provider, status:'CONNECTED' }); });
      ws.addEventListener?.('message', e => { this.lastMessageAt[provider]=this.now(); this.reliability.message(provider); try { onMessage(typeof e.data === 'string' ? JSON.parse(e.data) : e.data); } catch(err) { this.recordError(provider, err.message); } });
      ws.addEventListener?.('error', () => this.recordError(provider, 'WEBSOCKET_ERROR'));
      ws.addEventListener?.('close', () => { this.connections.delete(key); this.reliability.disconnected(provider); this.emit('connection', {provider,status:'DISCONNECTED'}); if(this.started) this.scheduleReconnect(key, () => provider==='binance' ? this.connectBinance(this.instruments.filter(s=>CRYPTO.test(clean(s)))) : this.connectTwelveData(this.instruments.filter(s=>!CRYPTO.test(clean(s))))); });
    } catch(e) { this.recordError(provider,e.message); }
  }
  connectBinance(symbols) {
    const streams = symbols.flatMap(s => this.timeframes.map(tf => `${toBinance(s).toLowerCase()}@kline_${tf}`));
    const url = `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
    this.connect(url,'binance', msg => { const k=msg?.data?.k; if(!k) return; const candle={symbol:k.s,timeframe:k.i,time:Number(k.t),open:Number(k.o),high:Number(k.h),low:Number(k.l),close:Number(k.c),volume:Number(k.v),complete:Boolean(k.x),source:'binance_ws'}; this.emit('candle',candle); },'binance');
  }
  connectOanda(symbols) {
    const provider=this.oandaProvider, key='oanda';
    if(this.connections.has(key)) return;
    const controller=new AbortController();
    const connection={provider:key,status:'CONNECTING',connectedAt:null,abortController:controller,ws:{close:()=>controller.abort()}};
    this.connections.set(key,connection);
    const instruments=[...new Set(symbols.map(s=>provider.instrumentFor(s)))];
    const run=async()=>{
      try {
        const url=`${provider.streamUrl}/v3/accounts/${encodeURIComponent(provider.accountId)}/pricing/stream?instruments=${encodeURIComponent(instruments.join(','))}`;
        const response=await provider.fetchImpl(url,{signal:controller.signal,headers:{Authorization:`Bearer ${provider.apiKey}`,Accept:'application/octet-stream'}});
        if(!response.ok) throw new Error(`OANDA_STREAM_HTTP_${response.status}`);
        connection.status='CONNECTED'; connection.connectedAt=this.now(); this.reliability.connected('oanda'); this.emit('connection',{provider:'oanda',status:'CONNECTED'});
        const reader=response.body.getReader(), decoder=new TextDecoder(); let buffer='';
        while(this.started&&!controller.signal.aborted){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const lines=buffer.split('\n');buffer=lines.pop()||'';for(const line of lines){if(!line.trim())continue;let msg;try{msg=JSON.parse(line)}catch{continue}this.lastMessageAt.oanda=this.now();this.reliability.message('oanda');if(msg.type!=='PRICE')continue;for(const price of (msg.prices||[msg])){const bid=Math.max(...(price.bids||[]).map(x=>Number(x.price)).filter(Number.isFinite));const ask=Math.min(...(price.asks||[]).map(x=>Number(x.price)).filter(Number.isFinite));if(!Number.isFinite(bid)||!Number.isFinite(ask)||ask<bid)continue;const instrument=String(price.instrument||msg.instrument||'').replace('_','');const symbol=symbols.find(x=>String(x).toUpperCase().replace(/[^A-Z0-9]/g,'')===instrument)||instrument;const timestamp=Date.parse(price.time||msg.time)||this.now();this.emit('quote',{symbol,bid,ask,mid:(bid+ask)/2,timestamp,source:'oanda_stream'});this.candleBuilder.push({symbol,price:(bid+ask)/2,timestamp,source:'oanda_stream'});}}}
      } catch(error){if(!controller.signal.aborted)this.recordError('oanda',error.message)} finally {this.connections.delete(key);this.reliability.disconnected('oanda');this.emit('connection',{provider:'oanda',status:'DISCONNECTED'});if(this.started&&!controller.signal.aborted)this.scheduleReconnect(key,()=>this.connectOanda(symbols));}
    };
    run();
  }
  connectTwelveData(symbols) {
    if(!this.twelveDataApiKey) { this.recordError('twelvedata','TWELVEDATA_API_KEY_NOT_CONFIGURED'); return; }
    const key='twelvedata'; this.connect(`wss://ws.twelvedata.com/v1/quotes/price?apikey=${encodeURIComponent(this.twelveDataApiKey)}`,key,msg=>{
      if(msg?.event==='subscribe-status') return;
      const symbol=msg?.symbol, price=Number(msg?.price), timestamp=msg?.timestamp ? Number(msg.timestamp)*1000 : this.now();
      if(symbol && Number.isFinite(price)) this.candleBuilder.push({symbol,price,timestamp,source:'twelvedata_ws'});
    },'twelvedata');
    const connection=this.connections.get(key); if(connection) {
      const send=()=>{ if(connection.ws.readyState===1) connection.ws.send(JSON.stringify({action:'subscribe',params:{symbols:symbols.map(s=>this.twelveDataSymbol(s)).join(',')}})); };
      connection.ws.addEventListener?.('open',send);
    }
  }
  twelveDataSymbol(s) { const n=clean(s); if(n==='XAUUSD') return 'XAU/USD'; if(n==='XAGUSD') return 'XAG/USD'; if(n.length===6) return `${n.slice(0,3)}/${n.slice(3)}`; return s; }
  scheduleReconnect(key, fn) { if(this.reconnectTimers.has(key)) return; const attempt=this.reconnectAttempts.get(key)||0; const delay=reconnectDelay(attempt,{baseMs:this.reconnectMs,maxMs:this.maxReconnectMs,random:this.random}); this.reconnectAttempts.set(key,attempt+1); this.lastReconnectAt[key]={attempt:attempt+1,delayMs:delay,scheduledAt:new Date(this.now()).toISOString()}; const timer=setTimeout(()=>{this.reconnectTimers.delete(key); if(this.started) fn();},delay); timer.unref?.(); this.reconnectTimers.set(key,timer); }
  checkHeartbeats() { const states=this.reliability.status(); for (const [provider,state] of Object.entries(states)) if(state.connected && !state.heartbeatHealthy) { this.recordError(provider,'HEARTBEAT_TIMEOUT'); this.reliability.disconnected(provider,'HEARTBEAT_TIMEOUT'); for(const [key,c] of this.connections) if(c.provider===provider) { try { c.ws.close(); } catch {} } } }
  recordError(provider,message) { const item={provider,message,at:new Date(this.now()).toISOString()}; this.errors.push(item); this.errors=this.errors.slice(-30); this.emit('streamError',item); }
  stop() { this.started=false; if(this.heartbeatTimer) clearInterval(this.heartbeatTimer); this.heartbeatTimer=null; for(const timer of this.reconnectTimers.values()) clearTimeout(timer); this.reconnectTimers.clear(); for(const {ws} of this.connections.values()) { try { ws.close(); } catch {} } this.connections.clear(); return this.status(); }
  status() { return {started:this.started,webSocketAvailable:Boolean(this.WebSocketImpl),connections:[...this.connections.values()].map(c=>({provider:c.provider,status:c.status,connectedAt:c.connectedAt})),lastMessageAt:this.lastMessageAt,activeCandles:this.candleBuilder.snapshot().length,recentErrors:this.errors.slice(-10),timeframes:this.timeframes,providerReliability:this.reliability.status(),reconnects:this.lastReconnectAt}; }
}
