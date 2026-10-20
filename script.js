const MASTER_PASSWORD = "hub2026"; 
const ADMIN_SECRET_KEY = "8859-B2W-4K9"; // 🔑 Ваш секретный ключ админа

let localChatHistory = [];
let userIP = "127.0.0.1";
let activeSessionUser = "";

// Инициализация базы стоп-слов в браузере (если пустая — ставим базовые)
if (!localStorage.getItem('hub_spam_keywords')) {
    const defaultWords = ["спам", "spam", "реклама", "купи", "взлом"];
    localStorage.setItem('hub_spam_keywords', JSON.stringify(defaultWords));
}

// Получение внешнего IP адреса и проверка банов
fetch('https://ipify.org')
    .then(res => res.json())
    .then(data => { userIP = data.ip; checkBanStatus(); })
    .catch(() => { checkBanStatus(); });

function verifyMasterPassword() {
    const input = document.getElementById('masterPassInput').value;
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

function registerUser() {
    const user = document.getElementById('regUsername').value.trim();
    const pass = document.getElementById('regPassword').value.trim();
    if (!user || !pass) return alert('Заполните все поля!');
    if (user === ADMIN_SECRET_KEY) return alert('Этот ключ нельзя зарегистрировать как обычное имя!');
    if (localStorage.getItem(`usr_${user}`)) return alert('Имя уже занято!');
    
    localStorage.setItem(`usr_${user}`, pass);
    alert('✅ Аккаунт создан! Войдите.');
    toggleAuthForms(false);
}

function loginUser() {
    const user = document.getElementById('loginUsername').value.trim();
    const pass = document.getElementById('loginPassword').value.trim();
    const savedPass = localStorage.getItem(`usr_${user}`);

    // Проверка входа: Либо секретный ключ создателя, либо обычный профиль друга
    if (user === ADMIN_SECRET_KEY || (savedPass && savedPass === pass)) {
        activeSessionUser = user;
        localStorage.setItem('remembered_chat_user', user);
        
        activateInterface(user);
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

// Функция включения интерфейса и проверки роли админа
function activateInterface(user) {
    document.getElementById('masterAuthScreen').style.display = 'none';
    document.getElementById('userAuthScreen').style.display = 'none';
    document.getElementById('mainHub').style.display = 'flex';
    
    if (user === ADMIN_SECRET_KEY) {
        document.getElementById('currentUserLabel').innerText = "Создатель";
        // 🔑 ОТКРЫВАЕМ СЕКРЕТНУЮ ПАНЕЛЬ ДЛЯ АДМИНА
        document.getElementById('creatorPanel').style.display = 'flex';
    } else {
        document.getElementById('currentUserLabel').innerText = user;
        document.getElementById('creatorPanel').style.display = 'none';
    }
}

// --- СЕКРЕТНЫЕ ФУНКЦИИ УПРАВЛЕНИЯ ДЛЯ СОЗДАТЕЛЯ ---

// 1. Добавить новое стоп-слово спама
function addNewSpamWord() {
    const inputBlock = document.getElementById('newSpamWordInput');
    const newWord = inputBlock.value.trim().toLowerCase();
    
    if (!newWord) return alert('Введите слово!');
    
    let currentWords = JSON.parse(localStorage.getItem('hub_spam_keywords'));
    if (currentWords.includes(newWord)) return alert('Это слово уже есть в фильтре!');
    
    currentWords.push(newWord);
    localStorage.setItem('hub_spam_keywords', JSON.stringify(currentWords));
    
    document.getElementById('adminOutput').innerText = `✅ Слово "${newWord}" успешно добавлено в фильтр безопасности хаба!`;
    inputBlock.value = "";
}

// 2. Показать список всех активных стоп-слов
function showSpamWords() {
    const currentWords = JSON.parse(localStorage.getItem('hub_spam_keywords'));
    const output = document.getElementById('adminOutput');
    
    output.innerText = "🔍 Текущие запрещённые слова в базе сайта:\n";
    currentWords.forEach((word, index) => {
        output.innerText += `${index + 1}. ${word}\n`;
    });
}

// 3. Полный сброс логов
function clearAllLogsAndData() {
    if (confirm('Вы уверены, что хотите полностью сбросить локальную базу и очистить историю?')) {
        localStorage.removeItem('remembered_chat_user');
        localChatHistory = [];
        updateChatUI();
        location.reload();
    }
}

// --- КОНЕЦ БЛОКА УПРАВЛЕНИЯ ---

function loadRepoFiles() {
    const repo = document.getElementById('repoInput').value.trim();
    const viewer = document.getElementById('fileViewer');
    if (!repo) return alert('Укажите репозиторий: Автор/Имя');
    viewer.innerText = "Чтение репозитория GitHub...";
    
    fetch(`https://github.com{repo}/contents`)
        .then(res => { if (!res.ok) throw new Error(); return res.json(); })
        .then(files => {
            viewer.innerText = "";
            files.forEach(file => { viewer.innerText += `📄 ${file.name} (${file.size} B)\n URL: ${file.html_url}\n---\n`; });
        })
        .catch(() => { viewer.innerText = `❌ Ошибка доступа к репозиторию.`; });
}

function sendChatMessage() {
    // Иммунитет создателя: пропускаем проверку на бан
    if (activeSessionUser !== ADMIN_SECRET_KEY) {
        if (localStorage.getItem('chat_banned_until') && new Date() < new Date(localStorage.getItem('chat_banned_until'))) {
            document.getElementById('banScreen').style.display = 'flex';
            return;
        }
    }

    const msgInput = document.getElementById('msgInput');
    const msgText = msgInput.value.trim();
    if (!msgText) return;

    // Считываем актуальный список слов из памяти браузера
    const currentSpamWords = JSON.parse(localStorage.getItem('hub_spam_keywords'));
    let triggerSpam = currentSpamWords.some(word => msgText.toLowerCase().includes(word));
    
    // Проверка спама с обходом для админа
    if (triggerSpam && activeSessionUser !== ADMIN_SECRET_KEY) {
        let hasWarning = localStorage.getItem(`warn_${activeSessionUser}`);

        if (!hasWarning) {
            localStorage.setItem(`warn_${activeSessionUser}`, "true");
            alert(`⚠️ ВНИМАНИЕ, ${activeSessionUser}!\nВы написали запрещённое слово, которое считывается как спам.\nВ следующий раз вы будете заблокированы!`);
            msgInput.value = "";
            return;
        } else {
            executeLocalBan();
            msgInput.value = "";
            return;
        }
    }

    const time = new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
    const displayName = (activeSessionUser === ADMIN_SECRET_KEY) ? "Создатель" : activeSessionUser;
    
    localChatHistory.push(`[${time}] ${displayName}: ${msgText}`);
    updateChatUI();
    msgInput.value = "";
}

function updateChatUI() {
    const chatBox = document.getElementById('chatBox');
    chatBox.innerText = localChatHistory.join('\n');
    chatBox.scrollTop = chatBox.scrollHeight;
}

function executeLocalBan() {
    localStorage.setItem('chat_banned_until', new Date(new Date().getTime() + 5*24*60*60*1000));
    document.getElementById('banScreen').style.display = 'flex';
}

function checkBanStatus() {
    if (activeSessionUser === ADMIN_SECRET_KEY) {
        document.getElementById('banScreen').style.display = 'none';
    } else if (localStorage.getItem('chat_banned_until')) {
        if (new Date() < new Date(localStorage.getItem('chat_banned_until'))) {
            document.getElementById('banScreen').style.display = 'flex';
            return;
        } else {
            localStorage.removeItem('chat_banned_until');
            localStorage.removeItem(`warn_${activeSessionUser}`);
        }
    }
    autoLoginIfRemembered();
}
