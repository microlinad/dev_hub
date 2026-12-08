// =========================================================================
// КОНСТАНТЫ И НАСТРОЙКИ DEV_HUB (TEST_HUB)
// =========================================================================
const MASTER_PASSWORD = "hub2026";
const ADMIN_SECRET_KEY = "8859-B2W-4K9";
// Токен GitHub НЕ храним в коде (иначе GitHub блокирует коммит).
// При необходимости задайте его в браузере: localStorage.setItem('gh_token', '<токен>')
const GITHUB_TOKEN = (typeof localStorage !== 'undefined' && localStorage.getItem('gh_token')) || "";

// Главный репозиторий, где будет лежать база (впиши свой)
const MAIN_HUB_REPO = "ИМЯ_АВТОРА/ИМЯ_РЕПОЗИТОРИЯ";

// Работа с репозиториями
let CURRENT_PROJECT_REPO = "";
let allProjectReposList = ["Roma/dev-hub", "Vova/test-project"];

// Состояние сессии и чата
let localChatHistory = [];
let currentChannelId = 'main';
let queuedFiles = [];
let userIP = "127.0.0.1";
let activeSessionUser = "";
let SERVER_ONLINE = false;
let serverEvents = null;

const BANS_KEY = 'hub_banned_users';
const CHAT_KEY = 'hub_chat_history';
const CHANNELS_KEY = 'hub_channels';
const FRIENDS_KEY = 'hub_friends';
const MAX_FILE_SIZE = 3 * 1024 * 1024 * 1024; // 3 ГБ

// Лог для панели разработчика
let devLogs = [];

// =========================================================================
// ИНИЦИАЛИЗАЦИЯ ЛОКАЛЬНОЙ БАЗЫ
// =========================================================================
if (!localStorage.getItem('local_users_db')) {
    localStorage.setItem('local_users_db', JSON.stringify({ "Создатель": MASTER_PASSWORD }));
}
if (!localStorage.getItem('hub_spam_keywords')) {
    localStorage.setItem('hub_spam_keywords', JSON.stringify(["спам", "spam", "реклама", "купи", "взлом"]));
}

// =========================================================================
// УТИЛИТЫ
// =========================================================================
function nowTime() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function currentDisplayName() {
    return activeSessionUser === ADMIN_SECRET_KEY ? "Создатель" : (activeSessionUser || "Гость");
}

function generateMessageId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function formatSize(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0, n = bytes;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(1)) + ' ' + units[i];
}

function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

function devLog(msg, level) {
    const time = new Date().toLocaleTimeString();
    devLogs.push({ time, msg, level: level || 'info' });
    if (devLogs.length > 300) devLogs.shift();
    const box = document.getElementById('devLog');
    if (box && box.offsetParent !== null) renderDevLogs();
    console.log('[dev_hub]', msg);
}

// =========================================================================
// ИНДЕКСИРОВАННАЯ БАЗА ДЛЯ ФАЙЛОВ (Обновление №2)
// =========================================================================
let dbPromise = null;

function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('dev_hub_db', 1);
        req.onupgradeneeded = e => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        };
        req.onsuccess = e => resolve(e.target.result);
        req.onerror = () => reject(req.error);
    });
    return dbPromise;
}

function idbPut(key, val) {
    return openDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    }));
}

function idbGet(key) {
    return openDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readonly');
        const req = tx.objectStore('files').get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    }));
}

function idbDel(key) {
    return openDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    }));
}

function idbClear() {
    return openDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    }));
}

async function saveFile(id, file) {
    const buffer = await file.arrayBuffer();
    try {
        await idbPut(id, { name: file.name, mime: file.type, size: file.size, buffer });
        return;
    } catch (e) {
        // Резервный вариант — localStorage (только небольшие файлы)
    }
    const dataUrl = await fileToDataURL(file);
    try {
        localStorage.setItem('hub_file_' + id, dataUrl);
    } catch (err) {
        throw new Error('Файл слишком большой для локального хранилища');
    }
}

async function getFileBlob(meta) {
    if (meta.data) {
        try { const resp = await fetch(meta.data); return await resp.blob(); } catch (e) { /* ignore */ }
    }
    try {
        const rec = await idbGet(meta.id);
        if (rec && rec.buffer) return new Blob([rec.buffer], { type: rec.mime || meta.mime || '' });
    } catch (e) { /* ignore */ }
    const dataUrl = localStorage.getItem('hub_file_' + meta.id);
    if (dataUrl) {
        const resp = await fetch(dataUrl);
        return resp.blob();
    }
    return null;
}

async function downloadFile(id, name, mime, dataUrl, serverId) {
    let blob = await getFileBlob({ id, name, mime, data: dataUrl });
    if (!blob && serverId) {
        try {
            const r = await fetch('/api/file/' + encodeURIComponent(serverId));
            if (r.ok) blob = await r.blob();
        } catch (e) { /* ignore */ }
    }
    if (!blob) return alert('Файл недоступен (возможно, хранилище было очищено).');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    devLog('Скачивание файла: ' + name);
}

async function uploadFileToServer(file, id) {
    const qs = '?id=' + encodeURIComponent(id) +
        '&name=' + encodeURIComponent(file.name || 'file') +
        '&mime=' + encodeURIComponent(file.type || 'application/octet-stream');
    const r = await fetch('/api/upload' + qs, { method: 'POST', body: file });
    if (!r.ok) throw new Error('upload status ' + r.status);
    return await r.json();
}

// =========================================================================
// СОХРАНЕНИЕ / ВОССТАНОВЛЕНИЕ ЧАТА
// =========================================================================
function chatStorageKey(id) {
    return 'hub_chat_' + id;
}

function saveChat() {
    try {
        localStorage.setItem(chatStorageKey(currentChannelId), JSON.stringify(localChatHistory));
    } catch (e) {
        devLog('Не удалось сохранить чат: ' + e.message, 'warn');
    }
}

function loadChat() {
    try {
        let raw = JSON.parse(localStorage.getItem(chatStorageKey(currentChannelId)) || "null");
        if (!Array.isArray(raw) && currentChannelId === 'main') {
            // Переносим старую общую историю в основной канал
            const legacy = localStorage.getItem(CHAT_KEY);
            if (legacy) raw = JSON.parse(legacy);
        }
        if (!Array.isArray(raw)) raw = [];
        localChatHistory = raw.filter(m => m && typeof m === 'object' && m.id);
    } catch (e) {
        localChatHistory = [];
    }
}

