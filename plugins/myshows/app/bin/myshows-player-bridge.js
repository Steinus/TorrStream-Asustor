  // MYSHOWS_WATCH_HOOK: notify extensions of native torrent playback only.
  // Time updates can run several times/s; limit bridge traffic to 1 / 5s.
  if (typeof window !== 'undefined' && window.Extensions &&
      typeof window.Extensions.notifyPlayback === 'function' &&
      currentTimecodeData.hash &&
      currentTimecodeData.fileId !== null && currentTimecodeData.fileId !== undefined &&
      totalDuration >= 60 && absoluteTime >= 0) {
    var nowMS = Date.now();
    if (!window.__myshowsWatchLastAt || nowMS - window.__myshowsWatchLastAt >= 5000) {
      window.__myshowsWatchLastAt = nowMS;
      try {
        var hashMS = currentTimecodeData.hash;
        var refMS = typeof resolvePlayerTmdbRef === 'function' ? resolvePlayerTmdbRef(hashMS) : null;
        var torrentMS = typeof findLoadedTorrent === 'function' ? findLoadedTorrent(hashMS) : null;
        var detailMS = AppState.currentDetailItem || null;
        var sameDetailMS = !!(detailMS && refMS &&
          String(detailMS.id || detailMS.tmdbId || '') === String(refMS.id));
        if (!sameDetailMS) detailMS = null;
        var typeMS = refMS ? refMS.type : (torrentMS && torrentMS.media_type || '');
        var fileMS = null;
        var listMS = typeof currentEpisodeFiles !== 'undefined' ? currentEpisodeFiles : [];
        for (var im = 0; im < listMS.length; im++) {
          if (String(listMS[im].id) === String(currentTimecodeData.fileId)) {
            fileMS = listMS[im]; break;
          }
        }
        var epMS = typeof window.getTorrentEpisodeMeta === 'function' ?
          window.getTorrentEpisodeMeta(hashMS, currentTimecodeData.fileId) : null;
        if (!epMS && fileMS && typeof parseEpisodeRef === 'function') {
          epMS = parseEpisodeRef(fileMS.path || fileMS.name || '');
        }
        var titleMS = detailMS && (detailMS.title || detailMS.name) ||
          torrentMS && (torrentMS.title || torrentMS.name) || '';
        window.Extensions.notifyPlayback({
          type: typeMS, tmdbId: refMS && refMS.id || '',
          title: titleMS,
          originalTitle: detailMS && (detailMS.original_title || detailMS.original_name) || '',
          imdbId: detailMS && (detailMS.imdb_id || detailMS.imdbId) || '',
          year: detailMS && Number(String(detailMS.release_date || detailMS.first_air_date || '').slice(0, 4)) || 0,
          season: epMS && Number(epMS.season || epMS.seasonNumber) || 0,
          episode: epMS && Number(epMS.episode || epMS.episodeNumber) || 0,
          position: absoluteTime,
          duration: totalDuration
        });
      } catch (errorMS) {
        // A plugin must never interrupt the native TorrStream player.
      }
    }
  }
