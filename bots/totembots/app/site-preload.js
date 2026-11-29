// Окна сайтов в программе (29.11): без входа по ключу доступа (passkey). Страница входа (Microsoft и др.) сама
// спрашивала его при загрузке, и Windows показывала поверх всего своё окно «вставьте ключ безопасности» от
// electron.exe. Вход на сайты идёт в браузере аккаунта, в окне программы ключ доступа не нужен: страница получает
// обычный отказ и показывает свою форму входа.
const { contextBridge } = require('electron');
try {
  contextBridge.executeInMainWorld({
    func: () => {
      const c = navigator.credentials;
      if (!c) return;
      const no = () => Promise.reject(new DOMException('passkey off in TotemBots window', 'NotAllowedError'));
      const get = c.get.bind(c), create = c.create.bind(c);
      c.get = (o) => (o && o.publicKey ? no() : get(o));
      c.create = (o) => (o && o.publicKey ? no() : create(o));
      if (window.PublicKeyCredential) {
        PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
        PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(false);
      }
    },
  });
} catch {}