// =========================================================================
// КАНАЛЫ (ЧАТЫ / ГРУППЫ) И ДРУЗЬЯ
// =========================================================================
function loadChannels() {
    let ch = null;
    try { ch = JSON.parse(localStorage.getItem(CHANNELS_KEY) || 'null'); } catch (e) { ch = null; }
    if (!ch || typeof ch !== 'object' || Array.isArray(ch)) {
        ch = { 'main': { id: 'main', name: 'Общий чат', type: 'group', createdAt: Date.now() } };
        localStorage.setItem(CHANNELS_KEY, JSON.stringify(ch));
    }
    if (!ch['main']) {
        ch['main'] = { id: 'main', name: 'Общий чат', type: 'group', createdAt: Date.now() };
        localStorage.setItem(CHANNELS_KEY, JSON.stringify(ch));
    }
    return ch;
}

function saveChannels(channels) {
    localStorage.setItem(CHANNELS_KEY, JSON.stringify(channels));
}

function loadFriends() {
    try {
        const f = JSON.parse(localStorage.getItem(FRIENDS_KEY) || '[]');
        return Array.isArray(f) ? f : [];
    } catch (e) { return []; }
}

function saveFriends(f) {
    localStorage.setItem(FRIENDS_KEY, JSON.stringify(f));
}

function updateChannelLabel() {
    const el = document.getElementById('currentChannelLabel');
    if (!el) return;
    const ch = loadChannels()[currentChannelId];
    el.innerText = ch ? ch.name : 'Чат';
}

function switchChannel(id) {
    const channels = loadChannels();
    if (!channels[id]) return false;
    saveChat();
    currentChannelId = id;
    localStorage.setItem('hub_current_channel', id);
    loadChat();
    updateChannelLabel();
    updateChatUI();
    if (SERVER_ONLINE) { connectServerEvents(); mergeServerHistory(); }
    return true;
}

function createChannel() {
    const nameInput = document.getElementById('newChannelName');
    const typeInput = document.getElementById('newChannelType');
    const name = (nameInput.value || '').trim();
    const type = (typeInput && typeInput.value === 'chat') ? 'chat' : 'group';
    if (!name) return alert('Введите название чата или группы.');
    const id = (type === 'group' ? 'grp-' : 'chat-') + Math.random().toString(36).slice(2, 8);
    const channels = loadChannels();
    channels[id] = { id: id, name: name, type: type, createdAt: Date.now() };
    saveChannels(channels);
    if (SERVER_ONLINE) {
        fetch('/api/channels', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: id, name: name, type: type })
        }).catch(function () {});
    }
    nameInput.value = '';
    renderChannels();
    switchChannel(id);
    devLog((type === 'group' ? 'Создана группа: ' : 'Создан чат: ') + name + ' (' + id + ')');
    alert('✅ Готово! ID для приглашения:\n' + id);
}

async function joinChannelById() {
    const input = document.getElementById('joinChannelId');
    const id = (input.value || '').trim();
    if (!id) return alert('Введите ID чата.');

    if (SERVER_ONLINE) {
        try {
            const r = await fetch('/api/channels/join', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: id })
            });
            if (r.ok) {
                const ch = await r.json();
                const channels = loadChannels();
                channels[ch.id] = ch;
                saveChannels(channels);
                switchChannel(ch.id);
                input.value = '';
                renderChannels();
                closeChannelsModal();
                devLog('Вход в чат по ID (сервер): ' + id);
                return;
            }
            if (r.status === 404) {
                return alert('❌ Чат с таким ID не найден на сервере.');
            }
        } catch (e) {}
    }

    const channels = loadChannels();
    if (!channels[id]) {
        return alert('❌ Чат с таким ID не найден.\n\nБез сервера вход по ID работает только для чатов, созданных в этом браузере.');
    }
    switchChannel(id);
    input.value = '';
    renderChannels();
    closeChannelsModal();
    devLog('Вход в чат по ID: ' + id);
}

function addFriend() {
    const input = document.getElementById('newFriendName');
    const name = (input.value || '').trim();
    if (!name) return alert('Введите ник друга.');
    const friends = loadFriends();
    if (friends.includes(name)) return alert('Этот друг уже в списке.');
    friends.push(name);
    saveFriends(friends);
    input.value = '';
    renderFriends();
    devLog('Добавлен друг: ' + name);
}

function removeFriend(name) {
    saveFriends(loadFriends().filter(f => f !== name));
    renderFriends();
}

function renderChannels() {
    const box = document.getElementById('channelsList');
    if (!box) return;
    const channels = loadChannels();
    box.innerHTML = '';
    Object.values(channels).forEach(ch => {
        const row = document.createElement('div');
        row.className = 'channel-row' + (ch.id === currentChannelId ? ' active' : '');

        const info = document.createElement('div');
        info.className = 'channel-info';
        const nm = document.createElement('span');
        nm.className = 'channel-name';
        nm.innerText = (ch.type === 'group' ? '👥 ' : '💬 ') + ch.name;
        const idEl = document.createElement('span');
        idEl.className = 'channel-id';
        idEl.innerText = ch.id;
        info.appendChild(nm);
        info.appendChild(idEl);

        const btn = document.createElement('button');
        btn.className = 'channel-open';
        btn.innerText = ch.id === currentChannelId ? 'Текущий' : 'Открыть';
        btn.disabled = (ch.id === currentChannelId);
        btn.onclick = function () {
            switchChannel(ch.id);
            renderChannels();
            closeChannelsModal();
        };

        row.appendChild(info);
        row.appendChild(btn);
        box.appendChild(row);
    });
}

function renderFriends() {
    const box = document.getElementById('friendsList');
    if (!box) return;
    const friends = loadFriends();
    box.innerHTML = '';
    if (!friends.length) {
        const empty = document.createElement('div');
        empty.className = 'friends-empty';
        empty.innerText = 'Пока нет друзей';
        box.appendChild(empty);
        return;
    }
    friends.forEach(name => {
        const row = document.createElement('div');
        row.className = 'friend-row';
        const nm = document.createElement('span');
        nm.className = 'friend-name';
        nm.innerText = '👤 ' + name;
        const btn = document.createElement('button');
        btn.className = 'friend-remove';
        btn.innerText = '✕';
        btn.title = 'Удалить из друзей';
        btn.onclick = function () { removeFriend(name); };
        row.appendChild(nm);
        row.appendChild(btn);
        box.appendChild(row);
    });
}

