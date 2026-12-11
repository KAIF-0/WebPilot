export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  registration: 'runtime',
  main() {
    import('../src/content/main').then((m) => m.initContentScript()).catch((e) => console.error('[WebPilot] content init failed', e));
  },
});
