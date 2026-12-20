// Registers the worker that runs the Workproof server in this browser, then
// starts the app scripts in their original order.
(async () => {
  const say = text => { document.body.innerHTML = '<p class="page empty" role="alert">' + text + '</p>' }
  if (!('serviceWorker' in navigator) || !window.indexedDB || !crypto?.subtle) {
    say('This demo runs the server inside your browser and needs service workers. Open it in a current version of Chrome, Edge, Firefox or Safari, outside private browsing.')
    return
  }
  try {
    await navigator.serviceWorker.register('/sw.js', {scope: '/'})
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, {once: true})
        setTimeout(resolve, 8000)
      })
    }
    if (!navigator.serviceWorker.controller) { location.reload(); return }
  } catch {
    say('The demo server could not start in this browser. Reload the page, or try another browser.')
    return
  }
  for (const src of ['/look.js', '/landing.js', '/names.js', '/identity.js', '/projecteditor.js', '/gallery.js', '/people.js', '/jobs.js', '/confirmations.mjs', '/app.js', '/hosted.js']) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = src
      s.async = false
      if (src.endsWith('.mjs')) s.type = 'module'
      s.onload = resolve
      s.onerror = reject
      document.head.append(s)
    })
  }
})()