function openChannelsModal() {
    const modal = document.getElementById('channelsModal');
    if (!modal) return;
    modal.style.display = 'flex';
    renderChannels();
    renderFriends();
    updateServerStatus();
    const me = document.getElementById('myUserId');
    if (me) me.innerText = activeSessionUser || 'гость';
}

function closeChannelsModal() {
    const modal = document.getElementById('channelsModal');
    if (modal) modal.style.display = 'none';
}

// =========================================================================
// СИНХРОНИЗАЦИЯ С СЕРВЕРОМ (если сайт открыт с сервера dev_hub_server)
// На GitHub Pages / локальном файле сервера нет — работает автономно.
// =========================================================================
function updateServerStatus() {
    const el = document.getElementById('serverStatus');
    if (!el) return;
    if (SERVER_ONLINE) {
        el.innerText = 'онлайн';
        el.style.color = '#4be3c8';
    } else {
        el.innerText = 'офлайн (локальный режим)';
        el.style.color = '#a1a1aa';
    }
}

function serverSendMessage(msg) {
    if (!SERVER_ONLINE || !msg || !msg.id) return;
    fetch('/api/send?channel=' + encodeURIComponent(currentChannelId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg)
    }).catch(function () {});
}

function handleIncomingMessage(msg) {
    if (!msg || !msg.id) return;
    if (localChatHistory.some(function (m) { return m.id === msg.id; })) return;
    localChatHistory.push(msg);
    saveChat();
    updateChatUI();
}

function connectServerEvents() {
    if (!SERVER_ONLINE) return;
    if (serverEvents) { try { serverEvents.close(); } catch (e) {} serverEvents = null; }
    try {
        serverEvents = new EventSource('/api/events?channel=' + encodeURIComponent(currentChannelId));
        serverEvents.onmessage = function (e) {
            try {
                const data = JSON.parse(e.data);
                if (data && data.type === 'message') handleIncomingMessage(data.msg);
            } catch (err) {}
        };
    } catch (e) {
        SERVER_ONLINE = false;
        updateServerStatus();
    }
}

async function mergeServerHistory() {
    if (!SERVER_ONLINE) return;
    try {
        const r = await fetch('/api/history?channel=' + encodeURIComponent(currentChannelId), { cache: 'no-store' });
        if (!r.ok) return;
        const arr = await r.json();
        if (!Array.isArray(arr)) return;
        let changed = false;
        arr.forEach(function (m) {
            if (m && m.id && !localChatHistory.some(function (x) { return x.id === m.id; })) {
                localChatHistory.push(m);
                changed = true;
            }
        });
        if (changed) { saveChat(); updateChatUI(); }
    } catch (e) {}
}

async function loadServerChannels() {
    try {
        const r = await fetch('/api/channels', { cache: 'no-store' });
        if (!r.ok) return;
        const list = await r.json();
        if (!Array.isArray(list)) return;
        const channels = loadChannels();
        let changed = false;
        list.forEach(function (c) {
            if (c && c.id && !channels[c.id]) { channels[c.id] = c; changed = true; }
        });
        if (changed) {
            saveChannels(channels);
            const modal = document.getElementById('channelsModal');
            if (modal && modal.style.display === 'flex') renderChannels();
        }
    } catch (e) {}
}

async function initServerSync() {
    try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        if (!r.ok) throw new Error('no server');
        const d = await r.json();
        if (!d || !d.ok) throw new Error('bad health');
        SERVER_ONLINE = true;
        updateServerStatus();
        await loadServerChannels();
        await mergeServerHistory();
        connectServerEvents();
        devLog('Синхронизация с сервером включена');
    } catch (e) {
        SERVER_ONLINE = false;
        updateServerStatus();
    }
}

// =========================================================================
// ХЕЛПЕРЫ ДЛЯ БАНОВ
// =========================================================================
function loadBans() {
    try {
        const raw = JSON.parse(localStorage.getItem(BANS_KEY) || "[]");
        return raw.map(b => (typeof b === 'string') ? { name: b, until: 0 } : b);
    } catch (e) {
        return [];
    }
}

function saveBans(bans) {
    localStorage.setItem(BANS_KEY, JSON.stringify(bans));
}

function isBanned(name) {
    if (!name || name === ADMIN_SECRET_KEY || name === "Создатель") return false;
    const now = Date.now();
    return loadBans().some(b => b.name === name && (b.until === 0 || b.until > now));
}

function addBan(name, until) {
    const bans = loadBans();
    const existing = bans.find(b => b.name === name);
    if (existing) existing.until = until;
    else bans.push({ name, until });
    saveBans(bans);
}

function removeBan(name) {
    saveBans(loadBans().filter(b => b.name !== name));
}

function formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(total / 86400);
    const h = Math.floor((total % 86400) / 3600);
    const m = Math.floor((total % 3600) / 60);
    const parts = [];
    if (d) parts.push(d + "д");
    if (h) parts.push(h + "ч");
    if (m) parts.push(m + "м");
    return parts.join(" ") || (total + "с");
}

// =========================================================================
// БОКОВОЕ МЕНЮ И РАЗДЕЛЫ
// =========================================================================
function toggleRutubeMenu() {
    document.getElementById('rutubeMenu').classList.toggle('open');
}

function openSection(name) {
    const viewer = document.getElementById('fileViewer');
    if (!viewer) return;
    if (name === 'news') {
        viewer.innerHTML = "<b>📢 Новости проекта</b><br><br>Обновление №2: файлы и репозитории в чате.<br>Обновление №3: инструменты разработчика.<br>Обновление №4: вход по лицу (локально).";
    } else if (name === 'repos') {
        renderRepositoriesMenu();
    } else if (name === 'users') {
        viewer.innerHTML = "<b>👥 Пользователи</b><br><br>Раздел управления пользователями откроется позже.";
    } else if (name === 'settings') {
        openAccountSettings();
    }
}

// =========================================================================
// ПОЛЬЗОВАТЕЛЬСКОЕ СОГЛАШЕНИЕ
// =========================================================================
function openTerms() {
    const modal = document.getElementById('termsModal');
    if (modal) modal.classList.add('open');
}

function closeTerms() {
    const modal = document.getElementById('termsModal');
    if (modal) modal.classList.remove('open');
}

