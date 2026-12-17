import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!url || !key) console.log('⚠️ SUPABASE_URL / KEY missing — Supabase-backed operations will report unavailable.');

export const supabase = (url && key) ? createClient(url, key, { auth: { persistSession: false } }) : null;