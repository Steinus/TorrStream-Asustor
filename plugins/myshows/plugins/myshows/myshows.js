/* TorrStream MyShows — official Scrobble API client v0.2.0
 * https://myshows.me/scrobble (PRO users; personal token from Watch History).
 * Native torrent watch-progress events require the ASUSTOR browser bridge.
 * Only talks to myshows.me via the TorrStream TS.fetch API.
 * No login/password are collected, no third-party proxy is used.
 * ES5-compatible for older TV browser engines.
 */
(function () {
    'use strict';
    var BASE = 'https://myshows.me/scrobble';
    var VERSION = '0.2.0';
    var STORAGE_WATCHED = 'scrobbleWatchedV2';
    var token = TS.storage.get('scrobbleToken', '');
    var settings = TS.storage.get('settings', { threshold: 80, enabled: true });
    var watched = TS.storage.get(STORAGE_WATCHED, {});
    var stateByKey = {};
    var sawPlayback = false;
    var status = '';
    var MAX_WATCHED = 400;
    var intervalMs = 15000;
    var retryMs = 30000;

    settings.threshold = threshold(settings.threshold);
    if (settings.enabled !== false) settings.enabled = true;
    // Previously shipped v0.1.0 stored a separate legacy JSON-RPC session
    // token. It is not a MyShows PRO Scrobble token: never silently reuse it.
    TS.storage.remove('token');

    TS.register({
        name: 'MyShows · просмотрено',
        version: VERSION,
        description: 'Синхронизация просмотров с MyShows PRO по персональному токену.',
        settings: true
    });

    function threshold(value) {
        var n = parseInt(value, 10);
        if (!isFinite(n)) return 80;
        return Math.max(80, Math.min(95, Math.round(n / 5) * 5));
    }
    function clean(s, length) {
        return String(s == null ? '' : s).slice(0, length || 250);
    }
    function escapeHTML(s) {
        return clean(s, 500).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function message(text, notify) {
        status = clean(text, 280);
        var el = document.getElementById('ms-status');
        if (el) el.textContent = status;
        if (notify) TS.toast(status);
    }
    function api(method, endpoint, payload, bearer) {
        var auth = bearer || token;
        if (!auth) return Promise.reject(new Error('Нет токена MyShows'));
        if (!/^[\x21-\x7e]+$/.test(auth)) {
            return Promise.reject(new Error('Некорректный токен: используйте только ASCII'));
        }
        var options = {
            method: method,
            headers: { Authorization: 'Bearer ' + auth, Accept: 'application/json' }
        };
        if (payload) {
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(payload);
        }
        return TS.fetch(BASE + endpoint, options).then(function (response) {
            if (response.status === 401) throw new Error('Токен отклонён (HTTP 401)');
            if (response.status === 403) throw new Error('Нет доступа к MyShows Scrobble API (HTTP 403). Требуется PRO');
            if (!response.ok) throw new Error('MyShows HTTP ' + response.status);
            if (method === 'GET') return { accepted: true };
            return response.json();
        })['catch'](function (err) {
            var reason = clean(err && err.message || err, 120);
            if (/failed to fetch|networkerror|load failed|fetch failed/i.test(reason)) {
                throw new Error('Сеть/CORS: браузер не смог обратиться к MyShows. Откройте консоль F12.');
            }
            throw new Error(reason);
        });
    }
    function verifyAndSave(candidate) {
        return api('GET', '/check', null, candidate).then(function () {
            token = candidate;
            TS.storage.set('scrobbleToken', token);
            // Any change of account invalidates old local de-duplication.
            watched = {};
            stateByKey = {};
            TS.storage.set(STORAGE_WATCHED, watched);
            message('Токен MyShows проверен и сохранён. Скробблинг включён.', true);
            return true;
        });
    }
    function percent(item) {
        var d = Number(item && item.duration), t = Number(item && item.position);
        if (!isFinite(d) || !isFinite(t) || d < 60 || t < 0) return null;
        return Math.min(100, Math.max(0, t * 100 / d));
    }
    function keyOf(item) {
        var id = clean(item.tmdbId || item.imdbId || item.title || '', 180);
        return (item.type === 'tv' ? 'tv:' + id + ':' + item.season + ':' + item.episode : 'movie:' + id);
    }
    function validItem(item) {
        if (!item || (item.type !== 'movie' && item.type !== 'tv')) return false;
        if (!(item.tmdbId || item.imdbId || item.title)) return false;
        if (item.type === 'tv' && (!(+item.season > 0) || !(+item.episode > 0))) return false;
        return percent(item) !== null;
    }
    function makePayload(item, progress) {
        var ids = {};
        if (item.tmdbId && /^\d+$/.test(String(item.tmdbId))) ids.tmdb = String(item.tmdbId);
        if (item.imdbId && /^tt\d{5,12}$/.test(String(item.imdbId))) ids.imdb = String(item.imdbId);
        var title = clean(item.title, 200);
        var media = { ids: ids };
        if (title) media.title = title;
        if (item.originalTitle) media.original_title = clean(item.originalTitle, 200);
        if (Number(item.year) > 1800 && Number(item.year) < 3000) media.year = Number(item.year);
        var p = {
            source_app: 'torrstream',
            app_version: VERSION,
            progress: Math.round(progress * 10) / 10
        };
        if (item.type === 'tv') {
            p.show = media;
            p.episode = {
                season: Math.round(Number(item.season)),
                number: Math.round(Number(item.episode)),
                runtime: Math.round(Number(item.duration) / 60)
            };
        } else {
            media.runtime = Math.round(Number(item.duration) / 60);
            p.movie = media;
        }
        return p;
    }
    function limitWatched() {
        var keys = Object.keys(watched);
        if (keys.length <= MAX_WATCHED) return;
        keys.sort(function (a, b) { return watched[a] - watched[b]; });
        for (var i = 0; i < keys.length - MAX_WATCHED; i++) delete watched[keys[i]];
    }

    function dispatch(key, state, endpoint, item, progress) {
        state.busy = true;
        var started = Date.now();
        api('POST', endpoint, makePayload(item, progress)).then(function (result) {
            state.lastSentAt = started;
            state.lastProgress = progress;
            state.failedAt = 0;
            if (endpoint === '/start') state.started = true;
            if (endpoint === '/stop') {
                if (!result || result.action !== 'scrobble') {
                    throw new Error('MyShows не подтвердил завершение просмотра');
                }
                state.finished = true;
                watched[key] = Date.now();
                limitWatched();
                TS.storage.set(STORAGE_WATCHED, watched);
                var match = clean(result.match || 'none', 30);
                message('MyShows: просмотр отправлен (' + match + '). ' +
                    'Проверьте «Историю просмотров»: может требоваться подтверждение.', true);
            }
        })['catch'](function (error) {
            state.failedAt = Date.now();
            message('MyShows: ' + clean(error.message || error, 180), false);
        }).then(function () {
            state.busy = false;
            if (!state.finished && state.latest) {
                var next = state.latest;
                state.latest = null;
                processItem(next);
            }
        });
    }

    function processItem(item) {
        if (!settings.enabled || !token || !validItem(item)) return;
        var key = keyOf(item);
        if (watched[key]) return;
        var p = percent(item);
        if (p === null) return;
        var state = stateByKey[key];
        if (!state) {
            if (Object.keys(stateByKey).length > 100) stateByKey = {};
            state = stateByKey[key] = {
                started: false, finished: false, busy: false,
                lastSentAt: 0, lastProgress: -1,
                failedAt: 0, latest: null
            };
        }
        if (state.finished) return;
        if (state.busy) { state.latest = item; return; }
        var now = Date.now();
        if (state.failedAt && now - state.failedAt < retryMs) return;
        if (!state.started) {
            // MyShows needs a /start record before /stop; if already over the
            // threshold, the queued latest event will send /stop right after.
            state.latest = item;
            dispatch(key, state, '/start', item, p);
            return;
        }
        if (p >= settings.threshold) {
            dispatch(key, state, '/stop', item, p);
            return;
        }
        if (now - state.lastSentAt >= intervalMs && p > state.lastProgress + 0.1) {
            dispatch(key, state, '/pause', item, p);
        }
    }

    TS.on('watch-progress', function (event) {
        sawPlayback = true;
        if (event) processItem(event);
    });

    function render() {
        var current = settings.threshold;
        document.body.innerHTML =
            '<style>body{color:#f5f5f5;font:16px sans-serif;padding:18px;max-width:680px}' +
            '.ms-row{display:flex;align-items:center;gap:12px;margin:14px 0;flex-wrap:wrap}' +
            '.ms-row label{min-width:150px}input[type=password]{background:#222;color:white;' +
            'border:1px solid #777;border-radius:6px;padding:10px;flex:1;min-width:200px}' +
            'input[type=range]{width:230px}button{background:#3d3d3d;color:#fff;' +
            'border:1px solid #666;padding:10px 18px;border-radius:8px;margin-right:8px}</style>' +
            '<h3>Синхронизация с MyShows.me</h3>' +
            '<p>Используется официальный MyShows PRO Scrobble API.</p>' +
            '<div class="ms-row"><label for="ms-token">Токен MyShows PRO</label>' +
            '<input id="ms-token" type="password" placeholder="' +
            (token ? 'Токен сохранён — введите новый для замены' : 'Вставь токен из Истории просмотров') +
            '" autocomplete="off"></div>' +
            '<div class="ms-row"><label for="ms-thr">Отмечать после</label>' +
            '<input id="ms-thr" type="range" min="80" max="95" step="5" value="' + current + '">' +
            '<b id="ms-percent">' + current + '%</b></div>' +
            '<div class="ms-row"><label for="ms-enabled">Автоматически</label>' +
            '<input id="ms-enabled" type="checkbox"' + (settings.enabled ? ' checked' : '') + '></div>' +
            '<div class="ms-row"><button id="ms-save" class="on">Проверить и сохранить</button>' +
            '<button id="ms-disconnect">Отключить токен</button></div>' +
            '<p id="ms-status">' + escapeHTML(status) + '</p>' +
            '<p><small>Токен: myshows.me → Профиль → История просмотров. ' +
            'Включи «Автоподтверждение точных совпадений» для автоматической отметки ' +
            'в профиле. До достижения порога просмотр только сохраняется в истории.</small></p>' +
            '<p><small>' + (sawPlayback ? 'События плеера получены.' :
              'Пока нет событий плеера — нужен мост ASUSTOR для торрентного воспроизведения.') + '</small></p>';
        document.getElementById('ms-thr').oninput = function () {
            document.getElementById('ms-percent').textContent = this.value + '%';
        };
        document.getElementById('ms-save').onclick = function () {
            settings.threshold = threshold(document.getElementById('ms-thr').value);
            settings.enabled = !!document.getElementById('ms-enabled').checked;
            TS.storage.set('settings', settings);
            var candidate = String(document.getElementById('ms-token').value || '').trim();
            document.getElementById('ms-token').value = '';
            if (!candidate) {
                message(token ? 'Настройки сохранены. Токен уже подключён.' :
                    'Настройки сохранены. Вставь токен из MyShows PRO.', true);
                return;
            }
            message('Проверка токена MyShows...');
            verifyAndSave(candidate)['catch'](function (error) {
                message('Не удалось подключиться: ' + clean(error.message || error, 200), true);
            });
        };
        document.getElementById('ms-disconnect').onclick = function () {
            token = '';
            TS.storage.remove('scrobbleToken');
            stateByKey = {};
            message('Токен отключён. История предыдущих отметок сохранена.', true);
        };
    }

    TS.on('settings', function () {
        status = token ? 'Токен сохранён, порог: ' + settings.threshold + '%.' :
            'Вставь токен из MyShows PRO → «История просмотров».';
        render();
        TS.panel.open('аккаунт и порог просмотра');
    });
}());
