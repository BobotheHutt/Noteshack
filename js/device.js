/* Noteshack — how much this device can take, as the browser says, to warn
   before a job that will be slow on it, and to read fewer scanned pages at
   once where memory is short. Nothing about the device leaves the browser.

   NpDevice.phone      a phone or tablet (a touch screen under 820 px across)
   NpDevice.memory     GB, where the browser says (Chrome and Edge, at most 8), else null
   NpDevice.small      a phone or tablet, or a computer with little memory or few cores
   NpDevice.warnSlow   whether to warn before slow jobs (the person can turn it off)
   NpDevice.timeLeft(ms)  "About 4 minutes left" */
(function () {
  'use strict';
  const _ = NpI18n.t, _n = NpI18n.n;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || null;
  let phone = false;
  try { phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820; } catch (e) { /* a computer */ }
  const small = phone || (memory != null && memory <= 4) || cores <= 2;

  const OFF = 'np.slow.off';
  const get = () => { try { return localStorage.getItem(OFF) !== '1'; } catch (e) { return true; } };
  const set = (on) => { try { if (on) localStorage.removeItem(OFF); else localStorage.setItem(OFF, '1'); } catch (e) { /* this time only */ } };

  function timeLeft(ms) {
    if (ms < 60000) return _('Less than a minute left');
    const min = Math.round(ms / 60000);
    return _n(min, 'About {n} minute left', 'About {n} minutes left');
  }

  // Time left in a job that reports how far it has got (0…1): from how fast
  // it has gone so far, once it has gone long enough to tell. A job that
  // starts again from 0 (a new stage) is timed afresh.
  function timer() {
    let start = 0, last = 0;
    return (frac) => {
      const now = Date.now();
      if (frac == null || !start || frac < last) start = now;
      last = frac || 0;
      const spent = now - start;
      if (!frac || frac >= 1 || spent < 4000 || frac < 0.03) return '';
      return timeLeft(spent * (1 - frac) / frac);
    };
  }

  window.NpDevice = {
    phone, memory, cores, small, timeLeft, timer,
    get warnSlow() { return get(); },
    set warnSlow(on) { set(on); }
  };
})();
