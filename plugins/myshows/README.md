# TorrStream · MyShows.me (экспериментальная версия 0.1.0)

Расширение для синхронизации просмотра фильмов и отдельных серий с [MyShows](https://myshows.me). В настройках: логин, пароль, переключатель синхронизации и порог **50–95%** (по умолчанию 80%).

**Это экспериментальная интеграция.** Локальные тесты проходят, но реальные вход на MyShows и отметки в чужом аккаунте пока не проверены. API MyShows может потребовать отдельного метода авторизации и/или поддержки CORS.

## Как установить на ASUSTOR

1. Скачай [TorrStream-MyShows.zip](./TorrStream-MyShows.zip) и распакуй папку `TorrStream-MyShows`.
2. Перенеси её на NAS, например в `/volume1/Download/TorrStream-MyShows`.
3. Через SSH выполни:
   ```sh
   cd /volume1/Download/TorrStream-MyShows
   sh install-asustor.sh
   ```
4. В TorrStream на NAS открой **Настройки → Расширения → Добавить** и вставь
   ```
   http://IP_NAS:8098/myshows.js
   ```
5. В карточке расширения MyShows нажми **Открыть**: укажи аккаунт и настрой порог просмотра.

**Если нужен только JS-файл без установки моста**, можно добавить расширение по HTTPS:

```
https://raw.githubusercontent.com/Steinus/TorrStream-Asustor/main/plugins/myshows/plugins/myshows/myshows.js
```

Однако **для автоматических отметок требуется мост прогресса** на ASUSTOR. Без него появятся только настройки, а события просмотра не будут поступать.

## Проверка

```sh
grep -l MYSHOWS_WATCH_HOOK /volume1/Docker/Vidaa/program/public/js/player.js /volume1/Docker/Vidaa/program/public/js/extensions.js
```

Ожидаются два пути. После обновления TorrStream может потребоваться снова выполнить установщик.

Тесты исходников в GitHub Actions:

```sh
node --test tests/test-myshows-plugin.mjs
sh tests/test-myshows-hook.sh
```

## Ограничения

- Автоматический учёт доступен лишь во встроенном веб-плеере; внешний Android-плеер не отдаёт этот прогресс расширению.
- Неоднозначные названия и неизвестные номера серий не отмечаются.
- Пароль не сохраняется: после успешного входа хранится токен в изолированном хранилище расширения.
- Отметки через методы `manage.CheckEpisode` и `manage.SetMovieStatus` **пока не подтверждены реальным подключением**.
- Исходные JS TorrStream сохраняются при первой установке как `*.myshows-original`. Сам бинарник TorrStream, отдельный TorrServer и FFmpeg не затрагиваются.
- Это **не** официальный плагин MyShows и не часть пакета ADM TorrStream.

### Исходники

- [Расширение](./plugins/myshows/myshows.js)
- [Установщик](./install-asustor.sh)
- [Мост воспроизведения](./app/bin/myshows-player-bridge.js)
- [Мост расширений](./app/bin/myshows-ext-bridge.js)
- [Установка моста](./app/bin/install-myshows-watch-hook.sh)

Публикация: GitHub Actions автоматически формирует архив после успешных тестов и выкладывает его в эту папку.
