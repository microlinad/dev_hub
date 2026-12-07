// =========================================================================
// face.js — Вход по лицу (Обновление №4)
// ВАЖНО: дескриптор лица хранится ИСКЛЮЧИТЕЛЬНО в localStorage браузера.
// Никакие фото/биометрия не отправляются на сервер.
// =========================================================================

const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@0.22.2/weights';
const FACE_MATCH_THRESHOLD = 0.55;

let faceStream = null;
let faceLibPromise = null;

function setFaceStatus(text) {
    const el = document.getElementById('faceStatus');
    if (el) el.innerText = text;
    if (window.devLog) devLog('[face] ' + text);
}

// Динамическая загрузка face-api.js и моделей (только на клиенте)
function loadFaceLib() {
    if (window.faceapi) return Promise.resolve(window.faceapi);
    if (faceLibPromise) return faceLibPromise;

    faceLibPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js';
        s.onload = async () => {
            try {
                await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL);
                await faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_URL);
                await faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL);
                resolve(faceapi);
            } catch (e) {
                reject(e);
            }
        };
        s.onerror = () => reject(new Error('Не удалось загрузить библиотеку face-api.js'));
        document.head.appendChild(s);
    });
    return faceLibPromise;
}

async function openFaceModal() {
    const modal = document.getElementById('faceModal');
    if (!modal) return;
    modal.style.display = 'flex';
    setFaceStatus('Запрашиваем доступ к камере...');

    try {
        await loadFaceLib();
    } catch (e) {
        setFaceStatus('❌ Не удалось загрузить библиотеку распознавания. Проверьте интернет-соединение.');
        return;
    }

    await startFaceCamera();
}

async function startFaceCamera() {
    const video = document.getElementById('faceVideo');
    if (!video) return;
    try {
        faceStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
        video.srcObject = faceStream;
        await video.play();
        setFaceStatus('Камера готова. Нажмите «Записать моё лицо» или «Войти по лицу».');
    } catch (e) {
        setFaceStatus('❌ Нет доступа к камере. Разрешите доступ к камере в настройках браузера.');
    }
}

function stopFaceCamera() {
    if (faceStream) {
        faceStream.getTracks().forEach(t => t.stop());
        faceStream = null;
    }
    const video = document.getElementById('faceVideo');
    if (video) video.srcObject = null;
}

function closeFaceModal() {
    stopFaceCamera();
    window.faceTargetUser = null;
    const modal = document.getElementById('faceModal');
    if (modal) modal.style.display = 'none';
}

// Кто выполняет сканирование: приоритет — выбранный в настройках аккаунта,
// затем ник из полей входа/регистрации
function getFaceUsername() {
    if (window.faceTargetUser) return window.faceTargetUser;
    const reg = document.getElementById('regUsername');
    const login = document.getElementById('loginUsername');
    return ((reg && reg.value) || (login && login.value) || '').trim();
}

async function captureDescriptor() {
    const video = document.getElementById('faceVideo');
    if (!video) return null;
    const detection = await faceapi
        .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions())
        .withFaceLandmarks()
        .withFaceDescriptor();
    return detection ? detection.descriptor : null;
}

async function registerFaceNow() {
    let user = getFaceUsername();
    if (!user) {
        user = (prompt('Введите имя пользователя, к которому привязать лицо:') || '').trim();
        if (!user) return setFaceStatus('❌ Введите имя пользователя для привязки лица.');
    }

    setFaceStatus('Сканируем лицо, держите голову в овале...');
    try {
        const desc = await captureDescriptor();
        if (!desc) {
            setFaceStatus('❌ Лицо не обнаружено. Смотрите прямо в камеру и повторите.');
            return;
        }
        // Храним ТОЛЬКО дескриптор, локально в браузере
        localStorage.setItem('face_desc_' + user, JSON.stringify(Array.from(desc)));
        setFaceStatus('✅ Лицо сохранено для пользователя "' + user + '". Данные хранятся только в вашем браузере.');
        if (window.devLog) devLog('[face] Записан дескриптор для ' + user);
    } catch (e) {
        setFaceStatus('❌ Ошибка сканирования: ' + e.message);
    }
}

async function loginWithFace() {
    const user = getFaceUsername();
    if (!user) return setFaceStatus('❌ Введите имя пользователя в поле логина.');

    const stored = localStorage.getItem('face_desc_' + user);
    if (!stored) return setFaceStatus('❌ Для этого пользователя лицо не сохранено. Сначала запишите лицо.');

    setFaceStatus('Сканируем и сравниваем лицо...');
    try {
        const desc = await captureDescriptor();
        if (!desc) {
            setFaceStatus('❌ Лицо не обнаружено. Смотрите прямо в камеру.');
            return;
        }
        const storedDesc = new Float32Array(JSON.parse(stored));
        const distance = faceapi.euclideanDistance(storedDesc, desc);

        if (distance < FACE_MATCH_THRESHOLD) {
            setFaceStatus('✅ Лицо совпало! Выполняем вход...');
            setTimeout(() => {
                closeFaceModal();
                if (window.faceLoginSuccess) window.faceLoginSuccess(user);
            }, 700);
        } else {
            setFaceStatus('❌ Лицо не совпало (расхождение: ' + distance.toFixed(2) + '). Попробуйте снова.');
        }
    } catch (e) {
        setFaceStatus('❌ Ошибка сравнения: ' + e.message);
    }
}

// Останавливаем камеру при закрытии страницы
window.addEventListener('beforeunload', stopFaceCamera);
