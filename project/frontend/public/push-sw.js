self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title_en: 'Open Analytics AI', body_en: event.data?.text() || 'You have a new notification.' };
  }

  const isFr = self.navigator.language?.toLowerCase().startsWith('fr');
  const title = (isFr ? payload.title_fr : payload.title_en) || 'Open Analytics AI';
  const body = (isFr ? payload.body_fr : payload.body_en) || '';
  let actionUrl = typeof payload.action_url === 'string'
    && payload.action_url.startsWith('/')
    && !payload.action_url.startsWith('//')
    ? payload.action_url
    : '/';
  if (typeof payload.action_url === 'string' && payload.action_url.startsWith('tab:')) {
    const portalPath = payload.portal === 'master' ? '/master' : '/app';
    const params = new URLSearchParams({ open: payload.action_url.slice(4) });
    actionUrl = `${portalPath}?${params.toString()}`;
  }

  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: payload.category || 'open-analytics',
    data: { actionUrl },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.actionUrl || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const windowClient of windows) {
      if (new URL(windowClient.url).origin === self.location.origin) {
        await windowClient.focus();
        if ('navigate' in windowClient && windowClient.url !== targetUrl) {
          await windowClient.navigate(targetUrl);
        }
        return;
      }
    }
    await self.clients.openWindow(targetUrl);
  })());
});