function acceptTerms() {
    localStorage.setItem('hub_terms_accepted', String(Date.now()));
    ['masterTermsCheck', 'regTermsCheck'].forEach(id => {
        const c = document.getElementById(id);
        if (c) c.checked = true;
    });
    closeTerms();
    devLog('Пользователь принял соглашение');
}

// =========================================================================
// НАСТРОЙКИ АККАУНТА
// =========================================================================
function openAccountSettings() {
    if (!activeSessionUser) return alert('Сначала войдите в аккаунт.');
    const modal = document.getElementById('accountModal');
    const label = document.getElementById('accountUserLabel');
    const out = document.getElementById('accOutput');
    if (out) out.innerText = '';

    const isAdmin = activeSessionUser === ADMIN_SECRET_KEY;
    if (label) label.innerText = '👤 Аккаунт: ' + (isAdmin ? 'Создатель (админ)' : activeSessionUser);

    // Для админа смена пароля недоступна (вход по ключу)
    const passBlock = document.getElementById('accPassBlock');
    if (passBlock) passBlock.style.display = isAdmin ? 'none' : 'block';

    // Статус данных лица
    const faceInfo = document.getElementById('accFaceInfo');
    if (faceInfo) {
        const has = localStorage.getItem('face_desc_' + activeSessionUser);
        faceInfo.innerText = has
            ? '😊 Данные лица сохранены локально в этом браузере.'
            : '😐 Данные лица для этого аккаунта не сохранены.';
    }

    if (modal) modal.classList.add('open');
    devLog('Открыты настройки аккаунта');
}

function closeAccountSettings() {
    const modal = document.getElementById('accountModal');
    if (modal) modal.classList.remove('open');
}

function changeAccountPassword() {
    if (activeSessionUser === ADMIN_SECRET_KEY) return alert('Администратор входит по секретному ключу.');
    const oldPass = document.getElementById('accOldPass').value;
    const newPass = document.getElementById('accNewPass').value.trim();
    const out = document.getElementById('accOutput');
    const saved = localStorage.getItem('usr_' + activeSessionUser);

    if (!saved) return alert('Смена пароля доступна только для локальных аккаунтов.');
    if (oldPass !== saved) return alert('❌ Текущий пароль неверный!');
    if (!newPass) return alert('⚠️ Введите новый пароль!');

    localStorage.setItem('usr_' + activeSessionUser, newPass);
    document.getElementById('accOldPass').value = '';
    document.getElementById('accNewPass').value = '';
    if (out) out.innerText = '✅ Пароль успешно изменён.';
    devLog('Пароль изменён: ' + activeSessionUser);
}

async function deleteFaceData() {
    if (!activeSessionUser) return;
    if (!confirm('Удалить данные лица для этого аккаунта из этого браузера?')) return;
    localStorage.removeItem('face_desc_' + activeSessionUser);
    const faceInfo = document.getElementById('accFaceInfo');
    if (faceInfo) faceInfo.innerText = '🗑 Данные лица удалены.';
    devLog('Удалены данные лица: ' + activeSessionUser);
}

function reRecordFace() {
    if (!activeSessionUser) return;
    closeAccountSettings();
    window.faceTargetUser = (activeSessionUser === ADMIN_SECRET_KEY) ? '' : activeSessionUser;
    if (typeof openFaceModal === 'function') openFaceModal();
}

function logoutUser() {
    localStorage.removeItem('remembered_chat_user');
    activeSessionUser = '';
    closeAccountSettings();
    const main = document.getElementById('mainHub');
    if (main) main.style.display = 'none';
    const ban = document.getElementById('banScreen');
    if (ban) ban.style.display = 'none';
    const master = document.getElementById('masterAuthScreen');
    if (master) master.style.display = 'flex';
    const _sb = document.getElementById('rutubeMenu');
    if (_sb) _sb.style.display = 'none';
    devLog('Выход из аккаунта');
}

// =========================================================================
// АВТОРИЗАЦИЯ
// =========================================================================
function verifyMasterPassword() {
    const input = document.getElementById('masterPassInput').value;
    const terms = document.getElementById('masterTermsCheck');
    if (terms && !terms.checked) return alert('⚠️ Примите пользовательское соглашение, чтобы продолжить.');
    if (input === MASTER_PASSWORD) {
        document.getElementById('masterAuthScreen').style.display = 'none';
        document.getElementById('userAuthScreen').style.display = 'flex';
    } else {
        alert('❌ Неверный общий мастер-пароль!');
    }
}

function toggleAuthForms(showRegister) {
    document.getElementById('loginForm').style.display = showRegister ? 'none' : 'block';
    document.getElementById('registerForm').style.display = showRegister ? 'block' : 'none';
}

async function registerUser() {
    const user = document.getElementById('regUsername').value.trim();
    const pass = document.getElementById('regPassword').value.trim();
    const terms = document.getElementById('regTermsCheck');
    if (!user || !pass) return alert('⚠️ Заполните все поля!');
    if (terms && !terms.checked) return alert('⚠️ Примите пользовательское соглашение!');
    if (user === ADMIN_SECRET_KEY || user === "Создатель") return alert('❌ Этот ник зарезервирован!');

    try {
        const r = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: user, pass: pass })
        });
        if (r.status === 409) return alert('❌ Имя уже занято!');
        if (r.ok) {
            SERVER_ONLINE = true;
            devLog('Зарегистрирован аккаунт (сервер): ' + user);
            alert('✅ Аккаунт создан! Войдите.');
            toggleAuthForms(false);
            return;
        }
    } catch (e) { /* сервер недоступен — сохраняем локально */ }

    if (localStorage.getItem('usr_' + user)) return alert('❌ Имя уже занято!');
    localStorage.setItem('usr_' + user, pass);
    devLog('Зарегистрирован аккаунт (локально): ' + user);
    alert('✅ Аккаунт создан! Войдите.');
    toggleAuthForms(false);
}

