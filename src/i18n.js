// i18n.js — Translation strings for ES / EN
const translations = {
    es: {
        title:           'Sorteo de Instagram',
        subtitle:        'Solo para <strong>posts públicos</strong> con comentarios &mdash; pega el enlace y obtendrás todos los participantes al instante.',
        inputPlaceholder:'https://www.instagram.com/p/ABC123',
        loadBtn:         'Cargar',
        loadingBtn:      'Cargando...',
        commentsTitle:   'Comentarios Extraídos',
        drawBtn:         'Sortear Ganador',
        drawingBtn:      'Sorteando...',
        winnerTitle:     '🎉 ¡Tenemos un ganador! 🎉',
        closeModal:      'Cerrar',
        errEmptyUrl:     'Por favor, ingresa una URL de Instagram.',
        errInvalidUrl:   'URL de Instagram inválida. Usa el formato /p/, /reel/ o /tv/.',
        errPrivate:      'Este post es privado o la extracción fue rechazada.',
        errConnection:   'Error de conexión con el servidor.',
        loadFirst:       'Primero carga un post de Instagram.',
        postDateDefault: 'Cargando...',
        postPlaceholder: 'Carga un post para comenzar',
        totalLabel:      'Totales',
        likesLabel:      'Me gusta',
        commentsLabel:   'Comentarios',
        pageTitle:       'instapick — Sorteo de Instagram',
    },
    en: {
        title:           'Instagram Giveaway Picker',
        subtitle:        'Only for <strong>public posts</strong> with comments &mdash; paste the link and get all participants instantly.',
        inputPlaceholder:'https://www.instagram.com/p/ABC123',
        loadBtn:         'Load',
        loadingBtn:      'Loading...',
        commentsTitle:   'Extracted Comments',
        drawBtn:         'Pick a Winner',
        drawingBtn:      'Picking...',
        winnerTitle:     '🎉 We have a winner! 🎉',
        closeModal:      'Close',
        errEmptyUrl:     'Please enter an Instagram URL.',
        errInvalidUrl:   'Invalid Instagram URL. Use /p/, /reel/ or /tv/ format.',
        errPrivate:      'This post is private or extraction was rejected.',
        errConnection:   'Connection error with the server.',
        loadFirst:       'Load an Instagram post first.',
        postDateDefault: 'Loading...',
        postPlaceholder: 'Load a post to start',
        totalLabel:      'Total',
        likesLabel:      'Likes',
        commentsLabel:   'Comments',
        pageTitle:       'instapick — Instagram Giveaway Picker',
    }
};

// Detect saved language or browser default
function detectLang() {
    const saved = localStorage.getItem('igpicker_lang');
    if (saved && translations[saved]) return saved;
    const browser = navigator.language?.slice(0, 2).toLowerCase();
    return translations[browser] ? browser : 'es';
}

let currentLang = detectLang();

function t(key) {
    return translations[currentLang]?.[key] ?? translations['es'][key] ?? key;
}

function applyTranslations() {
    document.title = t('pageTitle');
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.dataset.i18n;
        el.innerHTML = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    // Update lang toggle button
    const btn = document.getElementById('lang-toggle');
    if (btn) btn.textContent = currentLang === 'es' ? '🌐 EN' : '🌐 ES';
    // Update html lang attr
    document.documentElement.lang = currentLang;
}

function switchLang() {
    currentLang = currentLang === 'es' ? 'en' : 'es';
    localStorage.setItem('igpicker_lang', currentLang);
    applyTranslations();
}
