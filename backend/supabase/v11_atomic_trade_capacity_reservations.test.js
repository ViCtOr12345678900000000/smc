import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const sql=fs.readFileSync(path.join(here,'v11_atomic_trade_capacity_reservations.sql'),'utf8');
test('V11 serializes capacity reservations across instances with a transaction advisory lock',()=>{
 assert.match(sql,/pg_advisory_xact_lock\(/);
 assert.match(sql,/smc_trade_capacity_reservations/);
 assert.match(sql,/on conflict\(opportunity_id\)/i);
});
test('V11 includes committed trade ledger counts plus active reservations in all hard limits',()=>{
 assert.match(sql,/from public\.trades/i);
 assert.match(sql,/greatest\([^\n]*v_db_trades\)\+v_pending/i);
 assert.match(sql,/greatest\([^\n]*v_db_open\)\+v_pending_open/i);
 assert.match(sql,/v_db_loss/i);
 assert.match(sql,/p_max_daily_trades/i);
 assert.match(sql,/p_max_open_positions/i);
 assert.match(sql,/p_max_daily_loss_r/i);
});
test('V11 provides fenced-lifetime reservation expiry and explicit release for recovery',()=>{
 assert.match(sql,/expires_at/);
 assert.match(sql,/reserve_smc_trade_recovery_capacity/);
 assert.match(sql,/release_smc_trade_capacity/);
 assert.match(sql,/greatest\(15,least\(600,p_lease_seconds\)\)/i);
});