async function loginUser() {
    const user = document.getElementById('loginUsername').value.trim();
    const pass = document.getElementById('loginPassword').value.trim();

    if (user === ADMIN_SECRET_KEY) {
        activeSessionUser = user;
        localStorage.setItem('remembered_chat_user', user);
        activateInterface(user);
        devLog('Вход администратора');
        return;
    }

    try {
        const r = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: user, pass: pass })
        });
        if (r.ok) {
            SERVER_ONLINE = true;
            activeSessionUser = user;
            localStorage.setItem('remembered_chat_user', user);
            localStorage.setItem('usr_' + user, pass);
            activateInterface(user);
            devLog('Вход по паролю (сервер): ' + user);
            return;
        }
        if (r.status === 401) return alert('❌ Неверный логин или пароль!');
    } catch (e) { /* сервер недоступен — проверяем локально */ }

    const savedPass = localStorage.getItem('usr_' + user);
    if (savedPass && savedPass === pass) {
        activeSessionUser = user;
        localStorage.setItem('remembered_chat_user', user);
        activateInterface(user);
        devLog('Вход по паролю (локально): ' + user);
    } else {
        alert('❌ Неверный логин или пароль!');
    }
}

function autoLoginIfRemembered() {
    const savedUser = localStorage.getItem('remembered_chat_user');
    if (savedUser) {
        activeSessionUser = savedUser;
        activateInterface(savedUser);
    }
}

function activateInterface(user) {
    if (isBanned(user) || isBanned(userIP)) {
        document.getElementById('banScreen').style.display = 'flex';
        return;
    }

    document.getElementById('masterAuthScreen').style.display = 'none';
    document.getElementById('userAuthScreen').style.display = 'none';
    document.getElementById('mainHub').style.display = 'flex';
    const _sb = document.getElementById('rutubeMenu');
    if (_sb) _sb.style.display = 'flex';

    const isAdmin = (user === ADMIN_SECRET_KEY);
    document.getElementById('currentUserLabel').innerText = isAdmin ? "Создатель" : user;
    document.getElementById('creatorPanel').style.display = isAdmin ? 'flex' : 'none';
    document.getElementById('chatBox').classList.toggle('admin-mode-active', isAdmin);

    if (isAdmin) updateBanUserSelect();
    if (!CURRENT_PROJECT_REPO) CURRENT_PROJECT_REPO = allProjectReposList[0] || "";

    checkBanStatus();
    updateChatUI();
    renderQueuedFiles();
}

function checkBanStatus() {
    const banScreen = document.getElementById('banScreen');
    if (!banScreen) return;
    if (activeSessionUser === ADMIN_SECRET_KEY) {
        banScreen.style.display = 'none';
        return;
    }
    banScreen.style.display = (isBanned(activeSessionUser) || isBanned(userIP)) ? 'flex' : 'none';
}

// Точка входа для входа по лицу (вызывается из face.js)
window.faceLoginSuccess = function (user) {
    activeSessionUser = user;
    localStorage.setItem('remembered_chat_user', user);
    activateInterface(user);
    devLog('Вход по лицу: ' + user);
};

// =========================================================================
// ОПРЕДЕЛЕНИЕ IP
// =========================================================================
function loadUserIPAndCheckBan() {
    fetch('https://api.ipify.org?format=json')
        .then(res => { if (!res.ok) throw new Error(); return res.json(); })
        .then(data => { userIP = data.ip; checkBanStatus(); })
        .catch(() => { userIP = "127.0.0.1"; checkBanStatus(); });
}

// =========================================================================
// УПРАВЛЕНИЕ РЕПОЗИТОРИЯМИ
// =========================================================================
function renderRepositoriesMenu() {
    const viewer = document.getElementById('fileViewer');
    if (!viewer) return;
    viewer.innerHTML = "<b>📁 Список всех репозиториев проекта:</b><br><br>";

    allProjectReposList.forEach(repo => {
        const activeMark = (repo === CURRENT_PROJECT_REPO) ? "🟢 (Активен) " : "⚫ ";
        viewer.innerHTML += `${activeMark}<a href="#" onclick="selectActiveRepo('${repo}')">${repo}</a><br>`;
    });

    viewer.innerHTML += `<br><input type="text" id="newRepoInput" placeholder="Добавить репозиторий (Автор/Имя)..." style="margin-bottom:5px;">`;
    viewer.innerHTML += `<button onclick="addNewRepositoryToProject()" style="padding:5px; font-size:0.8rem;">➕ Создать/Добавить</button>`;
}

function selectActiveRepo(repoName) {
    CURRENT_PROJECT_REPO = repoName;
    alert(`Вы переключились на работу с репозиторием: ${repoName}`);
    renderRepositoriesMenu();
}

function addNewRepositoryToProject() {
    const input = document.getElementById('newRepoInput');
    const val = input.value.trim();
    if (!val) return alert("Введите путь репозитория!");
    if (allProjectReposList.includes(val)) return alert("Уже есть в списке!");

    allProjectReposList.push(val);
    CURRENT_PROJECT_REPO = val;
    alert(`✅ Добавлен новый репозиторий: ${val}`);
    renderRepositoriesMenu();
}

// =========================================================================
// ЧАТ: МОДЕЛЬ СООБЩЕНИЙ
// =========================================================================
function pushMessage(opts) {
    const msg = {
        id: opts.id || generateMessageId(),
        time: nowTime(),
        name: opts.name !== undefined ? opts.name : currentDisplayName(),
        text: opts.text || '',
        files: opts.files || [],
        code: opts.code || '',
        lang: opts.lang || '',
        system: !!opts.system
    };
    localChatHistory.push(msg);
    saveChat();
    updateChatUI();
    if (SERVER_ONLINE) serverSendMessage(msg);
    return msg;
}

function checkSpamBlock(msgText) {
    if (activeSessionUser === ADMIN_SECRET_KEY) return false;
    const spamWords = JSON.parse(localStorage.getItem('hub_spam_keywords') || "[]");
    const hasSpam = spamWords.some(w => w && msgText.toLowerCase().includes(w));
    if (!hasSpam) return false;

    const warnKey = 'warn_' + activeSessionUser;
    if (!localStorage.getItem(warnKey)) {
        localStorage.setItem(warnKey, "true");
        alert(`⚠️ ВНИМАНИЕ, ${activeSessionUser}!\nВы использовали запрещённое слово (спам-фильтр).\nПри повторном нарушении вы будете автоматически заблокированы!`);
        return true;
    }
    addBan(activeSessionUser, 0);
    addBan(userIP, 0);
    document.getElementById('banScreen').style.display = 'flex';
    devLog('Автобан за повторный спам: ' + activeSessionUser, 'warn');
    return true;
}

