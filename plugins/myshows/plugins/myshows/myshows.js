/* TorrStream / MyShows.me scrobbler 0.1.0
 * Install via TorrStream -> Settings -> Extensions -> Add URL.
 * Requires the ASUSTOR watch-progress bridge (watch-hook.sh).
 * All API calls go directly to https://myshows.me; no third-party proxy.
 * Login/password are NEVER stored. Only the returned bearer token is cached
 * in the extension's isolated storage; re-login is needed if it expires.
 */
(function () {
    'use strict';

    var AUTH_URL = 'https://myshows.me/api/session';
    var RPC_URL = 'https://myshows.me/v3/rpc/';
    var VERSION = '0.1.0';
    var DEFAULT_THRESHOLD = 80;
    var MAX_WATCHED = 500;
    var MAX_CACHE = 100;
    var requestId = 0;
    var inflight = {};
    var lastProgressAt = 0;
    var panelOpen = false;
    var recentItem = null;
    var settings = TS.storage.get('settings', { login: '', threshold: DEFAULT_THRESHOLD, enabled: true });
    var token = TS.storage.get('token', '');
    var watched = TS.storage.get('watched', {});
    var knownIds = TS.storage.get('knownIds', {});
    var lastStatus = 'Не подключено';

    TS.register({
        name: 'MyShows · просмотрено',
        version: VERSION,
        description: 'Отмечать фильмы и серии на MyShows.me после выбранного процента просмотра.',
        settings: true
    });

    function clip(str, max) {
        return String(str == null ? '' : str).slice(0, max || 200);
    }

    function escapeHtml(str) {
        return clip(str, 500).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function clampThreshold(v) {
        v = parseInt(v, 10);
        if (!isFinite(v)) return DEFAULT_THRESHOLD;
        return Math.max(50, Math.min(95, Math.round(v / 5) * 5));
    }

    function setStatus(s, notify) {
        lastStatus = clip(s, 260);
        var el = document.getElementById('ms-status');
        if (el) el.textContent = lastStatus;
        if (notify) TS.toast(lastStatus);
    }

    function apiJson(url, payload, headers) {
        // TS.fetch is the only allowed network operation for TorrStream extensions.
        return TS.fetch(url, {
            method: 'POST',
            headers: headers || { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }).then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.json();
        });
    }

    function rpc(method, params, useAuth) {
        var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
        if (useAuth !== false) {
            if (!token) return Promise.reject(new Error('Сначала подключите MyShows'));
            headers.Authorization = 'Bearer ' + token;
            headers.authorization2 = 'Bearer ' + token;
        }
        return apiJson(RPC_URL, { jsonrpc: '2.0', method: method, params: params || {}, id: ++requestId }, headers)
            .then(function (body) {
                if (!body || body.error) {
                    var message = body && body.error && body.error.message || 'Ошибка ответа MyShows';
                    if (body && body.error && (body.error.code === 401 || body.error.code === -32001)) {
                        token = '';
                        TS.storage.remove('token');
                    }
                    throw new Error(clip(message, 150));
                }
                return body.result;
            });
    }

    function connect(login, password) {
        if (!login || !password) return Promise.reject(new Error('Введите логин и пароль'));
        // Direct MyShows session auth. Do not send passwords to community proxies.
        return apiJson(AUTH_URL, { login: login, password: password }).then(function (body) {
            var received = body && (body.token || body.access_token || (body.result && body.result.token));
            if (!received || typeof received !== 'string') {
                throw new Error('MyShows не выдал токен. Возможно, требуется доступ к API.');
            }
            token = received;
            return rpc('profile.Get', {}, true).then(function () {
                settings.login = login;
                TS.storage.set('settings', settings);
                TS.storage.set('token', token);
                setStatus('Аккаунт MyShows подключён', true);
                return true;
            }, function (err) {
                token = '';
                TS.storage.remove('token');
                throw err;
            });
        });
    }

    function normalized(s) {
        return clip(s, 250).toLowerCase().replace(/\([^)]*\)/g, ' ')
            .replace(/[^a-z0-9а-яё]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function rowList(obj) {
        if (Array.isArray(obj)) return obj;
        if (!obj || typeof obj !== 'object') return [];
        var keys = ['items', 'results', 'shows', 'movies', 'data', 'list', 'catalog'];
        for (var i = 0; i < keys.length; i++) {
            var v = obj[keys[i]];
            if (Array.isArray(v)) return v;
            if (v && typeof v === 'object') {
                var inner = rowList(v);
                if (inner.length) return inner;
            }
        }
        return [];
    }

    function numericId(c, kind) {
        var n = c && (kind === 'tv' ? (c.showId || c.id) : (c.movieId || c.id));
        return /^\d+$/.test(String(n || '')) ? +n : null;
    }

    function matches(c, item) {
        var ext = clip(c.imdbId || c.imdb_id || '', 32).toLowerCase();
        if (ext && item.imdbId && ext === String(item.imdbId).toLowerCase()) return 3;
        var title = normalized(item.title);
        var original = normalized(item.originalTitle);
        var variants = [c.title, c.ruTitle, c.titleRu, c.titleOriginal, c.originalTitle, c.name, c.nameRu];
        var exact = false;
        for (var i = 0; i < variants.length; i++) {
            var v = normalized(variants[i]);
            if (v && (v === title || (original && v === original))) { exact = true; break; }
        }
        if (!exact) return 0;
        var year = Number(c.year || c.releaseYear || (c.firstAirDate || '').slice(0, 4));
        if (Number(item.year) > 0 && year > 0 && year !== Number(item.year)) return 0;
        return Number(item.year) && year ? 2 : 1;
    }

    function findCandidate(rows, item) {
        var winner = null, maxScore = 0, tie = false;
        for (var i = 0; i < rows.length; i++) {
            var id = numericId(rows[i], item.type), score = matches(rows[i], item);
            if (!id || !score) continue;
            if (score > maxScore) { winner = id; maxScore = score; tie = false; }
            else if (score === maxScore && winner !== id) tie = true;
        }
        // Deliberately refuse ambiguous matches to avoid recording the wrong title.
        return tie ? null : winner;
    }

    function mediaKey(item) {
        return item.type + ':' + (item.tmdbId || normalized(item.title) + ':' + (item.year || ''));
    }

    function findId(item) {
        var key = mediaKey(item);
        if (knownIds[key] && +knownIds[key] > 0) return Promise.resolve(+knownIds[key]);
        var query = clip(item.originalTitle || item.title, 150).trim();
        if (!query) return Promise.reject(new Error('Нет названия для поиска MyShows'));
        var method = item.type === 'tv' ? 'shows.GetCatalog' : 'movies.GetCatalog';
        return rpc(method, { search: { query: query }, page: 0, pageSize: 50 }, false)
            .then(function (result) {
                var found = findCandidate(rowList(result), item);
                if (!found) throw new Error('Не удалось однозначно определить «' + clip(item.title, 55) + '» в MyShows');
                knownIds[key] = found;
                if (Object.keys(knownIds).length > MAX_CACHE) knownIds = {};
                knownIds[key] = found;
                TS.storage.set('knownIds', knownIds);
                return found;
            });
    }

    function extractEpisode(data, season, episode) {
        var found = [];
        function visit(obj, depth, impliedSeason) {
            if (!obj || depth > 4 || found.length > 5000) return;
            if (Array.isArray(obj)) {
                for (var i = 0; i < obj.length; i++) visit(obj[i], depth + 1, impliedSeason);
                return;
            }
            if (typeof obj !== 'object') return;
            var ss = Number(obj.seasonNumber || obj.season || obj.season_number || impliedSeason || 0);
            var ee = Number(obj.episodeNumber || obj.episode || obj.number || obj.episode_number || 0);
            var id = obj.id || obj.episodeId;
            if (id && ss === season && ee === episode) found.push(+id);
            if (obj.episodes) visit(obj.episodes, depth + 1, ss);
            if (obj.seasons) visit(obj.seasons, depth + 1, ss);
            if (obj.items) visit(obj.items, depth + 1, ss);
        }
        visit(data, 0, 0);
        return found.length === 1 && found[0] > 0 ? found[0] : null;
    }

    function episodeId(showId, item) {
        return rpc('shows.GetById', { showId: showId, withEpisodes: true, withSeasonCounts: true }, false)
            .then(function (data) {
                var id = extractEpisode(data, +item.season, +item.episode);
                if (!id) throw new Error('Не найдена серия S' + item.season + 'E' + item.episode + ' в MyShows');
                return id;
            });
    }

    function progressKey(item) {
        return mediaKey(item) + (item.type === 'tv' ? ':s' + item.season + ':e' + item.episode : '');
    }

    function sync(item) {
        if (!token || !settings.enabled) return;
        if (item.type !== 'movie' && item.type !== 'tv') return;
        if (item.type === 'tv' && (!(+item.season > 0) || !(+item.episode > 0))) return;
        var duration = Number(item.duration), position = Number(item.position);
        if (!isFinite(duration) || !isFinite(position) || duration < 60 || position < 0) return;
        if (position / duration * 100 + 0.001 < clampThreshold(settings.threshold)) return;
        if (!item.tmdbId && !item.title) return;
        var key = progressKey(item);
        if (watched[key] || inflight[key]) return;
        inflight[key] = true;
        findId(item).then(function (id) {
            if (item.type === 'tv') {
                return episodeId(id, item).then(function (epId) {
                    return rpc('manage.CheckEpisode', { id: epId }, true);
                });
            }
            return rpc('manage.SetMovieStatus', { id: id, status: 'finished' }, true);
        }).then(function (result) {
            if (result === false) throw new Error('MyShows отклонил отметку просмотра');
            watched[key] = Date.now();
            var keys = Object.keys(watched);
            if (keys.length > MAX_WATCHED) {
                keys.sort(function (a, b) { return watched[a] - watched[b]; });
                for (var i = 0; i < keys.length - MAX_WATCHED; i++) delete watched[keys[i]];
            }
            TS.storage.set('watched', watched);
            setStatus('✓ Отмечено на MyShows: ' + clip(item.title || 'видео', 70) +
                (item.type === 'tv' ? ' S' + item.season + 'E' + item.episode : ''), true);
        })['catch'](function (err) {
            setStatus('MyShows: ' + clip(err.message || err, 150), false);
        }).then(function () { delete inflight[key]; });
    }

    TS.on('detail', function (item) {
        if (!item || item.torrent || (item.type !== 'movie' && item.type !== 'tv')) return;
        recentItem = item;
    });

    TS.on('watch-progress', function (item) {
        if (!item || typeof item !== 'object') return;
        lastProgressAt = Date.now();
        if (recentItem && String(recentItem.tmdbId || '') === String(item.tmdbId || '') && recentItem.type === item.type) {
            if (!item.title) item.title = recentItem.title;
            if (!item.originalTitle) item.originalTitle = recentItem.originalTitle;
            if (!item.imdbId) item.imdbId = recentItem.imdbId;
            if (!item.year) item.year = recentItem.year;
        }
        sync(item);
    });

    function drawSettings() {
        var threshold = clampThreshold(settings.threshold);
        document.body.innerHTML =
            '<style>body{color:#f4f4f4;font:16px sans-serif;padding:18px;max-width:640px}' +
            '.ms-row{display:flex;align-items:center;gap:12px;margin:12px 0;flex-wrap:wrap}' +
            '.ms-row label{min-width:118px}input[type=text],input[type=password]{' +
            'background:#242424;color:#fff;border:1px solid #777;border-radius:6px;padding:10px;flex:1;min-width:160px}' +
            'input[type=range]{width:220px}button{background:#3d3d3d;color:#fff;border:1px solid #666;' +
            'padding:10px 18px;border-radius:8px;margin-right:8px}small{opacity:.7}</style>' +
            '<h3>Синхронизация с MyShows.me</h3>' +
            '<div class="ms-row"><label for="ms-login">Логин</label>' +
            '<input id="ms-login" type="text" autocomplete="username" value="' + escapeHtml(settings.login) + '"></div>' +
            '<div class="ms-row"><label for="ms-pass">Пароль</label>' +
            '<input id="ms-pass" type="password" autocomplete="current-password" placeholder="Не сохраняется"></div>' +
            '<div class="ms-row"><label for="ms-thr">Отмечать после</label>' +
            '<input id="ms-thr" type="range" min="50" max="95" step="5" value="' + threshold + '">' +
            '<b id="ms-percent">' + threshold + '%</b></div>' +
            '<div class="ms-row"><label for="ms-enabled">Автоматически</label>' +
            '<input id="ms-enabled" type="checkbox"' + (settings.enabled ? ' checked' : '') + '></div>' +
            '<div class="ms-row"><button id="ms-save" class="on">Сохранить / подключить</button>' +
            '<button id="ms-disconnect">Отключить аккаунт</button></div>' +
            '<p id="ms-status">' + escapeHtml(lastStatus) + '</p>' +
            '<small>Пароль отправляется только на myshows.me и не хранится. Для нового подключения нужен пароль. ' +
            'Плагин требует ASUSTOR-сборку с поддержкой события watch-progress.</small>';
        document.getElementById('ms-thr').oninput = function () {
            document.getElementById('ms-percent').textContent = this.value + '%';
        };
        document.getElementById('ms-save').onclick = function () {
            settings.threshold = clampThreshold(document.getElementById('ms-thr').value);
            settings.enabled = !!document.getElementById('ms-enabled').checked;
            var login = document.getElementById('ms-login').value.trim();
            var pass = document.getElementById('ms-pass').value;
            settings.login = clip(login, 150);
            TS.storage.set('settings', settings);
            if (!pass) {
                setStatus(token ? 'Настройки сохранены. MyShows подключён.' :
                    'Порог сохранён. Для подключения введите пароль.', true);
                return;
            }
            setStatus('Проверка MyShows...');
            connect(login, pass).then(function () {
                document.getElementById('ms-pass').value = '';
            })['catch'](function (err) {
                document.getElementById('ms-pass').value = '';
                setStatus('Вход не удался: ' + clip(err.message || err, 180), true);
            });
        };
        document.getElementById('ms-disconnect').onclick = function () {
            token = '';
            TS.storage.remove('token');
            setStatus('Аккаунт отключён. История отметок сохранена.', true);
        };
    }

    TS.on('settings', function () {
        panelOpen = true;
        setStatus(token ? 'MyShows подключён. Порог ' + clampThreshold(settings.threshold) + '%.' : 'MyShows не подключён.');
        if (!lastProgressAt) {
            lastStatus += ' Ожидание событий плеера (требуется мост ASUSTOR).';
        }
        drawSettings();
        TS.panel.open('аккаунт и порог просмотра');
    });
    TS.on('panel', function (data) { if (!data.open) panelOpen = false; });
}());
