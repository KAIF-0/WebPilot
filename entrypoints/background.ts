export default defineBackground(() => {
  // delegate to module
  import('../src/background/main').then((m) => m.initBackground()).catch((e) => console.error('[WebPilot] background init failed', e));
});