async function sendChatMessage() {
    const msgInput = document.getElementById('msgInput');
    const msgText = msgInput.value.trim();

    if (!msgText && queuedFiles.length === 0) return;

    if (activeSessionUser !== ADMIN_SECRET_KEY && (isBanned(activeSessionUser) || isBanned(userIP))) {
        document.getElementById('banScreen').style.display = 'flex';
        return;
    }

    if (msgText && checkSpamBlock(msgText)) {
        msgInput.value = "";
        return;
    }

    // Сохраняем прикреплённые файлы (можно несколько; каждый до 3 ГБ)
    const files = queuedFiles.slice();
    const fileMetas = [];
    for (const f of files) {
        if (f.size > MAX_FILE_SIZE) {
            alert('Файл больше 3 ГБ и пропущен: ' + f.name);
            continue;
        }
        const id = generateMessageId();
        const meta = { id, name: f.name, size: f.size, mime: f.type };
        if (SERVER_ONLINE) {
            try {
                const up = await uploadFileToServer(f, id);
                if (up && up.ok) meta.serverId = up.id;
            } catch (e) {
                devLog('Не удалось загрузить файл на сервер: ' + f.name, 'warn');
            }
        }
        // локально храним только файлы до 50 МБ, чтобы не исчерпать квоту
        if (f.size <= 50 * 1024 * 1024) {
            try { await saveFile(id, f); } catch (e) { /* игнорируем квоту */ }
        }
        // встраиваем данные только для мелких файлов, если сервер недоступен
        if (!meta.serverId && f.size <= 3 * 1024 * 1024) {
            try { meta.data = await fileToDataURL(f); } catch (e) {}
        }
        fileMetas.push(meta);
    }
    queuedFiles = [];
    renderQueuedFiles();

    pushMessage({ text: msgText, files: fileMetas });
    msgInput.value = "";
    devLog('Отправлено сообщение' + (msgText ? ' (текст)' : '') + (fileMetas.length ? ', файлов: ' + fileMetas.length : ''));
}

// =========================================================================
// ЧАТ: ПРИКРЕПЛЕНИЕ ФАЙЛОВ (Обновление №2)
// =========================================================================
function onFilesPicked(event) {
    const files = Array.from(event.target.files || []);
    let added = 0;
    files.forEach(f => {
        if (f.size > MAX_FILE_SIZE) {
            alert('Файл больше 3 ГБ и пропущен: ' + f.name);
            return;
        }
        queuedFiles.push(f);
        added++;
    });
    event.target.value = '';
    renderQueuedFiles();
    if (added) devLog('В очередь добавлено файлов: ' + added);
}

function renderQueuedFiles() {
    const box = document.getElementById('queuedFiles');
    if (!box) return;
    box.innerHTML = '';
    queuedFiles.forEach((f, i) => {
        const chip = document.createElement('div');
        chip.className = 'file-chip';
        const nm = document.createElement('span');
        nm.innerText = f.name + ' (' + formatSize(f.size) + ')';
        const x = document.createElement('button');
        x.className = 'file-chip-x';
        x.innerText = '✕';
        x.onclick = () => { queuedFiles.splice(i, 1); renderQueuedFiles(); };
        chip.appendChild(nm);
        chip.appendChild(x);
        box.appendChild(chip);
    });
}

// =========================================================================
// КАРТОЧКИ РЕПОЗИТОРИЕВ GITHUB / GITLAB
// =========================================================================
const repoMetaCache = {};

function extractRepoUrls(text) {
    const re = /https?:\/\/(?:www\.)?(github|gitlab)\.com\/[^\s)]+/gi;
    const found = text.match(re) || [];
    return [...new Set(found)];
}

