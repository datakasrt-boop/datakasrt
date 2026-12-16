// Supabase bootstrap for Vite.
// Vite reads .env.local from the SAME directory as package.json.
// Restart the Vite dev server after changing .env.local.
import { createClient } from '@supabase/supabase-js';

const env = import.meta.env || {};
const url = String(env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const anonKey = String(env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();

window.supabase = { createClient };
window.__KASRT_SUPABASE_CREDS = { url, anonKey };

const missing = [];
if (!url) missing.push('VITE_SUPABASE_URL');
if (!anonKey) missing.push('VITE_SUPABASE_PUBLISHABLE_KEY');

if (missing.length) {
  window.__KASRT_SUPABASE_CONFIG_ERROR =
    'Konfigurasi Supabase belum terbaca oleh Vite: ' + missing.join(' dan ') +
    '. Pastikan .env.local berada sejajar dengan package.json, nama variabel tepat, lalu restart server.';
  console.error('[KasRT]', window.__KASRT_SUPABASE_CONFIG_ERROR);
} else {
  delete window.__KASRT_SUPABASE_CONFIG_ERROR;
  console.info('[KasRT] Supabase environment terdeteksi:', {
    urlDetected: true,
    publishableKeyDetected: true
  });
}

// Load classic-script app only after the environment is read.
const script = document.createElement('script');
script.src = '/src/js/app.js';
script.defer = true;
script.onerror = () => console.error('[KasRT] Gagal memuat /src/js/app.js');
document.body.appendChild(script);
