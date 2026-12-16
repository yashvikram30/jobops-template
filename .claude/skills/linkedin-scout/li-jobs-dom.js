// LinkedIn Jobs search page helpers, tested 2026-12-16 on /jobs/search-results/.
// Paste the whole file into javascript_tool once per page load, then call window.__lj.* (or window.__sum).
// Layout: the left scroller holds div[role=button][componentkey] cards, 25 jobs a page (all in the DOM
// at once, plus 2 footer items) and a Next button; the other scroller is the detail pane. Class names are
// hashed and there are no data-job-id attributes or per-card links, so never select by those.
window.__lj = {
  list: () => [...document.querySelectorAll('div')].find(x => x.scrollHeight > x.clientHeight + 200 && x.querySelectorAll('[role=button][componentkey]').length > 5),
  // Job cards only: the footer items at the end are not jobs.
  cards: () => [...window.__lj.list().querySelectorAll('div[role=button][componentkey]')].filter(c => !/^(Privacy|Business Services)/.test(c.innerText.trim())),
  title: c => c.innerText.replace('Selected, ', '').trim().split('\n')[0].replace(' (Verified job)', '').trim(),
  id: () => new URLSearchParams(location.search).get('currentJobId'),
  detail: () => { const L = window.__lj.list(); return [...document.querySelectorAll('div')].find(x => x !== L && !x.contains(L) && x.scrollHeight > x.clientHeight + 100 && /About the job/.test(x.innerText)); },
  // Click card i and wait until the detail pane shows its title. ok:false means the text may be the previous job.
  open: async i => {
    const c = window.__lj.cards()[i];
    const want = window.__lj.title(c);
    c.click();
    let ok = false;
    for (let k = 0; k < 20 && !ok; k++) {
      await new Promise(r => setTimeout(r, 200));
      ok = !!window.__lj.detail()?.innerText.slice(0, 300).includes(want);
    }
    return { ok, id: window.__lj.id(), text: window.__lj.detail()?.innerText || '' };
  },
};
// One line per card: id, header, and the sentences naming a level, batch or years. Call with 5 indexes at most.
window.__sum = async idx => {
  const out = [];
  for (const i of idx) {
    const { ok, id, text } = await window.__lj.open(i);
    const body = text.slice(text.indexOf('About the job'));
    const hits = [...body.matchAll(/[^.\n]{0,50}(\bfresher|graduate|batch|entry.level|early career|years?\b|yrs|expertise|intern\b)[^.\n]{0,40}/gi)].slice(0, 3).map(m => m[0]);
    out.push((i + (ok ? '' : ' STALE?') + ' ' + id + ' ' + text.slice(0, 80) + ' :: ' + hits.join(' / ')).replace(/\n+/g, ' ').replace(/[=?&%]/g, ' ').slice(0, 260));
  }
  return out.join('\n');
};
'loaded';
