'use strict';
// ── APK-версия игры: файл для скачивания ───────────────────────────────────
// Кнопка «APK» под «Морозом» (js/ui.js openApkPanel) ведёт на
// /download/liberty.apk. Сам файл в репозиторий не кладётся (бинарник на
// несколько мегабайт в каждом клоне): он лежит РЯДОМ с каталогом приложения,
// как флаг техработ (server/maintenance.js), — выкатка перезаписывает каталог
// целиком, а файл рядом переживает любой деплой. Загружает его админ из
// админки (POST /admin/apk, routes/admin2.js).
//
// APK_URL — если APK лежит где-то ещё (свой CDN, хостинг): тогда
// /download/liberty.apk просто перенаправляет туда.
const fs = require('fs');
const path = require('path');

const FILE = process.env.APK_FILE
  || path.join(path.dirname(path.dirname(__dirname)), 'LIBERTY.apk');
const URL_OVERRIDE = (process.env.APK_URL || '').trim();
const PUBLIC_PATH = '/download/liberty.apk';
const MAX_BYTES = 80 * 1024 * 1024;

function info() {
  if (URL_OVERRIDE) return { available: true, external: URL_OVERRIDE };
  try {
    const st = fs.statSync(FILE);
    return st.isFile() && st.size > 0 ? { available: true, size: st.size, at: st.mtimeMs } : { available: false };
  } catch { return { available: false }; }
}
function available() { return info().available; }

function mount(app) {
  app.get(PUBLIC_PATH, (req, res) => {
    if (URL_OVERRIDE) return res.redirect(302, URL_OVERRIDE);
    if (!available()) return res.status(404).type('text/plain; charset=utf-8').send('APK скоро будет доступен');
    res.set('Cache-Control', 'no-cache');
    res.type('application/vnd.android.package-archive');
    res.download(FILE, 'LIBERTY.apk');
  });
}

// Положить новый APK: сначала во временный файл, потом rename — скачивание,
// которое идёт в эту секунду, не получит половину старого и половину нового.
// Проверка — что это zip (APK — zip-архив, начинается с «PK»).
function save(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 1024) throw Object.assign(new Error('empty'), { userMessage: 'Файл пустой' });
  if (buf.length > MAX_BYTES) throw Object.assign(new Error('big'), { userMessage: 'Файл больше 80 МБ' });
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw Object.assign(new Error('not_apk'), { userMessage: 'Это не APK-файл' });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, FILE);
  return info();
}

module.exports = { mount, available, info, save, PUBLIC_PATH, FILE, MAX_BYTES };
