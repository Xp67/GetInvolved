# Changelog

Formato letto da ELEFIX al sync di ogni tag: una sezione `## [vX.Y.Z]` per
versione, con `### Riepilogo` per le note mostrate nel catalogo.

## [v0.1.0] - 2026-12-26

### Riepilogo
- Prima versione di GetInvolved come prodotto a catalogo ELEFIX.
- Sito, pannello organizzatori (`/gestione/`) e API sullo stesso dominio.
- Anteprime corrette quando si condivide la home o un evento sui social.

### Added
- `elefix.yaml`, `Dockerfile` unico e `docker-entrypoint.sh`: build Vite di
  `client` e `admin`, gunicorn + WhiteNoise, healthcheck `/api/health`,
  volume media su `/app/backend/media`, migrate one-shot compatibile.
- Impostazioni di produzione dal contratto runtime ELEFIX (`DEBUG` spento di
  default, host e origini CSRF dall'env, cookie `Secure`, CORS chiuso, Redis,
  log su stdout, Sentry facoltativo).
- `backend/spa.py`: fallback delle due SPA, meta Open Graph/Twitter per home,
  pagina evento e `/giochi/`, widget feedback ELEFIX nel pannello.
- Backend email `backend.elefix_email.ElefixEmailBackend` verso il broker ELEFIX.
- `manage.py run_scheduler`: job pianificati in un processo dedicato.

### Changed
- Il pannello organizzatori si apre su `/gestione/` (base di Vite e del router).
- I job pianificati non partono più dentro i processi web.
