// ==========================================
        // 1. STATE & DEFAULT CONFIGURATION
        // ==========================================
        const STORAGE_KEYS = {
            CONFIG: 'kasrt_digital_config_v4',
            TRANSACTIONS: 'kasrt_digital_transactions_v4',
            RESIDENTS: 'kasrt_digital_residents_v4',
            AUTH_SESSION: 'kasrt_digital_auth_session_v4',
            SUPABASE_CREDS: 'kasrt_digital_supabase_creds_v1'
        };

        const DEFAULT_SUPABASE_URL = 'https://hdpxlikpmkjjnyqclycd.supabase.co';

        const SUPABASE_SETUP_SQL = [
            'create table if not exists public.kasrt_state (',
            '  id text primary key,',
            '  payload jsonb not null,',
            '  updated_at timestamptz not null default now()',
            ');',
            'alter table public.kasrt_state enable row level security;',
            '-- No public/anonymous policies are created. Configure Supabase Auth and role-based RLS before enabling sync.'
        ].join('\n');

        const DEFAULT_CONFIG = {
            feeItems: [
                { id: 'kas_rt', name: 'Kas RT & Listrik Pos', amount: 15000, active: true, color: 'emerald' },
                { id: 'konsumsi', name: 'Konsumsi Pertemuan', amount: 10000, active: true, color: 'amber' },
                { id: 'sosial', name: 'Dana Sosial & Kematian', amount: 10000, active: true, color: 'sky' },
                { id: 'jimpitan', name: 'Pos Jimpitan', amount: 0, active: true, color: 'violet' },
                { id: 'sampah', name: 'Iuran Sampah', amount: 10000, active: true, color: 'rose' }
            ],
            customFields: [
                { id: 'cf_catatan', label: 'Catatan Tambahan', type: 'text', placeholder: 'Opsional (misal: Titip tetangga)', required: false }
            ]
        };

        const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        const FULL_MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

        let appConfig = null;
        let transactions = [];
        let residents = [];
        let currentUser = null;
        let selectedMonths = [];
        let selectedWargaIds = new Set();
        let selectedExpensePos = 'kas_rt';
        let currentReceiptBase64 = '';
        let supabaseClient = null;
        let supabaseChannel = null;
        let isSyncingRemote = false;

        // ==========================================
        // 2. AUTHENTICATION (ADMIN & WARGA)
        // ==========================================
        function getSavedSession() {
            try {
                const raw = localStorage.getItem(STORAGE_KEYS.AUTH_SESSION);
                return raw ? JSON.parse(raw) : null;
            } catch (e) {
                return null;
            }
        }

        function quickFillLogin(email) {
            // Quick access fills the registered email only; never autofills a password.
            document.getElementById('login-username').value = email;
            document.getElementById('login-password').value = '';
            document.getElementById('login-error-box').classList.add('hidden');
            document.getElementById('login-password').focus();
        }

        function togglePasswordVisibility() {
            const pwdInput = document.getElementById('login-password');
            const eyeIcon = document.getElementById('login-eye-icon');
            if (pwdInput.type === 'password') {
                pwdInput.type = 'text';
                eyeIcon.setAttribute('data-lucide', 'eye-off');
            } else {
                pwdInput.type = 'password';
                eyeIcon.setAttribute('data-lucide', 'eye');
            }
            lucide.createIcons();
        }

        async function handleLoginSubmit(e) {
    e.preventDefault();

    const email = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    const errorBox = document.getElementById('login-error-box');
    const errorText = document.getElementById('login-error-text');

    try {
        const creds = getSupabaseCreds();

        if (!creds?.url || !creds?.anonKey) {
            throw new Error(window.__KASRT_SUPABASE_CONFIG_ERROR || 'Supabase belum dikonfigurasi. Periksa .env.local di folder yang sama dengan package.json.');
        }

        if (typeof window.supabase === 'undefined') {
            throw new Error('Supabase SDK belum dimuat.');
        }

        const client = window.supabase.createClient(
            creds.url,
            creds.anonKey
        );

        const { data: authData, error: authError } =
            await client.auth.signInWithPassword({ email, password });

        if (authError) throw authError;

        const { data: profile, error: profileError } = await client
            .from('profiles')
            .select('role')
            .eq('id', authData.user.id)
            .single();

        if (profileError) throw profileError;

        if (!profile || !['admin', 'warga'].includes(profile.role)) {
            throw new Error('Peran akun tidak ditemukan.');
        }

        supabaseClient = client;

        currentUser = {
            id: authData.user.id,
            email: authData.user.email,
            role: profile.role,
            label: profile.role === 'admin'
                ? 'Admin / Bendahara'
                : 'Warga RT.04'
        };

        errorBox.classList.add('hidden');
        applyRolePermissions();

        await syncPullFromSupabase(true);

        showToast('Login berhasil!', 'success');

    } catch (error) {
        console.error('Login error:', error);
        errorText.textContent = error.message || 'Login gagal.';
        errorBox.classList.remove('hidden');
    }
}

        async function handleLogout() {
            try {
                if (supabaseClient?.auth) {
                    await supabaseClient.auth.signOut();
                }
            } catch (error) {
                console.error('Logout Supabase:', error);
            }
            if (supabaseChannel && supabaseClient) {
                await supabaseClient.removeChannel(supabaseChannel);
                supabaseChannel = null;
            }
            currentUser = null;
            supabaseClient = null;
            localStorage.removeItem(STORAGE_KEYS.AUTH_SESSION);
            document.getElementById('main-app-shell').classList.add('hidden');
            document.getElementById('login-screen').classList.remove('hidden');
            document.getElementById('login-password').value = '';
            lucide.createIcons();
        }

        function applyRolePermissions() {
            if (!currentUser) return;
            document.getElementById('login-screen').classList.add('hidden');
            document.getElementById('main-app-shell').classList.remove('hidden');

            const isAdmin = currentUser.role === 'admin';
            const roleBadge = document.getElementById('role-badge-pill');
            roleBadge.textContent = isAdmin ? 'Mode Admin' : 'Mode Warga (Lihat Saja)';
            roleBadge.className = isAdmin
                ? 'text-[10px] font-bold bg-amber-400/20 text-amber-200 border border-amber-300/30 px-2 py-0.5 rounded-md'
                : 'text-[10px] font-bold bg-sky-400/20 text-sky-100 border border-sky-300/30 px-2 py-0.5 rounded-md';

            document.querySelectorAll('.admin-only-el').forEach(el => {
                el.classList.toggle('hidden', !isAdmin);
            });
            document.querySelectorAll('.admin-role-only').forEach(el => {
                el.classList.toggle('hidden', !isAdmin);
            });
            document.querySelectorAll('.resident-role-only').forEach(el => {
                el.classList.toggle('hidden', isAdmin);
            });
            document.querySelectorAll('.admin-only-nav').forEach(el => {
                el.classList.toggle('hidden', !isAdmin);
            });

            const navGrid = document.getElementById('bottom-nav-grid');
            navGrid.className = isAdmin ? 'grid grid-cols-5 h-16' : 'grid grid-cols-3 h-16';

            const quickGrid = document.getElementById('dash-quick-actions');
            quickGrid.className = isAdmin ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5' : 'grid grid-cols-2 gap-2.5';

            switchTab('dashboard');
            refreshAllUI();
        }

        // ==========================================
        // 3. LOCAL STORAGE & MIGRATION
        // ==========================================
        function loadAllLocalData() {
            try {
                const rawConfig = localStorage.getItem(STORAGE_KEYS.CONFIG);
                appConfig = rawConfig ? JSON.parse(rawConfig) : JSON.parse(JSON.stringify(DEFAULT_CONFIG));
            } catch (e) {
                appConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
            }

            if (!appConfig.feeItems) appConfig.feeItems = JSON.parse(JSON.stringify(DEFAULT_CONFIG.feeItems));
            DEFAULT_CONFIG.feeItems.forEach(defItem => {
                if (!appConfig.feeItems.some(f => f.id === defItem.id)) {
                    appConfig.feeItems.push({ ...defItem });
                }
            });
            if (!appConfig.customFields) appConfig.customFields = [];

            try {
                const rawTx = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
                transactions = rawTx ? JSON.parse(rawTx) : [];
            } catch (e) {
                transactions = [];
            }

            try {
                const rawRes = localStorage.getItem(STORAGE_KEYS.RESIDENTS);
                residents = rawRes ? JSON.parse(rawRes) : [];
            } catch (e) {
                residents = [];
            }
        }

        function saveAllData(triggerRemoteSync = true) {
            try {
                localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(appConfig));
                localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(transactions));
                localStorage.setItem(STORAGE_KEYS.RESIDENTS, JSON.stringify(residents));
            } catch (err) {
                showToast('Penyimpanan lokal hampir penuh! Hapus beberapa foto nota lama atau aktifkan Supabase.', 'error');
            }
            if (triggerRemoteSync && supabaseClient && !isSyncingRemote) {
                syncPushToSupabase(false);
            }
        }

        // ==========================================
        // 4. SUPABASE CLOUD DATABASE INTEGRATION
        // ==========================================
        function getSupabaseCreds() {
            // Vite .env.local configuration takes priority over legacy localStorage settings.
            const envCreds = window.__KASRT_SUPABASE_CREDS;
            if (envCreds && envCreds.url && envCreds.anonKey) {
                return { url: envCreds.url, anonKey: envCreds.anonKey };
            }
            try {
                const raw = localStorage.getItem(STORAGE_KEYS.SUPABASE_CREDS);
                return raw ? JSON.parse(raw) : null;
            } catch (e) {
                return null;
            }
        }

        function updateDbStatusBadge(connected, labelText) {
            const headerBadge = document.getElementById('db-sync-badge');
            const builderBadge = document.getElementById('builder-db-status');
            const disconnectBtn = document.getElementById('btn-disconnect-supabase');

            if (connected) {
                if (headerBadge) {
                    headerBadge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse"></span> ' + (labelText || 'Supabase Online');
                }
                if (builderBadge) {
                    builderBadge.textContent = labelText || 'Terhubung ke Supabase';
                    builderBadge.className = 'text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2.5 py-1 rounded-full shrink-0';
                }
                if (disconnectBtn) disconnectBtn.classList.remove('hidden');
            } else {
                if (headerBadge) {
                    headerBadge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-amber-300"></span> ' + (labelText || 'DB Lokal Aktif');
                }
                if (builderBadge) {
                    builderBadge.textContent = labelText || 'Belum Terhubung';
                    builderBadge.className = 'text-[11px] font-bold bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full shrink-0';
                }
                if (disconnectBtn) disconnectBtn.classList.add('hidden');
            }
        }

        async function initSupabaseDatabase(showNotif = false) {
    const creds = getSupabaseCreds();

    if (
        !creds ||
        !creds.url ||
        !creds.anonKey ||
        typeof window.supabase === 'undefined'
    ) {
        updateDbStatusBadge(false, 'DB Lokal Aktif');
        return;
    }

    try {
        supabaseClient = window.supabase.createClient(
            creds.url,
            creds.anonKey
        );

        await syncPullFromSupabase(showNotif);

        if (supabaseChannel) {
            await supabaseClient.removeChannel(supabaseChannel);
        }

        supabaseChannel = supabaseClient
            .channel('kasrt_state_realtime')
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'kasrt_state',
                    filter: 'id=eq.rt04_rw09_cepu'
                },
                (payload) => {
                    if (
                        payload?.new?.payload &&
                        !isSyncingRemote
                    ) {
                        applyRemotePayload(payload.new.payload);
                    }
                }
            )
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    updateDbStatusBadge(true, 'Supabase Online');
                } else if (status === 'CHANNEL_ERROR') {
                    updateDbStatusBadge(false, 'Realtime Error');
                }
            });

    } catch (error) {
        console.error('Supabase Error:', error);
        updateDbStatusBadge(false, 'Gagal Koneksi');
    }
}

        async function saveSupabaseCredentials(e) {
            e.preventDefault();
            const url = document.getElementById('supabase-url-input').value.trim();
            const anonKey = document.getElementById('supabase-key-input').value.trim();
            if (!url || !anonKey) return;

            localStorage.setItem(STORAGE_KEYS.SUPABASE_CREDS, JSON.stringify({ url, anonKey }));
            await initSupabaseDatabase(true);
            if (supabaseClient) {
                await syncPushToSupabase(true);
            }
        }

        function disconnectSupabase() {
            localStorage.removeItem(STORAGE_KEYS.SUPABASE_CREDS);
            if (supabaseClient && supabaseChannel) {
                supabaseClient.removeChannel(supabaseChannel);
            }
            supabaseClient = null;
            supabaseChannel = null;
            document.getElementById('supabase-key-input').value = '';
            updateDbStatusBadge(false, 'DB Lokal Aktif');
            showToast('Koneksi Supabase diputuskan.', 'info');
        }

        function applyRemotePayload(remote) {
            if (!remote) return;
            isSyncingRemote = true;
            try {
                if (remote.config) {
                    appConfig = remote.config;
                    DEFAULT_CONFIG.feeItems.forEach(defItem => {
                        if (!appConfig.feeItems.some(f => f.id === defItem.id)) {
                            appConfig.feeItems.push({ ...defItem });
                        }
                    });
                }
                if (Array.isArray(remote.transactions)) transactions = remote.transactions;
                if (Array.isArray(remote.residents)) residents = remote.residents;
                saveAllData(false);
                refreshAllUI();
            } finally {
                isSyncingRemote = false;
            }
        }

        async function syncPushToSupabase(showNotif = false) {
            if (!supabaseClient) {
                if (showNotif) showToast('Masukkan URL & Anon Key Supabase terlebih dahulu.', 'error');
                return;
            }
            isSyncingRemote = true;
            updateDbStatusBadge(true, 'Menyimpan ke Cloud...');
            try {
                const payload = {
                    config: appConfig,
                    transactions,
                    residents,
                    updatedAt: new Date().toISOString()
                };
                const { error } = await supabaseClient
                    .from('kasrt_state')
                    .upsert({ id: 'rt04_rw09_cepu', payload, updated_at: new Date().toISOString() }, { onConflict: 'id' });

                if (error) throw error;
                updateDbStatusBadge(true, 'Supabase Tersinkron');
                if (showNotif) showToast('Data berhasil disimpan ke Supabase!', 'success');
            } catch (err) {
                console.error('Supabase push error:', err);
                updateDbStatusBadge(false, 'Error Kirim Cloud');
                if (showNotif) showToast('Gagal mengirim ke Supabase: ' + (err.message || 'Cek tabel SQL & Key'), 'error');
            } finally {
                isSyncingRemote = false;
            }
        }

        async function syncPullFromSupabase(showNotif = false) {
            if (!supabaseClient) {
                if (showNotif) showToast('Supabase belum terhubung.', 'error');
                return;
            }
            isSyncingRemote = true;
            updateDbStatusBadge(true, 'Memuat Cloud...');
            try {
                const { data, error } = await supabaseClient
                    .from('kasrt_state')
                    .select('payload')
                    .eq('id', 'rt04_rw09_cepu')
                    .maybeSingle();

                if (error) throw error;

                if (data && data.payload) {
                    const remote = data.payload;
                    const localCount = transactions.length + residents.length;
                    const remoteCount = (remote.transactions ? remote.transactions.length : 0) + (remote.residents ? remote.residents.length : 0);

                    if (remoteCount > 0 || localCount === 0 || showNotif) {
                        applyRemotePayload(remote);
                    }
                    updateDbStatusBadge(true, 'Supabase Tersinkron');
                    if (showNotif) showToast('Data terbaru berhasil ditarik dari Supabase!', 'success');
                } else {
                    updateDbStatusBadge(true, 'Supabase Siap');
                    if (transactions.length > 0 || residents.length > 0) {
                        await syncPushToSupabase(false);
                    }
                }
            } catch (err) {
                console.error('Supabase pull error:', err);
                updateDbStatusBadge(false, 'Cek Tabel Supabase');
                if (showNotif) showToast('Gagal memuat dari Supabase: ' + (err.message || 'Pastikan tabel kasrt_state sudah dibuat'), 'error');
            } finally {
                isSyncingRemote = false;
            }
        }

        function copySupabaseSQL() {
            const temp = document.createElement('textarea');
            temp.value = SUPABASE_SETUP_SQL;
            document.body.appendChild(temp);
            temp.select();
            document.execCommand('copy');
            document.body.removeChild(temp);
            showToast('Kode SQL Supabase berhasil disalin!', 'success');
        }

        // ==========================================
        // 5. FORMATTING & UTILITIES
        // ==========================================
        function formatRupiah(num) {
            const val = Number(num) || 0;
            const prefix = val < 0 ? '-Rp ' : 'Rp ';
            return prefix + Math.abs(val).toLocaleString('id-ID');
        }

        function formatDateIndo(isoStr) {
            if (!isoStr) return '-';
            const parts = isoStr.split('-');
            if (parts.length !== 3) return isoStr;
            return `${parts[2]} ${MONTH_NAMES[parseInt(parts[1], 10) - 1] || parts[1]} ${parts[0]}`;
        }

        function generateId(prefix = 'tx') {
            return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        }

        function showToast(message, type = 'success') {
            const container = document.getElementById('toast-container');
            if (!container) return;
            const toast = document.createElement('div');
            const bgClass = type === 'error' ? 'bg-rose-600 text-white' : type === 'info' ? 'bg-slate-800 text-white' : 'bg-emerald-700 text-white';
            toast.className = `${bgClass} px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-bold flex items-center justify-between gap-2 pointer-events-auto transition-all`;
            toast.innerHTML = `<span>${escapeHtml(message)}</span>`;
            container.appendChild(toast);
            setTimeout(() => {
                toast.style.opacity = '0';
                setTimeout(() => toast.remove(), 250);
            }, 3000);
        }

        function escapeHtml(str) {
            return String(str || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        function openConfirmModal(title, message, onConfirm) {
            const modal = document.getElementById('confirm-modal');
            document.getElementById('confirm-title').textContent = title;
            document.getElementById('confirm-message').textContent = message;
            modal.classList.remove('hidden');
            modal.classList.add('flex');

            const okBtn = document.getElementById('confirm-ok-btn');
            const cancelBtn = document.getElementById('confirm-cancel-btn');

            const cleanup = () => {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
                okBtn.onclick = null;
                cancelBtn.onclick = null;
            };

            cancelBtn.onclick = cleanup;
            okBtn.onclick = () => {
                cleanup();
                if (typeof onConfirm === 'function') onConfirm();
            };
        }

        // ==========================================
        // 6. NAVIGATION & TAB SWITCHING
        // ==========================================
        function switchTab(tabName, subMode = null) {
            if (currentUser && currentUser.role !== 'admin' && (tabName === 'catat' || tabName === 'builder')) {
                tabName = 'dashboard';
            }

            document.querySelectorAll('.tab-section').forEach(sec => sec.classList.add('hidden'));
            const target = document.getElementById(`tab-${tabName}`);
            if (target) target.classList.remove('hidden');

            document.querySelectorAll('.nav-btn').forEach(btn => {
                const isActive = btn.getAttribute('data-tab') === tabName;
                const pill = btn.querySelector('.nav-pill');
                if (isActive) {
                    btn.classList.add('active', 'text-emerald-700', 'font-bold');
                    btn.classList.remove('text-slate-500', 'font-medium');
                    if (pill) pill.classList.add('bg-emerald-100');
                } else {
                    btn.classList.remove('active', 'text-emerald-700', 'font-bold');
                    btn.classList.add('text-slate-500', 'font-medium');
                    if (pill) pill.classList.remove('bg-emerald-100');
                }
            });

            if (tabName === 'catat') {
                if (subMode) setCatatMode(subMode);
                renderMonthChips();
                renderResidentChecklist();
                renderIuranComponentsChecklist();
                renderDynamicCustomFields();
                renderExpensePosSelector();
                populateLainPosDropdown();
            } else if (tabName === 'warga') {
                renderWargaList();
            } else if (tabName === 'laporan') {
                renderTransactions();
            } else if (tabName === 'builder') {
                renderBuilderTab();
            } else {
                renderDashboard();
            }
            lucide.createIcons();
        }

        function setCatatMode(mode) {
            const btnIn = document.getElementById('main-mode-pemasukan');
            const btnOut = document.getElementById('main-mode-pengeluaran');
            const viewIn = document.getElementById('subview-pemasukan');
            const viewOut = document.getElementById('subview-pengeluaran');

            if (mode === 'pengeluaran') {
                btnOut.className = 'py-2.5 px-3 rounded-xl text-xs sm:text-sm font-extrabold bg-rose-600 text-white shadow-sm transition flex items-center justify-center gap-2';
                btnIn.className = 'py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold text-slate-700 hover:bg-white/60 transition flex items-center justify-center gap-2';
                viewIn.classList.add('hidden');
                viewOut.classList.remove('hidden');
                renderExpensePosSelector();
            } else {
                btnIn.className = 'py-2.5 px-3 rounded-xl text-xs sm:text-sm font-extrabold bg-emerald-600 text-white shadow-sm transition flex items-center justify-center gap-2';
                btnOut.className = 'py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold text-slate-700 hover:bg-white/60 transition flex items-center justify-center gap-2';
                viewOut.classList.add('hidden');
                viewIn.classList.remove('hidden');
            }
            lucide.createIcons();
        }

        function setIncomeType(type) {
            const btns = {
                iuran: document.getElementById('btn-type-iuran'),
                jimpitan: document.getElementById('btn-type-jimpitan'),
                lain: document.getElementById('btn-type-lain')
            };
            const forms = {
                iuran: document.getElementById('form-iuran'),
                jimpitan: document.getElementById('form-jimpitan'),
                lain: document.getElementById('form-pemasukan-lain')
            };

            Object.keys(btns).forEach(k => {
                if (k === type) {
                    btns[k].className = 'py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-bold bg-white text-emerald-700 shadow-xs transition flex items-center justify-center gap-1';
                    forms[k].classList.remove('hidden');
                } else {
                    btns[k].className = 'py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-semibold text-slate-600 hover:text-slate-900 transition flex items-center justify-center gap-1';
                    forms[k].classList.add('hidden');
                }
            });
            lucide.createIcons();
        }

        // ==========================================
        // 7. FINANCIAL CALCULATIONS & DASHBOARD
        // ==========================================
        function populatePeriodFilter() {
            const select = document.getElementById('filter-period');
            if (!select) return;
            const prevVal = select.value || 'ALL';
            const periods = new Set();
            const now = new Date();
            periods.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);

            transactions.forEach(tx => {
                if (tx.date && tx.date.length >= 7) {
                    periods.add(tx.date.slice(0, 7));
                }
            });

            const sorted = Array.from(periods).sort().reverse();
            let html = '<option value="ALL" class="text-slate-900">Semua Waktu (Saldo Akumulasi)</option>';
            sorted.forEach(ym => {
                const [y, m] = ym.split('-');
                const mName = FULL_MONTH_NAMES[parseInt(m, 10) - 1] || m;
                html += `<option value="${ym}" class="text-slate-900">${mName} ${y}</option>`;
            });
            select.innerHTML = html;
            select.value = sorted.includes(prevVal) || prevVal === 'ALL' ? prevVal : 'ALL';
            select.onchange = () => refreshAllUI();
        }

        function getFilteredTransactions() {
            const period = document.getElementById('filter-period')?.value || 'ALL';
            if (period === 'ALL') return transactions;
            return transactions.filter(tx => tx.date && tx.date.startsWith(period));
        }

        function calculateSummary(txList) {
            let totalIncome = 0;
            let totalExpense = 0;
            const buckets = {};

            appConfig.feeItems.forEach(item => {
                buckets[item.id] = {
                    id: item.id,
                    name: item.name,
                    color: item.color || 'emerald',
                    income: 0,
                    expense: 0,
                    balance: 0
                };
            });

            txList.forEach(tx => {
                const amt = Number(tx.amount) || 0;
                if (tx.type === 'IN') {
                    totalIncome += amt;
                    if (tx.allocations && typeof tx.allocations === 'object') {
                        Object.entries(tx.allocations).forEach(([posId, val]) => {
                            if (!buckets[posId]) {
                                buckets[posId] = { id: posId, name: posId, color: 'emerald', income: 0, expense: 0, balance: 0 };
                            }
                            buckets[posId].income += Number(val) || 0;
                        });
                    } else {
                        const targetPos = tx.posId || 'kas_rt';
                        if (!buckets[targetPos]) {
                            buckets[targetPos] = { id: targetPos, name: targetPos, color: 'emerald', income: 0, expense: 0, balance: 0 };
                        }
                        buckets[targetPos].income += amt;
                    }
                } else if (tx.type === 'OUT') {
                    totalExpense += amt;
                    const targetPos = tx.posId || 'kas_rt';
                    if (!buckets[targetPos]) {
                        buckets[targetPos] = { id: targetPos, name: targetPos, color: 'emerald', income: 0, expense: 0, balance: 0 };
                    }
                    buckets[targetPos].expense += amt;
                }
            });

            Object.values(buckets).forEach(b => {
                b.balance = b.income - b.expense;
            });

            return {
                totalIncome,
                totalExpense,
                balance: totalIncome - totalExpense,
                buckets
            };
        }

        function renderDashboard() {
            const periodSelect = document.getElementById('filter-period');
            const periodVal = periodSelect ? periodSelect.value : 'ALL';
            const periodText = periodSelect && periodSelect.selectedIndex >= 0
                ? periodSelect.options[periodSelect.selectedIndex].text
                : 'Semua Waktu';

            document.getElementById('balance-label').textContent = `Total Saldo Kas RT (${periodText})`;
            const repLabel = document.getElementById('report-period-label');
            if (repLabel) repLabel.textContent = periodText;

            const filteredTx = getFilteredTransactions();
            const summary = calculateSummary(filteredTx);

            document.getElementById('total-balance').textContent = formatRupiah(summary.balance);
            document.getElementById('total-income').textContent = formatRupiah(summary.totalIncome);
            document.getElementById('total-expense').textContent = formatRupiah(summary.totalExpense);

            const bucketsContainer = document.getElementById('fund-buckets-container');
            bucketsContainer.innerHTML = Object.values(summary.buckets).map(b => `
                <div class="bg-white/12 backdrop-blur-md border border-white/20 rounded-2xl p-3 text-white flex flex-col justify-between">
                    <p class="text-[11px] font-semibold text-emerald-100/90 line-clamp-1 mb-1">${escapeHtml(b.name)}</p>
                    <p class="text-sm sm:text-base font-extrabold tracking-tight mb-2">${formatRupiah(b.balance)}</p>
                    <div class="flex items-center justify-between text-[10px] pt-1.5 border-t border-white/15 text-emerald-100/80">
                        <span>+${(b.income / 1000).toLocaleString('id-ID')}k</span>
                        <span class="text-rose-200">-${(b.expense / 1000).toLocaleString('id-ID')}k</span>
                    </div>
                </div>
            `).join('');

            // Progres iuran bulan berjalan
            const now = new Date();
            const curYear = now.getFullYear();
            const curMonth = now.getMonth() + 1;
            const curMonthKey = `${curYear}-${String(curMonth).padStart(2, '0')}`;
            document.getElementById('dash-current-month-name').textContent = `${FULL_MONTH_NAMES[curMonth - 1]} ${curYear}`;

            const wajibWarga = residents.filter(r => r.status !== 'Bebas Iuran');
            const paidCount = wajibWarga.filter(r => hasResidentPaidMonth(r.id, curMonthKey)).length;
            const pct = wajibWarga.length > 0 ? Math.round((paidCount / wajibWarga.length) * 100) : 0;

            document.getElementById('dash-paid-count').textContent = paidCount;
            document.getElementById('dash-total-warga').textContent = wajibWarga.length;
            document.getElementById('dash-paid-percent').textContent = `${pct}%`;
            document.getElementById('dash-progress-bar').style.width = `${pct}%`;

            // Aktivitas terbaru
            const recentEl = document.getElementById('dash-recent-tx');
            const sortedTx = [...filteredTx].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5);

            if (sortedTx.length === 0) {
                recentEl.innerHTML = `<div class="py-8 text-center text-xs text-slate-400">Belum ada transaksi tercatat pada periode ini.</div>`;
            } else {
                recentEl.innerHTML = sortedTx.map(tx => renderTransactionRowHtml(tx, false)).join('');
            }
        }

        // ==========================================
        // 8. RESIDENTS (MASTER DATA WARGA)
        // ==========================================
        function hasResidentPaidMonth(wargaId, yearMonth) {
            return transactions.some(tx =>
                tx.type === 'IN' &&
                tx.category === 'iuran' &&
                tx.wargaId === wargaId &&
                Array.isArray(tx.paidMonths) &&
                tx.paidMonths.includes(yearMonth)
            );
        }

        function handleWargaSubmit(e) {
            e.preventDefault();
            const editId = document.getElementById('warga-edit-id').value;
            const nama = document.getElementById('warga-nama').value.trim();
            const rumah = document.getElementById('warga-rumah').value.trim();
            const wa = document.getElementById('warga-wa').value.trim();
            const status = document.getElementById('warga-status').value;

            if (!nama || !rumah) return;

            if (editId) {
                const idx = residents.findIndex(r => r.id === editId);
                if (idx !== -1) {
                    residents[idx] = { ...residents[idx], nama, rumah, wa, status };
                    showToast('Data warga diperbarui!', 'success');
                }
            } else {
                residents.push({
                    id: generateId('warga'),
                    nama,
                    rumah,
                    wa,
                    status
                });
                showToast('Warga baru berhasil ditambahkan!', 'success');
            }

            resetWargaForm();
            saveAllData(true);
            refreshAllUI();
        }

        function editWarga(id) {
            const w = residents.find(r => r.id === id);
            if (!w) return;
            document.getElementById('warga-edit-id').value = w.id;
            document.getElementById('warga-nama').value = w.nama;
            document.getElementById('warga-rumah').value = w.rumah;
            document.getElementById('warga-wa').value = w.wa || '';
            document.getElementById('warga-status').value = w.status || 'Tetap';
            document.getElementById('warga-form-title').textContent = 'Edit Data Warga';
            document.getElementById('warga-submit-btn').innerHTML = '<i data-lucide="save" class="w-4 h-4"></i> Simpan Perubahan';
            document.getElementById('warga-cancel-edit-btn').classList.remove('hidden');
            document.getElementById('form-warga').scrollIntoView({ behavior: 'smooth', block: 'center' });
            lucide.createIcons();
        }

        function resetWargaForm() {
            document.getElementById('warga-edit-id').value = '';
            document.getElementById('form-warga').reset();
            document.getElementById('warga-form-title').textContent = 'Input Data Warga Baru';
            document.getElementById('warga-submit-btn').innerHTML = '<i data-lucide="user-plus" class="w-4 h-4"></i> Simpan Data Warga';
            document.getElementById('warga-cancel-edit-btn').classList.add('hidden');
            lucide.createIcons();
        }

        function deleteWarga(id) {
            const w = residents.find(r => r.id === id);
            if (!w) return;
            openConfirmModal('Hapus Data Warga?', `Hapus "${w.nama}" (${w.rumah}) dari daftar warga? Riwayat transaksi lama tetap tersimpan.`, () => {
                residents = residents.filter(r => r.id !== id);
                selectedWargaIds.delete(id);
                saveAllData(true);
                refreshAllUI();
                showToast('Data warga dihapus.', 'info');
            });
        }

        function openBulkModal() {
            document.getElementById('bulk-warga-modal').classList.remove('hidden');
            document.getElementById('bulk-warga-modal').classList.add('flex');
        }

        function closeBulkModal() {
            document.getElementById('bulk-warga-modal').classList.add('hidden');
            document.getElementById('bulk-warga-modal').classList.remove('flex');
        }

        function processBulkWarga() {
            const raw = document.getElementById('bulk-warga-textarea').value.trim();
            if (!raw) return;
            const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
            let added = 0;

            lines.forEach(line => {
                const parts = line.split('|').map(p => p.trim());
                if (parts[0]) {
                    residents.push({
                        id: generateId('warga'),
                        nama: parts[0],
                        rumah: parts[1] || 'RT.04',
                        wa: parts[2] || '',
                        status: 'Tetap'
                    });
                    added++;
                }
            });

            document.getElementById('bulk-warga-textarea').value = '';
            closeBulkModal();
            saveAllData(true);
            refreshAllUI();
            showToast(`${added} data warga berhasil ditambahkan!`, 'success');
        }

        function quickPayForWarga(wargaId) {
            selectedWargaIds.clear();
            selectedWargaIds.add(wargaId);
            switchTab('catat', 'pemasukan');
            setIncomeType('iuran');
        }

        function sendWhatsAppReminder(wargaId) {
            const w = residents.find(r => r.id === wargaId);
            if (!w) return;
            const now = new Date();
            const monthName = FULL_MONTH_NAMES[now.getMonth()];
            const year = now.getFullYear();
            const activeFee = appConfig.feeItems.filter(f => f.active).reduce((acc, f) => acc + (Number(f.amount) || 0), 0);

            const msg = `Assalamu'alaikum Wr. Wb. ${w.nama} (${w.rumah}), mengingatkan dengan hormat untuk pembayaran iuran kas RT.04 RW.09 CEPU bulan ${monthName} ${year} sebesar ${formatRupiah(activeFee)}. Terima kasih atas partisipasinya.`;
            const cleanPhone = (w.wa || '').replace(/\D/g, '').replace(/^0/, '62');
            if (cleanPhone) {
                window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
            } else {
                const temp = document.createElement('textarea');
                temp.value = msg;
                document.body.appendChild(temp);
                temp.select();
                document.execCommand('copy');
                document.body.removeChild(temp);
                showToast('Pesan pengingat WA disalin ke clipboard!', 'success');
            }
        }

        function renderWargaList() {
            const container = document.getElementById('warga-list-container');
            if (!container) return;

            const year = document.getElementById('warga-matrix-year')?.value || String(new Date().getFullYear());
            const search = (document.getElementById('search-warga')?.value || '').toLowerCase().trim();
            const statusFilter = document.getElementById('filter-warga-status')?.value || 'ALL';
            const isAdmin = currentUser && currentUser.role === 'admin';

            const now = new Date();
            const curMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

            const filtered = residents.filter(w => {
                const matchText = w.nama.toLowerCase().includes(search) || (w.rumah || '').toLowerCase().includes(search);
                if (!matchText) return false;
                if (statusFilter === 'EXEMPT') return w.status === 'Bebas Iuran';
                if (statusFilter === 'PAID_NOW') return w.status !== 'Bebas Iuran' && hasResidentPaidMonth(w.id, curMonthKey);
                if (statusFilter === 'UNPAID_NOW') return w.status !== 'Bebas Iuran' && !hasResidentPaidMonth(w.id, curMonthKey);
                return true;
            });

            document.getElementById('warga-count-badge').textContent = filtered.length;

            if (filtered.length === 0) {
                container.innerHTML = `<div class="py-8 text-center text-xs text-slate-400">Belum ada data warga yang sesuai filter.</div>`;
                return;
            }

            container.innerHTML = filtered.map(w => {
                const isExempt = w.status === 'Bebas Iuran';
                const monthCells = MONTH_NAMES.map((mName, idx) => {
                    const ym = `${year}-${String(idx + 1).padStart(2, '0')}`;
                    const paid = !isExempt && hasResidentPaidMonth(w.id, ym);
                    const cellClass = isExempt
                        ? 'bg-slate-100 text-slate-400 border-slate-200'
                        : paid
                            ? 'bg-emerald-600 text-white border-emerald-600 font-bold'
                            : 'bg-slate-50 text-slate-400 border-slate-200';
                    return `<div class="text-center py-1 rounded-md border text-[10px] ${cellClass}" title="${FULL_MONTH_NAMES[idx]} ${year}: ${isExempt ? 'Bebas Iuran' : paid ? 'Lunas' : 'Belum'}">${mName}</div>`;
                }).join('');

                return `
                    <div class="p-3.5 rounded-2xl border border-slate-200/90 bg-slate-50/40 space-y-2.5">
                        <div class="flex items-start justify-between gap-2">
                            <div class="min-w-0">
                                <div class="flex items-center gap-2 flex-wrap">
                                    <h4 class="text-sm font-bold text-slate-900 truncate">${escapeHtml(w.nama)}</h4>
                                    <span class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">${escapeHtml(w.rumah)}</span>
                                    <span class="text-[10px] font-semibold px-2 py-0.5 rounded-md ${isExempt ? 'bg-amber-100 text-amber-800' : 'bg-slate-200/80 text-slate-700'}">${escapeHtml(w.status)}</span>
                                </div>
                                ${w.wa ? `<p class="text-[11px] text-slate-500 mt-0.5">WA: ${escapeHtml(w.wa)}</p>` : ''}
                            </div>
                            ${isAdmin ? `
                                <div class="flex items-center gap-1 shrink-0">
                                    ${!isExempt ? `<button type="button" onclick="quickPayForWarga('${w.id}')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition">Bayar</button>` : ''}
                                    <button type="button" onclick="sendWhatsAppReminder('${w.id}')" class="p-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200" title="Kirim Pengingat WA">
                                        <i data-lucide="message-circle" class="w-3.5 h-3.5"></i>
                                    </button>
                                    <button type="button" onclick="editWarga('${w.id}')" class="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200" title="Edit">
                                        <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                                    </button>
                                    <button type="button" onclick="deleteWarga('${w.id}')" class="p-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200" title="Hapus">
                                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                                    </button>
                                </div>
                            ` : ''}
                        </div>
                        <div class="grid grid-cols-6 sm:grid-cols-12 gap-1">
                            ${monthCells}
                        </div>
                    </div>
                `;
            }).join('');
            lucide.createIcons();
        }

        // ==========================================
        // 9. INCOME & EXPENSE FORMS (WITH CHECKLIST)
        // ==========================================
        function renderMonthChips() {
            const grid = document.getElementById('month-chips-grid');
            if (!grid) return;
            const year = document.getElementById('iuran-year')?.value || String(new Date().getFullYear());

            if (selectedMonths.length === 0) {
                const now = new Date();
                selectedMonths = [`${year}-${String(now.getMonth() + 1).padStart(2, '0')}`];
            } else {
                selectedMonths = selectedMonths.map(ym => `${year}-${ym.split('-')[1]}`);
            }

            grid.innerHTML = MONTH_NAMES.map((mName, idx) => {
                const ym = `${year}-${String(idx + 1).padStart(2, '0')}`;
                const active = selectedMonths.includes(ym);
                return `
                    <button type="button" onclick="toggleMonthChip('${ym}')" class="py-2 px-1.5 rounded-xl text-xs font-bold border transition ${active ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs' : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'}">
                        ${mName}
                    </button>
                `;
            }).join('');

            document.getElementById('selected-months-badge').textContent = `${selectedMonths.length} Bulan`;
            updateIuranTotalPreview();
        }

        function toggleMonthChip(ym) {
            if (selectedMonths.includes(ym)) {
                if (selectedMonths.length > 1) {
                    selectedMonths = selectedMonths.filter(m => m !== ym);
                }
            } else {
                selectedMonths.push(ym);
                selectedMonths.sort();
            }
            renderMonthChips();
            renderResidentChecklist();
        }

        function renderResidentChecklist() {
            const box = document.getElementById('iuran-warga-checklist-box');
            if (!box) return;

            const search = (document.getElementById('iuran-warga-search')?.value || '').toLowerCase().trim();
            const year = document.getElementById('iuran-year')?.value || String(new Date().getFullYear());
            const activeMonths = selectedMonths.length > 0 ? selectedMonths : [`${year}-01`];

            const eligible = residents.filter(w => {
                if (w.status === 'Bebas Iuran') return false;
                if (!search) return true;
                return w.nama.toLowerCase().includes(search) || (w.rumah || '').toLowerCase().includes(search);
            });

            if (eligible.length === 0) {
                box.innerHTML = `<div class="p-4 text-center text-xs text-slate-400">Tidak ada warga wajib iuran yang ditemukan. Tambahkan di menu Data Warga terlebih dahulu.</div>`;
            } else {
                box.innerHTML = eligible.map(w => {
                    const checked = selectedWargaIds.has(w.id);
                    const allSelectedPaid = activeMonths.every(ym => hasResidentPaidMonth(w.id, ym));
                    let paidYearCount = 0;
                    for (let m = 1; m <= 12; m++) {
                        if (hasResidentPaidMonth(w.id, `${year}-${String(m).padStart(2, '0')}`)) paidYearCount++;
                    }

                    return `
                        <label class="flex items-center justify-between gap-2.5 p-2.5 hover:bg-emerald-50/70 cursor-pointer transition select-none">
                            <div class="flex items-center gap-2.5 min-w-0">
                                <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleWargaChecklist('${w.id}')" class="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 shrink-0">
                                <div class="min-w-0">
                                    <p class="text-xs font-bold text-slate-800 truncate">${escapeHtml(w.nama)}</p>
                                    <p class="text-[11px] text-slate-500 truncate">${escapeHtml(w.rumah)} • ${paidYearCount}/12 bln lunas (${year})</p>
                                </div>
                            </div>
                            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${allSelectedPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                                ${allSelectedPaid ? 'Lunas' : 'Belum'}
                            </span>
                        </label>
                    `;
                }).join('');
            }

            document.getElementById('selected-warga-count-badge').textContent = `${selectedWargaIds.size} Warga dipilih`;
            updateIuranTotalPreview();
        }

        function toggleWargaChecklist(wargaId) {
            if (selectedWargaIds.has(wargaId)) {
                selectedWargaIds.delete(wargaId);
            } else {
                selectedWargaIds.add(wargaId);
            }
            document.getElementById('selected-warga-count-badge').textContent = `${selectedWargaIds.size} Warga dipilih`;
            updateIuranTotalPreview();
        }

        function selectAllUnpaidWarga() {
            const year = document.getElementById('iuran-year')?.value || String(new Date().getFullYear());
            const activeMonths = selectedMonths.length > 0 ? selectedMonths : [`${year}-01`];
            residents.forEach(w => {
                if (w.status === 'Bebas Iuran') return;
                const allPaid = activeMonths.every(ym => hasResidentPaidMonth(w.id, ym));
                if (!allPaid) selectedWargaIds.add(w.id);
            });
            renderResidentChecklist();
        }

        function clearSelectedWarga() {
            selectedWargaIds.clear();
            renderResidentChecklist();
        }

        function renderIuranComponentsChecklist() {
            const container = document.getElementById('iuran-components-checklist');
            if (!container) return;
            const activeFees = appConfig.feeItems.filter(f => f.active);

            container.innerHTML = activeFees.map(f => `
                <label class="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-emerald-50/40 cursor-pointer transition">
                    <div class="flex items-center gap-2.5">
                        <input type="checkbox" class="iuran-fee-checkbox w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500" data-fee-id="${f.id}" data-fee-amount="${f.amount}" ${Number(f.amount) > 0 ? 'checked' : ''} onchange="updateIuranTotalPreview()">
                        <span class="text-xs sm:text-sm font-semibold text-slate-800">${escapeHtml(f.name)}</span>
                    </div>
                    <span class="text-xs sm:text-sm font-extrabold text-emerald-700">${formatRupiah(f.amount)}</span>
                </label>
            `).join('');
            updateIuranTotalPreview();
        }

        function updateIuranTotalPreview() {
            const checkboxes = document.querySelectorAll('.iuran-fee-checkbox:checked');
            let perWargaPerMonth = 0;
            checkboxes.forEach(cb => {
                perWargaPerMonth += Number(cb.getAttribute('data-fee-amount')) || 0;
            });

            const wargaCount = selectedWargaIds.size;
            const monthCount = selectedMonths.length || 1;
            const grandTotal = wargaCount * perWargaPerMonth * monthCount;

            const formulaEl = document.getElementById('iuran-calc-formula');
            const totalEl = document.getElementById('iuran-total-preview');
            if (formulaEl) formulaEl.textContent = `${wargaCount} warga × ${formatRupiah(perWargaPerMonth)} × ${monthCount} bulan`;
            if (totalEl) totalEl.textContent = formatRupiah(grandTotal);
        }

        function renderDynamicCustomFields() {
            const container = document.getElementById('dynamic-custom-fields-container');
            if (!container) return;
            if (!appConfig.customFields || appConfig.customFields.length === 0) {
                container.innerHTML = '';
                return;
            }
            container.innerHTML = appConfig.customFields.map(cf => {
                if (cf.type === 'select') {
                    const opts = (cf.placeholder || '').split(',').map(s => s.trim()).filter(Boolean);
                    return `
                        <div>
                            <label class="block text-xs font-semibold text-slate-700 mb-1">${escapeHtml(cf.label)} ${cf.required ? '<span class="text-rose-500">*</span>' : ''}</label>
                            <select data-custom-label="${escapeHtml(cf.label)}" ${cf.required ? 'required' : ''} class="custom-dynamic-input w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white outline-none">
                                ${opts.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('')}
                            </select>
                        </div>
                    `;
                }
                return `
                    <div>
                        <label class="block text-xs font-semibold text-slate-700 mb-1">${escapeHtml(cf.label)} ${cf.required ? '<span class="text-rose-500">*</span>' : ''}</label>
                        <input type="${cf.type || 'text'}" data-custom-label="${escapeHtml(cf.label)}" placeholder="${escapeHtml(cf.placeholder || '')}" ${cf.required ? 'required' : ''} class="custom-dynamic-input w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm outline-none">
                    </div>
                `;
            }).join('');
        }

        function handleIuranSubmit(e) {
            e.preventDefault();
            if (selectedWargaIds.size === 0) {
                showToast('Centang minimal 1 nama warga yang membayar!', 'error');
                return;
            }

            const date = document.getElementById('iuran-date').value;
            const metode = document.querySelector('input[name="iuran-metode"]:checked')?.value || 'Tunai';
            const checkedFees = Array.from(document.querySelectorAll('.iuran-fee-checkbox:checked'));
            if (checkedFees.length === 0) {
                showToast('Pilih minimal 1 komponen iuran!', 'error');
                return;
            }

            const monthLabels = selectedMonths.map(ym => {
                const [y, m] = ym.split('-');
                return `${MONTH_NAMES[parseInt(m, 10) - 1]} ${y}`;
            }).join(', ');

            const extraNotes = [];
            document.querySelectorAll('.custom-dynamic-input').forEach(inp => {
                if (inp.value.trim()) {
                    extraNotes.push(`${inp.getAttribute('data-custom-label')}: ${inp.value.trim()}`);
                }
            });

            let savedCount = 0;
            selectedWargaIds.forEach(wId => {
                const w = residents.find(r => r.id === wId);
                if (!w) return;

                const allocations = {};
                let totalForWarga = 0;
                checkedFees.forEach(cb => {
                    const fId = cb.getAttribute('data-fee-id');
                    const fAmt = (Number(cb.getAttribute('data-fee-amount')) || 0) * selectedMonths.length;
                    allocations[fId] = (allocations[fId] || 0) + fAmt;
                    totalForWarga += fAmt;
                });

                transactions.unshift({
                    id: generateId('tx'),
                    type: 'IN',
                    category: 'iuran',
                    date,
                    wargaId: w.id,
                    wargaName: w.nama,
                    wargaRumah: w.rumah,
                    paidMonths: [...selectedMonths],
                    description: `Iuran ${w.nama} (${w.rumah}) - ${monthLabels}${extraNotes.length ? ' | ' + extraNotes.join(', ') : ''}`,
                    amount: totalForWarga,
                    allocations,
                    method: metode,
                    createdAt: Date.now()
                });
                savedCount++;
            });

            selectedWargaIds.clear();
            saveAllData(true);
            refreshAllUI();
            renderResidentChecklist();
            showToast(`Berhasil menyimpan iuran untuk ${savedCount} warga!`, 'success');
        }

        function handleJimpitanSubmit(e) {
            e.preventDefault();
            const date = document.getElementById('jimpitan-date').value;
            const desc = document.getElementById('jimpitan-desc').value.trim();
            const petugas = document.getElementById('jimpitan-petugas').value.trim();
            const amount = Number(document.getElementById('jimpitan-amount').value) || 0;

            if (!desc || amount <= 0) return;

            transactions.unshift({
                id: generateId('tx'),
                type: 'IN',
                category: 'jimpitan',
                posId: 'jimpitan',
                date,
                description: `${desc}${petugas ? ' (Penyetor: ' + petugas + ')' : ''}`,
                amount,
                allocations: { jimpitan: amount },
                method: 'Tunai',
                createdAt: Date.now()
            });

            document.getElementById('jimpitan-desc').value = '';
            document.getElementById('jimpitan-petugas').value = '';
            document.getElementById('jimpitan-amount').value = '';
            saveAllData(true);
            refreshAllUI();
            showToast('Setoran Pos Jimpitan berhasil dicatat!', 'success');
        }

        function populateLainPosDropdown() {
            const sel = document.getElementById('lain-pos');
            if (!sel) return;
            sel.innerHTML = appConfig.feeItems.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('');
        }

        function handlePemasukanLainSubmit(e) {
            e.preventDefault();
            const date = document.getElementById('lain-date').value;
            const posId = document.getElementById('lain-pos').value;
            const desc = document.getElementById('lain-desc').value.trim();
            const amount = Number(document.getElementById('lain-amount').value) || 0;
            const method = document.getElementById('lain-metode').value;

            if (!desc || amount <= 0) return;

            transactions.unshift({
                id: generateId('tx'),
                type: 'IN',
                category: 'lain',
                posId,
                date,
                description: desc,
                amount,
                allocations: { [posId]: amount },
                method,
                createdAt: Date.now()
            });

            document.getElementById('lain-desc').value = '';
            document.getElementById('lain-amount').value = '';
            saveAllData(true);
            refreshAllUI();
            showToast('Pemasukan lain berhasil disimpan!', 'success');
        }

        function renderExpensePosSelector() {
            const container = document.getElementById('expense-pos-selector');
            if (!container) return;
            const summary = calculateSummary(transactions);

            container.innerHTML = appConfig.feeItems.map(f => {
                const bal = summary.buckets[f.id]?.balance || 0;
                const active = selectedExpensePos === f.id;
                return `
                    <button type="button" onclick="selectExpensePos('${f.id}')" class="p-3 rounded-xl border text-left transition ${active ? 'border-rose-600 bg-rose-50/70 ring-1 ring-rose-600' : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'}">
                        <p class="text-xs font-bold text-slate-800 truncate">${escapeHtml(f.name)}</p>
                        <p class="text-[11px] font-semibold ${bal < 0 ? 'text-rose-600' : 'text-emerald-700'} mt-0.5">Saldo: ${formatRupiah(bal)}</p>
                    </button>
                `;
            }).join('');
        }

        function selectExpensePos(posId) {
            selectedExpensePos = posId;
            renderExpensePosSelector();
        }

        function fillExpenseDesc(text) {
            document.getElementById('expense-desc').value = text;
        }

        function handleReceiptUpload(e) {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = function (ev) {
                const img = new Image();
                img.onload = function () {
                    const canvas = document.createElement('canvas');
                    const maxDim = 900;
                    let w = img.width;
                    let h = img.height;
                    if (w > maxDim || h > maxDim) {
                        if (w > h) {
                            h = Math.round((h * maxDim) / w);
                            w = maxDim;
                        } else {
                            w = Math.round((w * maxDim) / h);
                            h = maxDim;
                        }
                    }
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    currentReceiptBase64 = canvas.toDataURL('image/jpeg', 0.72);
                    document.getElementById('expense-receipt-preview-img').src = currentReceiptBase64;
                    document.getElementById('expense-receipt-preview-box').classList.remove('hidden');
                    lucide.createIcons();
                };
                img.src = ev.target.result;
            };
            reader.readAsDataURL(file);
        }

        function clearExpenseReceipt() {
            currentReceiptBase64 = '';
            document.getElementById('expense-receipt-input').value = '';
            document.getElementById('expense-receipt-preview-box').classList.add('hidden');
        }

        function handlePengeluaranSubmit(e) {
            e.preventDefault();
            const date = document.getElementById('expense-date').value;
            const desc = document.getElementById('expense-desc').value.trim();
            const amount = Number(document.getElementById('expense-amount').value) || 0;

            if (!desc || amount <= 0) return;

            transactions.unshift({
                id: generateId('tx'),
                type: 'OUT',
                posId: selectedExpensePos,
                date,
                description: desc,
                amount,
                receiptImage: currentReceiptBase64 || '',
                createdAt: Date.now()
            });

            document.getElementById('expense-desc').value = '';
            document.getElementById('expense-amount').value = '';
            clearExpenseReceipt();
            saveAllData(true);
            refreshAllUI();
            renderExpensePosSelector();
            showToast('Pengeluaran berhasil dicatat!', 'success');
        }

        // ==========================================
        // 10. TRANSACTIONS LIST, RECEIPT & EXPORT
        // ==========================================
        function getPosName(posId) {
            const found = appConfig.feeItems.find(f => f.id === posId);
            return found ? found.name : (posId || 'Kas RT');
        }

        function renderTransactionRowHtml(tx, allowDelete = true) {
            const isIn = tx.type === 'IN';
            const isAdmin = currentUser && currentUser.role === 'admin';
            const badgeText = isIn
                ? (tx.category === 'iuran' ? 'Iuran Warga' : getPosName(tx.posId))
                : `Pos: ${getPosName(tx.posId)}`;

            return `
                <div class="py-3 flex items-start justify-between gap-3">
                    <div class="flex items-start gap-2.5 min-w-0">
                        <div class="w-8 h-8 rounded-xl ${isIn ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'} flex items-center justify-center shrink-0 mt-0.5">
                            <i data-lucide="${isIn ? 'arrow-down-left' : 'arrow-up-right'}" class="w-4 h-4"></i>
                        </div>
                        <div class="min-w-0">
                            <p class="text-xs sm:text-sm font-bold text-slate-800 leading-snug break-words">${escapeHtml(tx.description)}</p>
                            <div class="flex items-center gap-2 flex-wrap mt-1">
                                <span class="text-[11px] text-slate-400">${formatDateIndo(tx.date)}</span>
                                <span class="text-[10px] font-semibold px-2 py-0.5 rounded-md ${isIn ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}">${escapeHtml(badgeText)}</span>
                                ${tx.receiptImage ? `<button type="button" onclick="openReceiptViewer('${tx.id}')" class="text-[10px] font-bold text-sky-700 bg-sky-50 hover:bg-sky-100 px-2 py-0.5 rounded-md flex items-center gap-1"><i data-lucide="image" class="w-3 h-3"></i> Lihat Nota</button>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                        <span class="text-xs sm:text-sm font-extrabold ${isIn ? 'text-emerald-700' : 'text-rose-600'}">
                            ${isIn ? '+' : '-'}${formatRupiah(tx.amount)}
                        </span>
                        ${allowDelete && isAdmin ? `
                            <button type="button" onclick="deleteTransaction('${tx.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition" title="Hapus Transaksi">
                                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                            </button>
                        ` : ''}
                    </div>
                </div>
            `;
        }

        function renderTransactions() {
            const container = document.getElementById('transactions-list');
            if (!container) return;

            const search = (document.getElementById('search-tx')?.value || '').toLowerCase().trim();
            const typeFilter = document.getElementById('filter-tx-type')?.value || 'ALL';
            const baseList = getFilteredTransactions();

            const filtered = baseList
                .filter(tx => {
                    if (typeFilter !== 'ALL' && tx.type !== typeFilter) return false;
                    if (!search) return true;
                    return (tx.description || '').toLowerCase().includes(search) || (tx.wargaName || '').toLowerCase().includes(search);
                })
                .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));

            if (filtered.length === 0) {
                container.innerHTML = `<div class="py-8 text-center text-xs text-slate-400">Tidak ada riwayat transaksi yang cocok.</div>`;
            } else {
                container.innerHTML = filtered.map(tx => renderTransactionRowHtml(tx, true)).join('');
            }
            lucide.createIcons();
        }

        function deleteTransaction(id) {
            openConfirmModal('Hapus Transaksi?', 'Transaksi ini akan dihapus permanen dan saldo kas akan otomatis dihitung ulang.', () => {
                transactions = transactions.filter(t => t.id !== id);
                saveAllData(true);
                refreshAllUI();
                showToast('Transaksi dihapus.', 'info');
            });
        }

        function openReceiptViewer(txId) {
            const tx = transactions.find(t => t.id === txId);
            if (!tx || !tx.receiptImage) return;
            document.getElementById('receipt-viewer-title').textContent = tx.description;
            document.getElementById('receipt-viewer-subtitle').textContent = `${formatDateIndo(tx.date)} • ${getPosName(tx.posId)} (${formatRupiah(tx.amount)})`;
            document.getElementById('receipt-viewer-img').src = tx.receiptImage;
            document.getElementById('receipt-download-link').href = tx.receiptImage;
            const modal = document.getElementById('receipt-viewer-modal');
            modal.classList.remove('hidden');
            modal.classList.add('flex');
            lucide.createIcons();
        }

        function closeReceiptViewer() {
            const modal = document.getElementById('receipt-viewer-modal');
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }

        function copyWhatsAppReport() {
            const filtered = getFilteredTransactions();
            const summary = calculateSummary(filtered);
            const periodSelect = document.getElementById('filter-period');
            const periodText = periodSelect && periodSelect.selectedIndex >= 0
                ? periodSelect.options[periodSelect.selectedIndex].text
                : 'Semua Waktu';

            const bucketLines = Object.values(summary.buckets)
                .map(b => `• ${b.name}: *${formatRupiah(b.balance)}*`)
                .join('\n');

            const text = `*LAPORAN KAS RT.04 RW.09 CEPU*\nPeriode: ${periodText}\n\n*RINGKASAN SALDO:*\n- Total Pemasukan: ${formatRupiah(summary.totalIncome)}\n- Total Pengeluaran: ${formatRupiah(summary.totalExpense)}\n- *Saldo Akhir Kas: ${formatRupiah(summary.balance)}*\n\n*RINCIAN PER POS DANA:*\n${bucketLines}\n\n_Dicatat melalui KasRT Digital_`;

            const temp = document.createElement('textarea');
            temp.value = text;
            document.body.appendChild(temp);
            temp.select();
            document.execCommand('copy');
            document.body.removeChild(temp);
            showToast('Laporan WhatsApp berhasil disalin!', 'success');
        }

        function exportCSV() {
            const filtered = getFilteredTransactions();
            const headers = ['Tanggal', 'Jenis', 'Pos Dana', 'Keterangan', 'Nominal', 'Metode'];
            const rows = filtered.map(tx => [
                tx.date,
                tx.type === 'IN' ? 'Pemasukan' : 'Pengeluaran',
                tx.category === 'iuran' ? 'Iuran Warga' : getPosName(tx.posId),
                `"${(tx.description || '').replace(/"/g, '""')}"`,
                tx.amount,
                tx.method || '-'
            ]);
            const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `laporan-kas-rt04-${new Date().toISOString().slice(0, 10)}.csv`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('File CSV berhasil diunduh!', 'success');
        }

        // ==========================================
        // 11. FORM BUILDER & JSON BACKUP
        // ==========================================
        function renderBuilderTab() {
            const feeList = document.getElementById('builder-fee-items-list');
            if (feeList) {
                feeList.innerHTML = appConfig.feeItems.map(f => `
                    <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <input type="checkbox" ${f.active ? 'checked' : ''} onchange="toggleFeeItemActive('${f.id}')" class="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500">
                            <span class="text-xs sm:text-sm font-bold text-slate-800 truncate">${escapeHtml(f.name)}</span>
                        </div>
                        <div class="flex items-center gap-2">
                            <input type="number" min="0" step="500" value="${f.amount}" onchange="updateFeeItemAmount('${f.id}', this.value)" class="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-right bg-white">
                            ${!['kas_rt', 'konsumsi', 'sosial', 'jimpitan', 'sampah'].includes(f.id) ? `
                                <button type="button" onclick="deleteFeeItem('${f.id}')" class="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50">
                                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                                </button>
                            ` : ''}
                        </div>
                    </div>
                `).join('');
            }

            const cfList = document.getElementById('builder-custom-fields-list');
            if (cfList) {
                if (!appConfig.customFields || appConfig.customFields.length === 0) {
                    cfList.innerHTML = `<p class="text-xs text-slate-400">Belum ada field tambahan.</p>`;
                } else {
                    cfList.innerHTML = appConfig.customFields.map(cf => `
                        <div class="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50/70">
                            <div>
                                <p class="text-xs font-bold text-slate-800">${escapeHtml(cf.label)} <span class="text-[10px] text-slate-400">(${cf.type})</span></p>
                            </div>
                            <button type="button" onclick="deleteCustomField('${cf.id}')" class="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50">
                                <i data-lucide="trash-2" class="w-4 h-4"></i>
                            </button>
                        </div>
                    `).join('');
                }
            }
            lucide.createIcons();
        }

        function toggleFeeItemActive(id) {
            const item = appConfig.feeItems.find(f => f.id === id);
            if (item) {
                item.active = !item.active;
                saveAllData(true);
                refreshAllUI();
            }
        }

        function updateFeeItemAmount(id, newVal) {
            const item = appConfig.feeItems.find(f => f.id === id);
            if (item) {
                item.amount = Math.max(0, Number(newVal) || 0);
                saveAllData(true);
                refreshAllUI();
                showToast(`Nominal ${item.name} diperbarui!`, 'success');
            }
        }

        function handleAddFeeItem(e) {
            e.preventDefault();
            const name = document.getElementById('new-fee-name').value.trim();
            const amount = Number(document.getElementById('new-fee-amount').value) || 0;
            if (!name) return;

            appConfig.feeItems.push({
                id: generateId('pos'),
                name,
                amount,
                active: true,
                color: 'emerald'
            });
            document.getElementById('new-fee-name').value = '';
            document.getElementById('new-fee-amount').value = '';
            saveAllData(true);
            renderBuilderTab();
            refreshAllUI();
            showToast('Pos dana baru berhasil ditambahkan!', 'success');
        }

        function deleteFeeItem(id) {
            appConfig.feeItems = appConfig.feeItems.filter(f => f.id !== id);
            saveAllData(true);
            renderBuilderTab();
            refreshAllUI();
        }

        function handleAddCustomField(e) {
            e.preventDefault();
            const label = document.getElementById('new-field-label').value.trim();
            const type = document.getElementById('new-field-type').value;
            const placeholder = document.getElementById('new-field-placeholder').value.trim();
            const required = document.getElementById('new-field-required').checked;
            if (!label) return;

            appConfig.customFields.push({
                id: generateId('cf'),
                label,
                type,
                placeholder,
                required
            });
            document.getElementById('new-field-label').value = '';
            document.getElementById('new-field-placeholder').value = '';
            document.getElementById('new-field-required').checked = false;
            saveAllData(true);
            renderBuilderTab();
            showToast('Field tambahan dibuat!', 'success');
        }

        function deleteCustomField(id) {
            appConfig.customFields = appConfig.customFields.filter(cf => cf.id !== id);
            saveAllData(true);
            renderBuilderTab();
        }

        function exportBackupJSON() {
            const payload = {
                app: 'KasRT Digital RT.04 RW.09 CEPU',
                exportedAt: new Date().toISOString(),
                config: appConfig,
                transactions,
                residents
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `backup-kasrt-${new Date().toISOString().slice(0, 10)}.json`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('File backup JSON berhasil diunduh!', 'success');
        }

        function importBackupJSON(e) {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = function (ev) {
                try {
                    const parsed = JSON.parse(ev.target.result);
                    if (parsed.config) appConfig = parsed.config;
                    if (Array.isArray(parsed.transactions)) transactions = parsed.transactions;
                    if (Array.isArray(parsed.residents)) residents = parsed.residents;
                    saveAllData(true);
                    refreshAllUI();
                    renderBuilderTab();
                    showToast('Data berhasil dipulihkan dari file backup!', 'success');
                } catch (err) {
                    showToast('Format file backup JSON tidak valid!', 'error');
                }
            };
            reader.readAsText(file);
        }

        // ==========================================
        // 12. INITIALIZATION
        // ==========================================
        function refreshAllUI() {
            populatePeriodFilter();
            renderDashboard();
            renderWargaList();
            renderTransactions();
            lucide.createIcons();
        }

        function initApp() {
            loadAllLocalData();

            const todayStr = new Date().toISOString().slice(0, 10);
            ['iuran-date', 'jimpitan-date', 'lain-date', 'expense-date'].forEach(id => {
                const el = document.getElementById(id);
                if (el && !el.value) el.value = todayStr;
            });

            const sqlEl = document.getElementById('supabase-sql-snippet');
            if (sqlEl) sqlEl.textContent = SUPABASE_SETUP_SQL;

            const sbUrlEl = document.getElementById('supabase-url-input');
            if (sbUrlEl && !sbUrlEl.value) sbUrlEl.value = DEFAULT_SUPABASE_URL;

            // Authentication is handled by Supabase Auth; do not restore legacy demo sessions.
            localStorage.removeItem(STORAGE_KEYS.AUTH_SESSION);

            lucide.createIcons();
            initSupabaseDatabase(false);
        }

        window.addEventListener('load', initApp);