function fetchRepoMeta(url) {
    if (repoMetaCache[url]) return Promise.resolve(repoMetaCache[url]);
    const m = url.match(/https?:\/\/(?:www\.)?(github|gitlab)\.com\/([^\/\s]+)\/([^\/\s?#]+)/i);
    if (!m) return Promise.resolve(null);
    const host = m[1].toLowerCase();
    const owner = m[2];
    const name = m[3].replace(/\.git$/, '');

    let p;
    if (host === 'github') {
        p = fetch(`https://api.github.com/repos/${owner}/${name}`)
            .then(r => { if (!r.ok) throw new Error(); return r.json(); })
            .then(d => ({ title: d.full_name, desc: d.description, lang: d.language, stars: d.stargazers_count }));
    } else {
        p = fetch(`https://gitlab.com/api/v4/projects/${encodeURIComponent(owner + '/' + name)}`)
            .then(r => { if (!r.ok) throw new Error(); return r.json(); })
            .then(d => ({ title: d.path_with_namespace, desc: d.description, lang: d.default_branch, stars: d.star_count }));
    }
    return p.then(meta => { repoMetaCache[url] = meta; return meta; });
}

function buildRepoCard(url) {
    const card = document.createElement('div');
    card.className = 'repo-card';
    card.innerHTML = `<div class="repo-card-loading">🔗 ${url}</div>`;

    fetchRepoMeta(url)
        .then(meta => {
            if (!meta) throw new Error();
            card.innerHTML = '';
            const title = document.createElement('a');
            title.className = 'repo-card-title';
            title.href = url;
            title.target = '_blank';
            title.innerText = meta.title || url;

            const desc = document.createElement('div');
            desc.className = 'repo-card-desc';
            desc.innerText = meta.desc || 'Без описания';

            const info = document.createElement('div');
            info.className = 'repo-card-info';
            info.innerText = (meta.lang ? '💻 ' + meta.lang + '   ' : '') + (meta.stars != null ? '⭐ ' + meta.stars : '');

            card.appendChild(title);
            card.appendChild(desc);
            card.appendChild(info);
        })
        .catch(() => {
            card.innerHTML = '';
            const a = document.createElement('a');
            a.className = 'repo-card-title';
            a.href = url;
            a.target = '_blank';
            a.innerText = '🔗 ' + url;
            card.appendChild(a);
        });

    return card;
}

// =========================================================================
// КОД: БЛОК С ПОДСВЕТКОЙ И КОПИРОВАНИЕМ (Обновление №3)
// =========================================================================
function buildCodeBlock(code, lang) {
    const block = document.createElement('div');
    block.className = 'code-block';

    const head = document.createElement('div');
    head.className = 'code-head';

    const langLabel = document.createElement('span');
    langLabel.className = 'code-lang';
    langLabel.innerText = (lang || 'code');

    const copy = document.createElement('button');
    copy.className = 'code-copy';
    copy.innerText = 'Скопировать';
    copy.onclick = () => {
        navigator.clipboard.writeText(code)
            .then(() => { copy.innerText = 'Скопировано!'; setTimeout(() => copy.innerText = 'Скопировать', 1200); })
            .catch(() => alert('Не удалось скопировать код'));
    };

    head.appendChild(langLabel);
    head.appendChild(copy);

    const pre = document.createElement('pre');
    pre.className = 'code-pre';
    const codeEl = document.createElement('code');
    codeEl.className = 'language-' + (lang || 'none');
    codeEl.textContent = code;
    pre.appendChild(codeEl);

    block.appendChild(head);
    block.appendChild(pre);

    if (window.Prism && Prism.highlightElement) {
        try { Prism.highlightElement(codeEl); } catch (e) { /* ignore */ }
    }
    return block;
}

function openDevTab(name) {
    document.querySelectorAll('.dev-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.dev-view').forEach(v => v.classList.toggle('active', v.dataset.view === name));
    if (name === 'console') renderDevLogs();
    if (name === 'tools') updateStorageInfo();
}

function toggleDevPanel() {
    const panel = document.getElementById('devPanel');
    if (!panel) return;
    panel.classList.toggle('open');
    if (panel.classList.contains('open')) renderDevLogs();
}

function sendCodeFromComposer() {
    const ta = document.getElementById('devCodeInput');
    const lang = document.getElementById('devCodeLang').value;
    const code = ta.value;
    if (!code.trim()) return alert('Введите фрагмент кода!');
    pushMessage({ code: code, lang: lang, text: '' });
    devLog('Отправлен фрагмент кода (' + lang + ')');
    ta.value = '';
}

function copyComposerCode() {
    const code = document.getElementById('devCodeInput').value;
    if (!code) return;
    navigator.clipboard.writeText(code)
        .then(() => devLog('Код из composer скопирован'))
        .catch(() => alert('Не удалось скопировать'));
}

function renderDevLogs() {
    const box = document.getElementById('devLog');
    if (!box) return;
    box.innerHTML = '';
    devLogs.slice().reverse().forEach(l => {
        const row = document.createElement('div');
        row.className = 'dev-log-row ' + (l.level || 'info');
        row.innerText = '[' + l.time + '] ' + l.msg;
        box.appendChild(row);
    });
}

function clearDevLogs() {
    devLogs = [];
    renderDevLogs();
}

function updateStorageInfo() {
    const el = document.getElementById('devStorageInfo');
    if (!el) return;
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = localStorage.getItem(k) || '';
        total += k.length + v.length;
    }
    const fileCount = localChatHistory.reduce((a, m) => a + ((m.files || []).length), 0);
    el.innerText =
        'Записей в localStorage: ' + localStorage.length + '\n' +
        'Примерный размер: ' + (total / 1024).toFixed(1) + ' KB\n' +
        'Сообщений в чате: ' + localChatHistory.length + '\n' +
        'Файлов в чате: ' + fileCount;
}

function exportChat() {
    const data = JSON.stringify(localChatHistory, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dev_hub_chat_export.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    devLog('Экспорт чата выполнен');
}

async function resetAllData() {
    if (!confirm('Сбросить ВСЕ данные (аккаунты, чат, баны, лицо)? Это необратимо.')) return;
    try { await idbClear(); } catch (e) { /* ignore */ }
    localStorage.clear();
    location.reload();
}

// =========================================================================
// ОТРИСОВКА ЧАТА
// =========================================================================
function buildMessageRow(msg) {
    const isAdmin = activeSessionUser === ADMIN_SECRET_KEY;
    const isMod = isAdmin || activeSessionUser === "MOD-VOVA-2026";

    const row = document.createElement('div');
    row.className = 'chat-message-row';

    const content = document.createElement('div');
    content.className = 'chat-message-content';

    if (msg.system) {
        content.classList.add('system-msg');
        content.innerText = msg.text || '';
    } else {
        const head = document.createElement('div');
        head.className = 'msg-head';
        const who = document.createElement('span');
        who.className = 'msg-author';
        who.innerText = '[' + msg.time + '] ' + msg.name;
        head.appendChild(who);
        content.appendChild(head);

        if (msg.text) {
            const t = document.createElement('div');
            t.className = 'msg-text';
            t.innerText = msg.text;
            content.appendChild(t);

            // Карточки репозиториев из ссылок
            extractRepoUrls(msg.text).forEach(url => content.appendChild(buildRepoCard(url)));
        }

        if (msg.code) {
            content.appendChild(buildCodeBlock(msg.code, msg.lang));
        }

        if (msg.files && msg.files.length) {
            const fwrap = document.createElement('div');
            fwrap.className = 'chat-files';
            msg.files.forEach(f => {
                const chip = document.createElement('div');
                chip.className = 'chat-file';

                const icon = document.createElement('span');
                icon.className = 'chat-file-icon';
                icon.innerText = '📎';

                const nm = document.createElement('span');
                nm.className = 'chat-file-name';
                nm.innerText = f.name + ' (' + formatSize(f.size) + ')';

                const btn = document.createElement('button');
                btn.className = 'chat-file-dl';
                btn.innerText = 'Скачать';
                btn.onclick = () => downloadFile(f.id, f.name, f.mime, f.data, f.serverId);

                chip.appendChild(icon);
                chip.appendChild(nm);
                chip.appendChild(btn);
                fwrap.appendChild(chip);
            });
            content.appendChild(fwrap);
        }
    }

    const own = !msg.system && msg.name === currentDisplayName();
    const removeThis = () => {
        localChatHistory = localChatHistory.filter(m => m.id !== msg.id);
        saveChat();
        updateChatUI();
    };

    if (isMod) {
        const holder = document.createElement('div');
        holder.className = 'delete-btn-holder';
        const del = document.createElement('button');
        del.className = 'trash-icon';
        del.innerText = '🗑';
        del.onclick = removeThis;
        holder.appendChild(del);
        row.appendChild(holder);
        row.appendChild(content);
    } else if (own) {
        row.appendChild(content);
        const del = document.createElement('button');
        del.className = 'trash-icon';
        del.style.marginLeft = '8px';
        del.innerText = '🗑';
        del.onclick = removeThis;
        row.appendChild(del);
    } else {
        row.appendChild(content);
    }

    return row;
}

function updateChatUI() {
    const chatBox = document.getElementById('chatBox');
    if (!chatBox) return;
    chatBox.innerHTML = "";

    if (localChatHistory.length === 0) {
        chatBox.innerText = "Чат пуст...";
        return;
    }

    localChatHistory.forEach(msg => chatBox.appendChild(buildMessageRow(msg)));
    chatBox.scrollTop = chatBox.scrollHeight;
}

function clearAllChatMessages() {
    if (activeSessionUser !== ADMIN_SECRET_KEY) return alert("Доступ запрещен!");
    if (!confirm("Полностью очистить весь чат разработчиков?")) return;

    const ids = [];
    localChatHistory.forEach(m => (m.files || []).forEach(f => ids.push(f.id)));

    localChatHistory = [];
    saveChat();
    updateChatUI();

    ids.forEach(id => {
        idbDel(id).catch(() => {});
        localStorage.removeItem('hub_file_' + id);
    });

    document.getElementById('adminOutput').innerText = "🗑 Чат полностью очищен от сообщений!";
    devLog('Чат очищен администратором');
}

// =========================================================================
// МОДЕРАЦИЯ: БАНЫ С УЧЁТОМ ВРЕМЕНИ
// =========================================================================
function updateBanUserSelect() {
    const select = document.getElementById('banUserSelect');
    if (!select) return;

    const users = new Set(["Создатель"]);
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('usr_')) users.add(key.slice(4));
    }
    loadBans().forEach(b => users.add(b.name));
    users.delete(ADMIN_SECRET_KEY);

    select.innerHTML = Array.from(users).map(u => `<option value="${u}">${u}</option>`).join('');
}

function banUserManualWithTime() {
    const select = document.getElementById('banUserSelect');
    const target = select ? select.value : "";
    const days = parseInt(document.getElementById('banDays').value, 10) || 0;
    const hours = parseInt(document.getElementById('banHours').value, 10) || 0;
    const minutes = parseInt(document.getElementById('banMinutes').value, 10) || 0;

    if (!target) return alert('Выберите нарушителя!');
    if (target === ADMIN_SECRET_KEY || target === "Создатель") return alert('Нельзя забанить создателя!');

    const totalMs = ((days * 24 + hours) * 60 + minutes) * 60000;
    const until = totalMs > 0 ? Date.now() + totalMs : 0;
    addBan(target, until);

    document.getElementById('adminOutput').innerText =
        `⛔ Заблокирован: "${target}" (${until === 0 ? 'навсегда' : 'на ' + formatDuration(totalMs)})`;
    devLog('Бан: ' + target + ' (' + (until === 0 ? 'навсегда' : formatDuration(totalMs)) + ')', 'warn');

    showBannedUsers();
    updateBanUserSelect();
}

function unbanUserManual(target) {
    const output = document.getElementById('adminOutput');
    if (!target) return alert('Введите ник или IP в поле ввода!');

    if (loadBans().some(b => b.name === target)) {
        removeBan(target);
        output.innerText = `✅ Разбанен: "${target}"`;
        showBannedUsers();
        updateBanUserSelect();
        devLog('Разбан: ' + target);
    } else {
        alert('Этого пользователя нет в списке банов!');
    }
}

function showBannedUsers() {
    const output = document.getElementById('adminOutput');
    const bans = loadBans();
    output.innerText = "🔍 Активные баны проекта:\n";
    if (bans.length === 0) {
        output.innerText += "(список пуст)";
        return;
    }
    const now = Date.now();
    bans.forEach(b => {
        let left;
        if (b.until === 0) left = "навсегда";
        else if (b.until > now) left = "осталось " + formatDuration(b.until - now);
        else left = "истёк";
        output.innerText += `• ${b.name} — ${left}\n`;
    });
}

// =========================================================================
// СПАМ-ФИЛЬТР
// =========================================================================
function addNewSpamWord() {
    const inputBlock = document.getElementById('newSpamWordInput');
    const newWord = inputBlock.value.trim().toLowerCase();
    if (!newWord) return alert('Введите слово!');

    let currentWords = JSON.parse(localStorage.getItem('hub_spam_keywords') || "[]");
    if (currentWords.includes(newWord)) return alert('Уже есть в базе стоп-слов!');

    currentWords.push(newWord);
    localStorage.setItem('hub_spam_keywords', JSON.stringify(currentWords));
    document.getElementById('adminOutput').innerText = `✅ Добавлено стоп-слово: "${newWord}"`;
    inputBlock.value = "";
    devLog('Добавлено стоп-слово: ' + newWord);
}

function showSpamWords() {
    const currentWords = JSON.parse(localStorage.getItem('hub_spam_keywords') || "[]");
    const output = document.getElementById('adminOutput');
    output.innerText = "🔍 Стоп-слова фильтра:\n" +
        (currentWords.length ? currentWords.map((w, i) => `${i + 1}. ${w}`).join('\n') : "(список пуст)");
}

// =========================================================================
// GITHUB API: ЧТЕНИЕ РЕПОЗИТОРИЯ
// =========================================================================
function loadRepoFiles() {
    const repo = document.getElementById('repoInput').value.trim();
    const viewer = document.getElementById('fileViewer');
    if (!repo) return alert('Укажите репозиторий: Автор/Имя');

    viewer.innerText = "Чтение репозитория GitHub...";
    devLog('Запрос репозитория: ' + repo);

    const headers = { 'Accept': 'application/vnd.github+json' };
    if (GITHUB_TOKEN) headers['Authorization'] = `Bearer ${GITHUB_TOKEN}`;

    fetch(`https://api.github.com/repos/${repo}/contents`, { headers })
        .then(res => { if (!res.ok) throw new Error(); return res.json(); })
        .then(files => {
            if (!Array.isArray(files)) throw new Error();
            viewer.innerText = files.map(f => `📄 ${f.name} (${f.size} B)\n🔗 ${f.html_url}\n---`).join('\n');
        })
        .catch(() => {
            viewer.innerText = "❌ Ошибка доступа к репозиторию. Проверьте путь и токен.";
            devLog('Ошибка чтения репозитория ' + repo, 'error');
        });
}

// =========================================================================
// ИНИЦИАЛИЗАЦИЯ
// =========================================================================
function initPrism() {
    if (window.Prism && Prism.plugins && Prism.plugins.autoloader) {
        Prism.plugins.autoloader.languages_path = 'https://cdn.jsdelivr.net/npm/prismjs@1.29.0/components/';
    }
}

initPrism();
currentChannelId = 'main';
loadChat();
updateChannelLabel();
loadUserIPAndCheckBan();
autoLoginIfRemembered();
initServerSync();
