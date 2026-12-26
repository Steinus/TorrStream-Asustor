        // MYSHOWS_WATCH_HOOK: native playback event from the ASUSTOR wrapper.
        notifyPlayback: function (data) {
            if (!data || (data.type !== 'tv' && data.type !== 'movie')) return;
            if (!(data.duration >= 60) || !(data.position >= 0)) return;
            // Never disclose torrent hashes, local URLs, client tokens or credentials.
            emitAll('watch-progress', {
                tmdbId: String(data.tmdbId || '').slice(0, 20),
                type: data.type,
                title: String(data.title || '').slice(0, 250),
                originalTitle: String(data.originalTitle || '').slice(0, 250),
                imdbId: String(data.imdbId || '').slice(0, 32),
                year: Number(data.year) || 0,
                season: Number(data.season) || 0,
                episode: Number(data.episode) || 0,
                position: Number(data.position),
                duration: Number(data.duration)
            });
        },
