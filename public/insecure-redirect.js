// Legacy URL kept as a no-op for service workers installed before the
// redirect was removed. nginx serves it with no-store. New workers must not
// import this file: the http/https redirect belongs in nginx, where it can
// be audited and changed without being pinned in a browser cache.
